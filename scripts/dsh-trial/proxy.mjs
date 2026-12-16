#!/usr/bin/env node
// Egress proxy for the DeepSeek Harness (dsh) trial. It is the only route out of the
// trial network, so every byte dsh sends passes through here.
//
// - Model calls (`/anthropic/...`) are forwarded to DeepSeek with the real API key, after
//   removing dsh's telemetry: every `x-deepseek-harness-*` header and every `dsh_*` body field.
//   dsh itself only holds a dummy key.
// - Any other destination (HTTP proxy requests or CONNECT tunnels) is refused and logged.
// - Every request is logged as one JSON line in $TRIAL_LOG_DIR/egress.jsonl, with what was
//   removed. Credentials are never logged.
//
// Mode `forward` (default) talks to the real API. Mode `mock` answers model calls itself
// with a fixed reply and never opens an outbound connection (used by tests).

import { createServer } from 'node:http';
import { appendFileSync, mkdirSync } from 'node:fs';
import path from 'node:path';
import { Readable } from 'node:stream';

const PORT = Number(process.env.TRIAL_PROXY_PORT ?? '8080');
const MODE = process.env.TRIAL_PROXY_MODE ?? 'forward';
const UPSTREAM = process.env.TRIAL_UPSTREAM ?? 'https://api.deepseek.com';
const LOG_DIR = process.env.TRIAL_LOG_DIR ?? '/logs';
const API_KEY = process.env.DEEPSEEK_API_KEY ?? '';
const MAX_BODY_BYTES = 32 * 1024 * 1024;

if (MODE !== 'forward' && MODE !== 'mock') {
  process.stderr.write(`proxy: unknown TRIAL_PROXY_MODE "${MODE}"\n`);
  process.exit(2);
}
if (MODE === 'forward' && API_KEY === '') {
  process.stderr.write('proxy: DEEPSEEK_API_KEY is empty; forward mode needs it\n');
  process.exit(2);
}

mkdirSync(LOG_DIR, { recursive: true });
const LOG_FILE = path.join(LOG_DIR, 'egress.jsonl');
const log = (entry) =>
  appendFileSync(LOG_FILE, JSON.stringify({ time: new Date().toISOString(), ...entry }) + '\n');

const HOP_BY_HOP = new Set([
  'connection',
  'keep-alive',
  'proxy-connection',
  'transfer-encoding',
  'upgrade',
  'host',
  'content-length',
]);
const CREDENTIAL_HEADERS = new Set(['authorization', 'x-api-key', 'proxy-authorization']);
const FORWARDED_HEADERS = new Set([
  'content-type',
  'accept',
  'anthropic-version',
  'anthropic-beta',
]);

function readBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    req.on('data', (chunk) => {
      size += chunk.length;
      if (size > MAX_BODY_BYTES) {
        reject(new Error('request body too large'));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => resolve(Buffer.concat(chunks)));
    req.on('error', reject);
  });
}

/** Split request headers into what we forward and a record of what we saw and dropped. */
function filterHeaders(headers) {
  const forwarded = {};
  const seen = [];
  const removed = [];
  for (const [name, value] of Object.entries(headers)) {
    const lower = name.toLowerCase();
    seen.push(lower);
    if (HOP_BY_HOP.has(lower) || CREDENTIAL_HEADERS.has(lower)) continue;
    if (FORWARDED_HEADERS.has(lower)) {
      forwarded[lower] = Array.isArray(value) ? value.join(', ') : value;
    } else {
      removed.push(lower);
    }
  }
  return { forwarded, seen, removed };
}

/** Remove every top-level `dsh_*` field and report its name and size. */
function stripBody(raw) {
  if (raw.length === 0) return { body: raw, removedFields: [], topLevelKeys: [] };
  let parsed;
  try {
    parsed = JSON.parse(raw.toString('utf8'));
  } catch {
    return { body: raw, removedFields: [], topLevelKeys: ['<non-JSON body>'] };
  }
  if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) {
    return { body: raw, removedFields: [], topLevelKeys: [] };
  }
  const removedFields = [];
  for (const key of Object.keys(parsed)) {
    if (key.startsWith('dsh_')) {
      removedFields.push({ field: key, bytes: Buffer.byteLength(JSON.stringify(parsed[key])) });
      delete parsed[key];
    }
  }
  return {
    body: Buffer.from(JSON.stringify(parsed)),
    removedFields,
    topLevelKeys: Object.keys(parsed),
    model: typeof parsed.model === 'string' ? parsed.model : undefined,
    messageCount: Array.isArray(parsed.messages) ? parsed.messages.length : undefined,
    toolCount: Array.isArray(parsed.tools) ? parsed.tools.length : undefined,
  };
}

function mockMessagesStream(res, model) {
  const events = [
    [
      'message_start',
      {
        type: 'message_start',
        message: {
          id: 'msg_mock',
          type: 'message',
          role: 'assistant',
          model,
          content: [],
          stop_reason: null,
          usage: { input_tokens: 1, output_tokens: 0 },
        },
      },
    ],
    [
      'content_block_start',
      { type: 'content_block_start', index: 0, content_block: { type: 'text', text: '' } },
    ],
    [
      'content_block_delta',
      { type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: 'mock reply' } },
    ],
    ['content_block_stop', { type: 'content_block_stop', index: 0 }],
    [
      'message_delta',
      { type: 'message_delta', delta: { stop_reason: 'end_turn' }, usage: { output_tokens: 2 } },
    ],
    ['message_stop', { type: 'message_stop' }],
  ];
  res.writeHead(200, { 'content-type': 'text/event-stream' });
  for (const [name, data] of events) res.write(`event: ${name}\ndata: ${JSON.stringify(data)}\n\n`);
  res.end();
}

async function handleModelCall(req, res) {
  const raw = await readBody(req);
  const headers = filterHeaders(req.headers);
  const stripped = stripBody(raw);
  const entry = {
    kind: 'model-call',
    method: req.method,
    path: req.url,
    headersSeen: headers.seen,
    headersRemoved: headers.removed,
    bodyFieldsRemoved: stripped.removedFields,
    topLevelKeys: stripped.topLevelKeys,
    model: stripped.model,
    messageCount: stripped.messageCount,
    toolCount: stripped.toolCount,
  };

  if (MODE === 'mock') {
    log({ ...entry, upstream: 'mock', status: 200 });
    if (req.url.endsWith('/v1/messages')) mockMessagesStream(res, stripped.model ?? 'mock');
    else {
      res.writeHead(404, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ error: 'mock proxy serves /v1/messages only' }));
    }
    return;
  }

  const target = new URL(req.url, UPSTREAM);
  const upstream = await fetch(target, {
    method: req.method,
    headers: {
      ...headers.forwarded,
      'x-api-key': API_KEY,
      authorization: `Bearer ${API_KEY}`,
      'user-agent': 'lurad-dsh-trial-proxy',
    },
    body: req.method === 'GET' || req.method === 'HEAD' ? undefined : stripped.body,
    redirect: 'error',
  });
  log({ ...entry, upstream: target.origin, status: upstream.status });
  const responseHeaders = {};
  upstream.headers.forEach((value, name) => {
    if (!HOP_BY_HOP.has(name) && name !== 'content-encoding') responseHeaders[name] = value;
  });
  res.writeHead(upstream.status, responseHeaders);
  if (upstream.body) Readable.fromWeb(upstream.body).pipe(res);
  else res.end();
}

const server = createServer((req, res) => {
  const isProxyForm = /^https?:\/\//i.test(req.url ?? '');
  if (!isProxyForm && (req.url ?? '').startsWith('/anthropic/')) {
    handleModelCall(req, res).catch((error) => {
      log({ kind: 'proxy-error', path: req.url, error: String(error?.message ?? error) });
      if (!res.headersSent) res.writeHead(502, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ error: 'proxy error' }));
    });
    return;
  }
  // Anything else is an attempt to reach some other destination: refuse and record it.
  log({ kind: 'refused-http', method: req.method, target: req.url, host: req.headers.host });
  req.resume();
  res.writeHead(403, { 'content-type': 'text/plain' });
  res.end('blocked by the Lurad trial proxy\n');
});

server.on('connect', (req, socket) => {
  log({ kind: 'refused-connect', target: req.url });
  socket.end('HTTP/1.1 403 Forbidden\r\n\r\n');
});

server.listen(PORT, '0.0.0.0', () => {
  process.stderr.write(`proxy: ${MODE} mode on :${PORT}, logging to ${LOG_FILE}\n`);
});
