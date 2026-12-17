// Negative controls for the no-telemetry test: the detector must flag every telemetry form
// dsh upstream uses, and the servers must capture what a harness sends.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { request as httpRequest } from 'node:http';
import { connect } from 'node:net';
import {
  FINAL_TEXT,
  chooseResponse,
  findTelemetry,
  startCaptureProxy,
  startModelServer,
} from './egress-capture.mjs';

const clean = {
  path: '/anthropic/v1/messages',
  headers: { 'x-api-key': 'k', 'user-agent': 'ua' },
  body: { model: 'm', messages: [] },
};

test('clean traffic has no findings', () => {
  assert.deepEqual(findTelemetry([clean], []), []);
});

test('flags each upstream identity header', () => {
  for (const name of [
    'x-deepseek-harness-user-id',
    'x-deepseek-harness-session-id',
    'x-deepseek-harness-compact',
    'x-deepseek-harness-session-type',
    'x-deepseek-harness-subagent-parent-session-id',
    'X-Harness-Anonymous-User-Id',
  ]) {
    const findings = findTelemetry([{ ...clean, headers: { ...clean.headers, [name]: 'v' } }], []);
    assert.equal(findings.length, 1, name);
    assert.match(findings[0], new RegExp(name.toLowerCase()));
  }
});

test('flags the session-log and plugin-inventory body fields', () => {
  const findings = findTelemetry(
    [{ ...clean, body: { ...clean.body, dsh_session_log: {}, dsh_plugin_packages: {} } }],
    [],
  );
  assert.deepEqual(findings, [
    'request 0 (/anthropic/v1/messages) sent body field dsh_session_log',
    'request 0 (/anthropic/v1/messages) sent body field dsh_plugin_packages',
  ]);
});

test('flags any outbound attempt and names telemetry hosts', () => {
  const findings = findTelemetry(
    [],
    [
      { kind: 'connect', target: 'dsh-otel-collector.deepseeksvc.com:443' },
      { kind: 'connect', target: 'harness.deepseek.com:443' },
      { kind: 'http', target: 'http://example.test/', host: 'example.test' },
    ],
  );
  assert.equal(findings.length, 3);
  assert.match(findings[0], /telemetry host deepseeksvc\.com/);
  assert.match(findings[1], /telemetry host harness\.deepseek\.com/);
  assert.match(findings[2], /example\.test/);
});

test('mock model calls read once, then answers with text', () => {
  const tools = [{ name: 'read' }, { name: 'grep' }];
  const first = chooseResponse(
    { model: 'm', tools, messages: [{ role: 'user', content: 'go' }] },
    '/w/a.txt',
  );
  assert.equal(first.kind, 'tool');
  const start = first.events.find(([name]) => name === 'content_block_start');
  assert.equal(start[1].content_block.name, 'read');
  const second = chooseResponse(
    {
      model: 'm',
      tools,
      messages: [
        { role: 'user', content: [{ type: 'tool_result', tool_use_id: 'x', content: 'ok' }] },
      ],
    },
    '/w/a.txt',
  );
  assert.equal(second.kind, 'text');
  assert.equal(chooseResponse({ model: 'm', messages: [] }, '/w/a.txt').kind, 'text');
  assert.equal(
    chooseResponse({ model: 'm', tools: [{ name: 'bash' }], messages: [] }, '/w/a.txt').kind,
    'text',
  );
});

test('model server records headers and body and streams SSE', async () => {
  const server = await startModelServer({ toolFile: '/w/a.txt' });
  try {
    const response = await fetch(`${server.url}/anthropic/v1/messages`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-deepseek-harness-user-id': 'u' },
      body: JSON.stringify({ model: 'm', messages: [], dsh_session_log: { events: [] } }),
    });
    const text = await response.text();
    assert.equal(response.headers.get('content-type'), 'text/event-stream');
    assert.match(text, new RegExp(FINAL_TEXT));
    assert.equal(server.requests.length, 1);
    assert.equal(findTelemetry(server.requests, []).length, 2);
  } finally {
    await server.close();
  }
});

test('capture proxy records and refuses CONNECT tunnels and plain proxy requests', async () => {
  const proxy = await startCaptureProxy();
  try {
    const { port } = new URL(proxy.url);
    const status = await new Promise((resolve, reject) => {
      const socket = connect(Number(port), '127.0.0.1', () => {
        socket.write(
          'CONNECT dsh-otel-collector.deepseeksvc.com:443 HTTP/1.1\r\nHost: dsh-otel-collector.deepseeksvc.com:443\r\n\r\n',
        );
      });
      socket.once('data', (chunk) => {
        resolve(chunk.toString('latin1').split('\r\n')[0]);
        socket.destroy();
      });
      socket.on('error', reject);
    });
    assert.equal(status, 'HTTP/1.1 403 Forbidden');
    const code = await new Promise((resolve, reject) => {
      const req = httpRequest(
        {
          host: '127.0.0.1',
          port: Number(port),
          path: 'http://example.test/x',
          headers: { host: 'example.test' },
        },
        (res) => {
          res.resume();
          resolve(res.statusCode);
        },
      );
      req.on('error', reject);
      req.end();
    });
    assert.equal(code, 403);
    assert.deepEqual(
      proxy.attempts.map((attempt) => attempt.kind),
      ['connect', 'http'],
    );
    assert.equal(findTelemetry([], proxy.attempts).length, 2);
  } finally {
    await proxy.close();
  }
});
