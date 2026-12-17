// Capture everything a harness process sends over the network, for the vendored-dsh
// no-telemetry test (Phase 1 exit check).
//
// - `startModelServer()` is a local stand-in for DeepSeek's Messages API. It records every
//   request (method, path, headers, parsed body) and answers with Anthropic-style SSE: a
//   `read` tool call on the first agent turn, then a final text answer.
// - `startCaptureProxy()` is set as HTTP(S)_PROXY for the harness. It records and refuses
//   every request and CONNECT tunnel, so any attempt to reach another host is captured and
//   never leaves the machine.
// - `findTelemetry()` lists every telemetry marker in what was captured.

import { createServer } from 'node:http';
import { once } from 'node:events';

/** Header prefixes and body-field prefixes that dsh uses for telemetry and identity. */
export const TELEMETRY_HEADER_PREFIXES = ['x-deepseek-harness-', 'x-dsh-', 'x-harness-'];
export const TELEMETRY_BODY_PREFIX = 'dsh_';

/** Hosts that only dsh's telemetry and remote-config code ever contacts. */
export const TELEMETRY_HOSTS = ['deepseeksvc.com', 'harness.deepseek.com'];

export const FINAL_TEXT = 'LURAD-MOCK-DONE';

const readBody = (req) =>
  new Promise((resolve, reject) => {
    const chunks = [];
    req.on('data', (chunk) => chunks.push(chunk));
    req.on('end', () => resolve(Buffer.concat(chunks)));
    req.on('error', reject);
  });

const sse = (res, events) => {
  res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-cache' });
  for (const [name, data] of events) res.write(`event: ${name}\ndata: ${JSON.stringify(data)}\n\n`);
  res.end();
};

const messageStart = (model) => [
  'message_start',
  {
    type: 'message_start',
    message: {
      id: `msg_${Date.now()}`,
      type: 'message',
      role: 'assistant',
      model,
      content: [],
      stop_reason: null,
      usage: { input_tokens: 10, output_tokens: 0 },
    },
  },
];

/** SSE events for a plain text answer. */
export function textEvents(model, text) {
  return [
    messageStart(model),
    [
      'content_block_start',
      { type: 'content_block_start', index: 0, content_block: { type: 'text', text: '' } },
    ],
    [
      'content_block_delta',
      { type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text } },
    ],
    ['content_block_stop', { type: 'content_block_stop', index: 0 }],
    [
      'message_delta',
      { type: 'message_delta', delta: { stop_reason: 'end_turn' }, usage: { output_tokens: 5 } },
    ],
    ['message_stop', { type: 'message_stop' }],
  ];
}

/** SSE events for one tool call. */
export function toolUseEvents(model, id, name, input) {
  return [
    messageStart(model),
    [
      'content_block_start',
      {
        type: 'content_block_start',
        index: 0,
        content_block: { type: 'tool_use', id, name, input: {} },
      },
    ],
    [
      'content_block_delta',
      {
        type: 'content_block_delta',
        index: 0,
        delta: { type: 'input_json_delta', partial_json: JSON.stringify(input) },
      },
    ],
    ['content_block_stop', { type: 'content_block_stop', index: 0 }],
    [
      'message_delta',
      { type: 'message_delta', delta: { stop_reason: 'tool_use' }, usage: { output_tokens: 5 } },
    ],
    ['message_stop', { type: 'message_stop' }],
  ];
}

const hasToolResult = (body) =>
  Array.isArray(body?.messages) &&
  body.messages.some(
    (message) =>
      Array.isArray(message?.content) &&
      message.content.some((block) => block?.type === 'tool_result'),
  );

/**
 * Decide the mock model's answer. Requests without tools (titles, summaries) get text. An
 * agent turn gets one `read` call on `toolFile` if the harness offers that tool, then text.
 */
export function chooseResponse(body, toolFile) {
  const model = typeof body?.model === 'string' ? body.model : 'mock-model';
  const tools = Array.isArray(body?.tools) ? body.tools.map((tool) => tool?.name) : [];
  if (tools.length === 0 || hasToolResult(body) || !tools.includes('read')) {
    return { kind: 'text', events: textEvents(model, FINAL_TEXT) };
  }
  return {
    kind: 'tool',
    events: toolUseEvents(model, 'toolu_lurad_1', 'read', { file_path: toolFile }),
  };
}

const listen = async (server) => {
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const address = server.address();
  if (address === null || typeof address === 'string') throw new Error('server has no TCP address');
  return address.port;
};

const closeServer = async (server) => {
  server.closeAllConnections();
  await new Promise((resolve) => server.close(() => resolve()));
};

/** Start the mock Messages API. `requests` collects every request it receives. */
export async function startModelServer({ toolFile }) {
  const requests = [];
  const server = createServer((req, res) => {
    readBody(req)
      .then((raw) => {
        let body;
        try {
          body = raw.length === 0 ? undefined : JSON.parse(raw.toString('utf8'));
        } catch {
          body = { unparsed: raw.toString('utf8').slice(0, 200) };
        }
        const record = { method: req.method, path: req.url, headers: { ...req.headers }, body };
        requests.push(record);
        if (req.method === 'POST' && /\/v1\/messages$/.test(req.url ?? '')) {
          const response = chooseResponse(body, toolFile);
          record.answered = response.kind;
          sse(res, response.events);
          return;
        }
        if (req.method === 'GET' && /\/v1\/models$/.test(req.url ?? '')) {
          record.answered = 'models';
          res.writeHead(200, { 'content-type': 'application/json' });
          res.end(JSON.stringify({ data: [], has_more: false }));
          return;
        }
        record.answered = 'not-found';
        res.writeHead(404, { 'content-type': 'application/json' });
        res.end(
          JSON.stringify({ type: 'error', error: { type: 'not_found_error', message: 'mock' } }),
        );
      })
      .catch((error) => {
        requests.push({ method: req.method, path: req.url, error: String(error) });
        res.destroy();
      });
  });
  const port = await listen(server);
  return { url: `http://127.0.0.1:${port}`, requests, close: () => closeServer(server) };
}

/** Start the refusing proxy. `attempts` collects every request and tunnel it refuses. */
export async function startCaptureProxy() {
  const attempts = [];
  const server = createServer((req, res) => {
    attempts.push({ kind: 'http', method: req.method, target: req.url, host: req.headers.host });
    req.resume();
    res.writeHead(403, { 'content-type': 'text/plain' });
    res.end('blocked by the Lurad no-telemetry test\n');
  });
  server.on('connect', (req, socket) => {
    attempts.push({ kind: 'connect', target: req.url });
    socket.end('HTTP/1.1 403 Forbidden\r\n\r\n');
  });
  const port = await listen(server);
  return { url: `http://127.0.0.1:${port}`, attempts, close: () => closeServer(server) };
}

/**
 * List every telemetry marker in captured traffic.
 * @param requests - requests the model server received.
 * @param attempts - requests and tunnels the capture proxy refused.
 * @returns human-readable findings; empty means no telemetry was seen.
 */
export function findTelemetry(requests, attempts) {
  const findings = [];
  requests.forEach((request, index) => {
    for (const name of Object.keys(request.headers ?? {})) {
      const lower = name.toLowerCase();
      if (TELEMETRY_HEADER_PREFIXES.some((prefix) => lower.startsWith(prefix))) {
        findings.push(`request ${index} (${request.path}) sent header ${lower}`);
      }
    }
    const body = request.body;
    if (body !== null && typeof body === 'object' && !Array.isArray(body)) {
      for (const key of Object.keys(body)) {
        if (key.startsWith(TELEMETRY_BODY_PREFIX))
          findings.push(`request ${index} (${request.path}) sent body field ${key}`);
      }
    }
  });
  for (const attempt of attempts) {
    const target = `${attempt.target ?? ''} ${attempt.host ?? ''}`;
    const known = TELEMETRY_HOSTS.find((host) => target.includes(host));
    findings.push(
      `outbound ${attempt.kind} attempt to ${attempt.target ?? attempt.host}` +
        (known === undefined ? '' : ` (telemetry host ${known})`),
    );
  }
  return findings;
}
