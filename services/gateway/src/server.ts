/**
 * The model gateway's HTTP surface: the DeepSeek Messages API shape, for one client.
 *
 * The Host's dsh points `DEEPSEEK_BASE_URL` at `<gateway>/anthropic` and sends the per-launch
 * gateway token as its API key. The gateway checks that token, swaps in the real key, applies
 * the sampling policy and streams the upstream answer back unchanged. The real key therefore
 * never reaches the agent process.
 *
 * Routes: `POST /anthropic/v1/messages` and `GET /models` (the listing dsh reads from the
 * origin of its base URL), filtered to the models the gateway serves. Nothing else.
 */
import { createHash, timingSafeEqual } from 'node:crypto';
import type { IncomingMessage, Server, ServerResponse } from 'node:http';
import { createServer } from 'node:http';
import { Readable } from 'node:stream';
import type { ReadableStream as WebReadableStream } from 'node:stream/web';

import type { Logger } from '@lurad/log';

import type { ModelRoute } from './policy.js';
import { applyPolicy, PolicyError } from './policy.js';

export interface GatewayServerOptions {
  /** The token the Host presents as its API key. */
  readonly token: string;
  /** Upstream Messages base, e.g. `https://api.deepseek.com/anthropic`. */
  readonly upstreamBaseUrl: string;
  /** The real API key, sent upstream as `x-api-key`. */
  readonly upstreamApiKey: string;
  readonly models: ReadonlyMap<string, ModelRoute>;
  readonly log: Logger;
  /** For tests. */
  readonly fetch?: typeof fetch;
  /** Time allowed for upstream response headers. Default 120 s. */
  readonly headersTimeoutMs?: number;
}

export const MIN_TOKEN_LENGTH = 32;
/** A 768K-token context with inline images fits well under this. */
export const MAX_BODY_BYTES = 64 * 1024 * 1024;
const LOOPBACK_HOSTS = new Set(['127.0.0.1', 'localhost', '[::1]']);
const ANTHROPIC_VERSION = /^\d{4}-\d{2}-\d{2}$/;
const ANTHROPIC_BETA = /^[a-z0-9-]+(?:,[a-z0-9-]+)*$/;
const USER_AGENT = 'Lurad-Gateway/0.0.0';
/** The Host's base URL is `<gateway>/anthropic`, whatever the upstream is. */
export const MESSAGES_PATH = '/anthropic/v1/messages';

class GatewayHttpError extends Error {
  constructor(
    readonly status: number,
    readonly type: string,
    message: string,
  ) {
    super(message);
  }
}

function digest(value: string): Buffer {
  return createHash('sha256').update(value, 'utf8').digest();
}

/** An error in the Messages API's own shape, which dsh already decodes. */
function sendError(response: ServerResponse, status: number, type: string, message: string): void {
  if (response.headersSent) {
    response.destroy();
    return;
  }
  const payload = JSON.stringify({ type: 'error', error: { type, message } });
  response.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': String(Buffer.byteLength(payload)),
    'Cache-Control': 'no-store',
  });
  response.end(payload);
}

function hostIsLoopback(host: string | undefined): boolean {
  if (host === undefined) return false;
  const match = /^(\[[^\]]+\]|[^:]+)(?::\d{1,5})?$/.exec(host.trim().toLowerCase());
  return match?.[1] !== undefined && LOOPBACK_HOSTS.has(match[1]);
}

async function readBody(request: IncomingMessage): Promise<Buffer> {
  const declared = Number(request.headers['content-length'] ?? '0');
  if (declared > MAX_BODY_BYTES)
    throw new GatewayHttpError(413, 'request_too_large', 'the request body is too large');
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of request) {
    const buffer = chunk as Buffer;
    size += buffer.length;
    if (size > MAX_BODY_BYTES)
      throw new GatewayHttpError(413, 'request_too_large', 'the request body is too large');
    chunks.push(buffer);
  }
  return Buffer.concat(chunks);
}

function header(request: IncomingMessage, name: string): string | undefined {
  const value = request.headers[name];
  return Array.isArray(value) ? value[0] : value;
}

export function createGatewayServer(options: GatewayServerOptions): Server {
  if (options.token.length < MIN_TOKEN_LENGTH) {
    throw new Error(`the gateway token must be at least ${String(MIN_TOKEN_LENGTH)} characters`);
  }
  if (options.upstreamApiKey.length === 0) throw new Error('the upstream API key is empty');
  const expected = digest(options.token);
  const upstream = new URL(options.upstreamBaseUrl.replace(/\/+$/, ''));
  if (
    upstream.protocol !== 'https:' &&
    !LOOPBACK_HOSTS.has(upstream.hostname) &&
    upstream.hostname !== '::1'
  ) {
    throw new Error('the upstream must use https (plain http only on loopback)');
  }
  const messagesUrl = `${upstream.href.replace(/\/+$/, '')}${upstream.pathname.endsWith('/v1') ? '' : '/v1'}/messages`;
  const modelsUrl = new URL('/models', upstream.origin).href;
  const doFetch = options.fetch ?? fetch;
  const headersTimeoutMs = options.headersTimeoutMs ?? 120_000;
  const { log, models } = options;

  const authorized = (request: IncomingMessage): boolean => {
    const apiKey = header(request, 'x-api-key');
    const bearer = /^Bearer\s+(.+)$/i.exec(header(request, 'authorization') ?? '')?.[1];
    const key = apiKey !== undefined && apiKey !== '' ? apiKey : bearer;
    return key !== undefined && timingSafeEqual(digest(key), expected);
  };

  /** Fetch upstream, cancelled when the client goes away or the headers take too long. */
  const callUpstream = async (
    request: IncomingMessage,
    response: ServerResponse,
    url: string,
    init: RequestInit,
  ): Promise<Response> => {
    const controller = new AbortController();
    const onClose = () => {
      if (!response.writableFinished) controller.abort(new Error('client disconnected'));
    };
    response.on('close', onClose);
    request.on('aborted', onClose);
    const timeout = new Error('upstream response headers timed out');
    const timer = setTimeout(() => {
      controller.abort(timeout);
    }, headersTimeoutMs);
    try {
      return await doFetch(url, { ...init, signal: controller.signal, redirect: 'error' });
    } catch (error) {
      if (response.destroyed) throw error;
      if (controller.signal.reason === timeout) {
        throw new GatewayHttpError(504, 'api_error', 'the model provider did not answer in time');
      }
      log.warn('upstream unreachable', { url, error });
      throw new GatewayHttpError(502, 'api_error', 'the model provider could not be reached');
    } finally {
      clearTimeout(timer);
    }
  };

  const relay = async (upstreamResponse: Response, response: ServerResponse): Promise<void> => {
    const contentType = upstreamResponse.headers.get('content-type') ?? 'application/octet-stream';
    response.writeHead(upstreamResponse.status, {
      'Content-Type': contentType,
      'Cache-Control': 'no-store',
    });
    if (upstreamResponse.body === null) {
      response.end();
      return;
    }
    const stream = Readable.fromWeb(upstreamResponse.body as WebReadableStream<Uint8Array>);
    await new Promise<void>((resolve) => {
      stream.on('error', (error) => {
        // The client hanging up aborts the upstream call, which surfaces here; that is normal.
        if (response.destroyed || response.writableFinished) {
          log.info('client closed the stream', { reason: error.message });
        } else {
          log.warn('upstream stream ended early', { error });
        }
        response.destroy();
        resolve();
      });
      response.on('close', () => {
        stream.destroy();
        resolve();
      });
      stream.pipe(response);
    });
  };

  const messages = async (request: IncomingMessage, response: ServerResponse): Promise<void> => {
    const started = Date.now();
    const raw = await readBody(request);
    let parsed: unknown;
    try {
      parsed = JSON.parse(raw.toString('utf8')) as unknown;
    } catch {
      throw new GatewayHttpError(
        400,
        'invalid_request_error',
        'the request body is not valid JSON',
      );
    }
    let outcome;
    try {
      outcome = applyPolicy(parsed, models);
    } catch (error) {
      if (error instanceof PolicyError)
        throw new GatewayHttpError(400, 'invalid_request_error', error.message);
      throw error;
    }

    const version = header(request, 'anthropic-version') ?? '2023-06-01';
    if (!ANTHROPIC_VERSION.test(version))
      throw new GatewayHttpError(400, 'invalid_request_error', 'bad anthropic-version');
    const beta = header(request, 'anthropic-beta');
    if (beta !== undefined && !ANTHROPIC_BETA.test(beta))
      throw new GatewayHttpError(400, 'invalid_request_error', 'bad anthropic-beta');

    const upstreamResponse = await callUpstream(request, response, messagesUrl, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        accept: 'text/event-stream',
        'anthropic-version': version,
        ...(beta !== undefined ? { 'anthropic-beta': beta } : {}),
        'user-agent': USER_AGENT,
        'x-api-key': options.upstreamApiKey,
      },
      body: JSON.stringify(outcome.body),
    });
    log.info('model request', {
      model: outcome.model,
      effort: outcome.effort,
      status: upstreamResponse.status,
      upstreamRequestId: upstreamResponse.headers.get('x-request-id') ?? undefined,
      headersMs: Date.now() - started,
    });
    await relay(upstreamResponse, response);
  };

  const listModels = async (request: IncomingMessage, response: ServerResponse): Promise<void> => {
    const upstreamResponse = await callUpstream(request, response, modelsUrl, {
      method: 'GET',
      headers: {
        accept: 'application/json',
        'user-agent': USER_AGENT,
        'x-api-key': options.upstreamApiKey,
      },
    });
    if (!upstreamResponse.ok) {
      await relay(upstreamResponse, response);
      return;
    }
    const listing = (await upstreamResponse.json()) as { data?: unknown };
    const byUpstreamId = new Map([...models.values()].map((route) => [route.upstreamId, route.id]));
    const data = (Array.isArray(listing.data) ? (listing.data as unknown[]) : []).flatMap(
      (entry) => {
        if (typeof entry !== 'object' || entry === null) return [];
        const id = byUpstreamId.get(String((entry as { id?: unknown }).id));
        return id === undefined ? [] : [{ ...entry, id }];
      },
    );
    const payload = JSON.stringify({ ...listing, data });
    response.writeHead(200, {
      'Content-Type': 'application/json; charset=utf-8',
      'Content-Length': String(Buffer.byteLength(payload)),
      'Cache-Control': 'no-store',
    });
    response.end(payload);
  };

  const route = async (request: IncomingMessage, response: ServerResponse): Promise<void> => {
    if (!hostIsLoopback(request.headers.host))
      throw new GatewayHttpError(421, 'permission_error', 'loopback only');
    if (!authorized(request))
      throw new GatewayHttpError(401, 'authentication_error', 'invalid gateway token');
    const path = new URL(request.url ?? '/', 'http://localhost').pathname.replace(/\/+$/, '');
    if (path === MESSAGES_PATH) {
      if (request.method !== 'POST')
        throw new GatewayHttpError(405, 'invalid_request_error', 'use POST');
      await messages(request, response);
      return;
    }
    if (path === '/models') {
      if (request.method !== 'GET')
        throw new GatewayHttpError(405, 'invalid_request_error', 'use GET');
      await listModels(request, response);
      return;
    }
    throw new GatewayHttpError(404, 'not_found_error', 'not served by the Lurad gateway');
  };

  return createServer((request, response) => {
    route(request, response).catch((error: unknown) => {
      if (error instanceof GatewayHttpError) {
        if (error.status >= 500)
          log.warn('gateway error', { status: error.status, message: error.message });
        sendError(response, error.status, error.type, error.message);
        return;
      }
      if (response.destroyed) return;
      log.error('gateway request failed', { error });
      sendError(response, 500, 'api_error', 'internal gateway error');
    });
  });
}
