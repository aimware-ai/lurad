import type { IncomingMessage, Server, ServerResponse } from 'node:http';
import { createServer, request as httpRequest } from 'node:http';
import type { AddressInfo } from 'node:net';

import { createLogger } from '@lurad/log';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { parseModelRoutes } from '../src/policy.js';
import { startGateway } from '../src/start.js';
import type { RunningGateway } from '../src/start.js';

const TOKEN = 'gateway-test-token-0123456789abcdefghij';
const REAL_KEY = 'sk-real-upstream-key-must-stay-hidden';

interface Seen {
  readonly method: string | undefined;
  readonly url: string | undefined;
  readonly headers: IncomingMessage['headers'];
  readonly body: string;
}

let upstream: Server;
let upstreamUrl: string;
let seen: Seen[];
let handler: (req: IncomingMessage, res: ServerResponse, body: string) => void;
let gateway: RunningGateway;
let logs: string[];

async function listen(server: Server): Promise<string> {
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  return `http://127.0.0.1:${String((server.address() as AddressInfo).port)}`;
}

beforeEach(async () => {
  seen = [];
  logs = [];
  handler = (_req, res) => {
    res.writeHead(200, { 'content-type': 'text/event-stream' });
    res.end('event: message_stop\ndata: {"type":"message_stop"}\n\n');
  };
  upstream = createServer((req, res) => {
    const chunks: Buffer[] = [];
    req.on('data', (chunk: Buffer) => chunks.push(chunk));
    req.on('end', () => {
      const body = Buffer.concat(chunks).toString('utf8');
      seen.push({ method: req.method, url: req.url, headers: req.headers, body });
      handler(req, res, body);
    });
  });
  upstreamUrl = await listen(upstream);
  gateway = await startGateway({
    token: TOKEN,
    upstreamApiKey: REAL_KEY,
    upstreamBaseUrl: `${upstreamUrl}/anthropic`,
    models: parseModelRoutes('deepseek-flash'),
    log: createLogger('gw-test', { level: 'debug', write: (line) => logs.push(line) }),
  });
});

afterEach(async () => {
  await gateway.close();
  upstream.closeAllConnections();
  await new Promise<void>((resolve) =>
    upstream.close(() => {
      resolve();
    }),
  );
  expect(logs.join('')).not.toContain(REAL_KEY);
  expect(logs.join('')).not.toContain(TOKEN);
});

const messageBody = {
  model: 'deepseek-flash',
  stream: true,
  max_tokens: 10,
  temperature: 0.2,
  thinking: { type: 'enabled' },
  output_config: { effort: 'low' },
  messages: [{ role: 'user', content: 'hi' }],
};

function post(body: unknown, headers: Record<string, string> = {}) {
  return fetch(`${gateway.baseUrl}/v1/messages`, {
    method: 'POST',
    headers: {
      'x-api-key': TOKEN,
      'content-type': 'application/json',
      'anthropic-version': '2023-06-01',
      ...headers,
    },
    body: JSON.stringify(body),
  });
}

describe('authentication', () => {
  it.each([
    ['no key', {}],
    ['a wrong key', { 'x-api-key': 'x'.repeat(40) }],
    ['the real upstream key', { 'x-api-key': REAL_KEY }],
  ])('rejects %s with 401 and an API-shaped error', async (_label, headers) => {
    const response = await fetch(`${gateway.baseUrl}/v1/messages`, {
      method: 'POST',
      headers,
      body: '{}',
    });
    expect(response.status).toBe(401);
    expect(await response.json()).toEqual({
      type: 'error',
      error: { type: 'authentication_error', message: 'invalid gateway token' },
    });
    expect(seen).toHaveLength(0);
  });

  it('accepts the token as a bearer token too', async () => {
    const response = await post(messageBody, { 'x-api-key': '', authorization: `Bearer ${TOKEN}` });
    expect(response.status).toBe(200);
  });

  it('refuses a non-loopback Host header', async () => {
    const status = await new Promise<number>((resolve, reject) => {
      const req = httpRequest(
        `${gateway.baseUrl}/v1/messages`,
        { method: 'POST', headers: { 'x-api-key': TOKEN, Host: 'evil.example' } },
        (res) => {
          res.resume();
          resolve(res.statusCode ?? 0);
        },
      );
      req.on('error', reject);
      req.end('{}');
    });
    expect(status).toBe(421);
  });

  it('refuses to start with a short token or a plain-http remote upstream', async () => {
    const log = createLogger('t', { write: () => undefined });
    const models = parseModelRoutes('m');
    await expect(
      startGateway({ token: 'short', upstreamApiKey: 'k', models, log }),
    ).rejects.toThrow(/at least 32/);
    await expect(
      startGateway({
        token: TOKEN,
        upstreamApiKey: 'k',
        upstreamBaseUrl: 'http://api.example.com',
        models,
        log,
      }),
    ).rejects.toThrow(/https/);
  });
});

describe('messages', () => {
  it('swaps the key, fixes sampling and forwards only the headers it chooses', async () => {
    const response = await post(messageBody, {
      'anthropic-beta': 'files-api-2025-04-14',
      cookie: 'session=1',
      'x-deepseek-harness-user-id': 'anon-123',
      'x-forwarded-for': '10.0.0.1',
    });
    expect(response.status).toBe(200);
    expect(await response.text()).toContain('message_stop');
    const [request] = seen;
    expect(request?.method).toBe('POST');
    expect(request?.url).toBe('/anthropic/v1/messages');
    expect(request?.headers['x-api-key']).toBe(REAL_KEY);
    expect(request?.headers['anthropic-version']).toBe('2023-06-01');
    expect(request?.headers['anthropic-beta']).toBe('files-api-2025-04-14');
    expect(request?.headers['user-agent']).toBe('Lurad-Gateway/0.0.0');
    for (const name of [
      'cookie',
      'x-deepseek-harness-user-id',
      'x-forwarded-for',
      'authorization',
    ]) {
      expect(request?.headers).not.toHaveProperty(name);
    }
    const body = JSON.parse(request?.body ?? '{}') as Record<string, unknown>;
    expect(body).toMatchObject({
      model: 'deepseek-flash',
      temperature: 1,
      top_p: 0.95,
      output_config: { effort: 'low' },
    });
  });

  it('rejects policy violations before calling upstream', async () => {
    const response = await post({ ...messageBody, model: 'other' });
    expect(response.status).toBe(400);
    expect(await response.json()).toMatchObject({
      type: 'error',
      error: { type: 'invalid_request_error' },
    });
    expect((await post({ ...messageBody }, { 'anthropic-beta': 'bad beta!' })).status).toBe(400);
    const notJson = await fetch(`${gateway.baseUrl}/v1/messages`, {
      method: 'POST',
      headers: { 'x-api-key': TOKEN },
      body: '{oops',
    });
    expect(notJson.status).toBe(400);
    expect(seen).toHaveLength(0);
  });

  it('refuses an oversized body from its declared length', async () => {
    const status = await new Promise<number>((resolve, reject) => {
      const req = httpRequest(
        `${gateway.baseUrl}/v1/messages`,
        {
          method: 'POST',
          headers: { 'x-api-key': TOKEN, 'content-length': String(65 * 1024 * 1024) },
        },
        (res) => {
          res.resume();
          resolve(res.statusCode ?? 0);
        },
      );
      req.on('error', reject);
      req.write('{');
    });
    expect(status).toBe(413);
  });

  it('streams events as they arrive', async () => {
    let finish: () => void = () => undefined;
    handler = (_req, res) => {
      res.writeHead(200, { 'content-type': 'text/event-stream' });
      res.write('event: message_start\ndata: {"type":"message_start"}\n\n');
      finish = () => res.end('event: message_stop\ndata: {"type":"message_stop"}\n\n');
    };
    const response = await post(messageBody);
    expect(response.headers.get('content-type')).toBe('text/event-stream');
    const reader = (response.body as ReadableStream<Uint8Array>).getReader();
    const first = await reader.read();
    expect(new TextDecoder().decode(first.value)).toContain('message_start');
    finish();
    let rest = '';
    for (let chunk = await reader.read(); !chunk.done; chunk = await reader.read())
      rest += new TextDecoder().decode(chunk.value);
    expect(rest).toContain('message_stop');
  });

  it('closes the upstream request when the client goes away', async () => {
    const closed = new Promise<void>((resolve) => {
      handler = (req, res) => {
        res.writeHead(200, { 'content-type': 'text/event-stream' });
        res.write('event: ping\ndata: {}\n\n');
        res.on('close', () => {
          resolve();
        });
        req.socket.on('close', () => {
          resolve();
        });
      };
    });
    const controller = new AbortController();
    const response = await fetch(`${gateway.baseUrl}/v1/messages`, {
      method: 'POST',
      headers: { 'x-api-key': TOKEN, 'content-type': 'application/json' },
      body: JSON.stringify(messageBody),
      signal: controller.signal,
    });
    await (response.body as ReadableStream<Uint8Array>).getReader().read();
    controller.abort();
    await closed;
  });

  it('passes upstream errors through with their status and body', async () => {
    handler = (_req, res) => {
      res.writeHead(429, { 'content-type': 'application/json' });
      res.end('{"type":"error","error":{"type":"rate_limit_error","message":"slow down"}}');
    };
    const response = await post(messageBody);
    expect(response.status).toBe(429);
    expect(await response.json()).toMatchObject({ error: { type: 'rate_limit_error' } });
  });

  it('answers 502 when the upstream is down and 504 when it is silent', async () => {
    upstream.closeAllConnections();
    await new Promise<void>((resolve) =>
      upstream.close(() => {
        resolve();
      }),
    );
    const down = await post(messageBody);
    expect(down.status).toBe(502);
    expect(await down.json()).toMatchObject({ type: 'error', error: { type: 'api_error' } });

    const silent = createServer(() => undefined);
    const silentUrl = await listen(silent);
    const { createGatewayServer } = await import('../src/server.js');
    const server = createGatewayServer({
      token: TOKEN,
      upstreamApiKey: REAL_KEY,
      upstreamBaseUrl: `${silentUrl}/anthropic`,
      models: parseModelRoutes('deepseek-flash'),
      log: createLogger('t', { write: () => undefined }),
      headersTimeoutMs: 200,
    });
    const url = await listen(server);
    try {
      const timedOut = await fetch(`${url}/anthropic/v1/messages`, {
        method: 'POST',
        headers: { 'x-api-key': TOKEN, 'content-type': 'application/json' },
        body: JSON.stringify(messageBody),
      });
      expect(timedOut.status).toBe(504);
    } finally {
      server.closeAllConnections();
      silent.closeAllConnections();
      await new Promise<void>((resolve) =>
        server.close(() => {
          resolve();
        }),
      );
      await new Promise<void>((resolve) =>
        silent.close(() => {
          resolve();
        }),
      );
    }
    // Restart a placeholder so afterEach can close it.
    upstream = createServer();
    await listen(upstream);
  });
});

describe('models and other routes', () => {
  it('lists only the models it serves, from the upstream origin', async () => {
    handler = (_req, res) => {
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(
        JSON.stringify({
          object: 'list',
          data: [{ id: 'deepseek-flash', context_window: 1 }, { id: 'deepseek-v4-pro' }],
        }),
      );
    };
    const origin = new URL(gateway.baseUrl).origin;
    const response = await fetch(`${origin}/models`, { headers: { 'x-api-key': TOKEN } });
    expect(await response.json()).toEqual({
      object: 'list',
      data: [{ id: 'deepseek-flash', context_window: 1 }],
    });
    expect(seen[0]?.url).toBe('/models');
    expect(seen[0]?.headers['x-api-key']).toBe(REAL_KEY);
  });

  it('serves nothing else', async () => {
    const origin = new URL(gateway.baseUrl).origin;
    for (const path of [
      '/anthropic/v1/files',
      '/v1/messages',
      '/anthropic/v1/messages/count_tokens',
      '/',
    ]) {
      expect(
        (await fetch(`${origin}${path}`, { method: 'POST', headers: { 'x-api-key': TOKEN } }))
          .status,
      ).toBe(404);
    }
    expect(
      (await fetch(`${gateway.baseUrl}/v1/messages`, { headers: { 'x-api-key': TOKEN } })).status,
    ).toBe(405);
    expect(seen).toHaveLength(0);
  });
});
