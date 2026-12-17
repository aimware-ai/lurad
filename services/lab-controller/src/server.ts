/**
 * The Lab Controller's HTTP API, `/v1`, for one client: the Lurad Host.
 *
 * It listens on loopback only, requires a bearer token on every request, and accepts only a
 * loopback `Host` header, so a web page in a browser cannot reach it through DNS rebinding.
 */
import { createHash, timingSafeEqual } from 'node:crypto';
import type { IncomingMessage, Server, ServerResponse } from 'node:http';
import { createServer } from 'node:http';

import type { Logger } from '@lurad/log';
import type { LabApiErrorBody } from '@lurad/protocol';

import type { LabBackend } from './backend.js';
import { LabError } from './errors.js';
import type { ExerciseCatalog } from './exercise.js';

export interface LabControllerServerOptions {
  readonly backend: LabBackend;
  readonly exercises: ExerciseCatalog;
  readonly token: string;
  readonly log: Logger;
}

/** Shortest bearer token the controller accepts at start-up. */
export const MIN_TOKEN_LENGTH = 32;
const MAX_BODY_BYTES = 16 * 1024;
const LOOPBACK_HOSTS = new Set(['127.0.0.1', 'localhost', '[::1]']);

class HttpError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
    readonly headers: Readonly<Record<string, string>> = {},
  ) {
    super(message);
  }
}

function digest(value: string): Buffer {
  return createHash('sha256').update(value, 'utf8').digest();
}

function send(
  response: ServerResponse,
  status: number,
  body: unknown,
  headers: Readonly<Record<string, string>> = {},
): void {
  const payload = status === 204 ? '' : JSON.stringify(body);
  response.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
    'Content-Length': String(Buffer.byteLength(payload)),
    ...headers,
  });
  response.end(payload);
}

function sendError(
  response: ServerResponse,
  status: number,
  code: string,
  message: string,
  headers?: Record<string, string>,
): void {
  const body: LabApiErrorBody = { error: { code, message } };
  send(response, status, body, headers);
}

async function readJson(request: IncomingMessage): Promise<unknown> {
  const type = request.headers['content-type'] ?? '';
  if (!/^application\/json(?:\s*;|$)/i.test(type)) {
    throw new HttpError(415, 'unsupported_media_type', 'send the body as application/json');
  }
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of request) {
    const buffer = chunk as Buffer;
    size += buffer.length;
    if (size > MAX_BODY_BYTES)
      throw new HttpError(
        413,
        'body_too_large',
        `the body is over ${String(MAX_BODY_BYTES)} bytes`,
      );
    chunks.push(buffer);
  }
  try {
    return JSON.parse(Buffer.concat(chunks).toString('utf8')) as unknown;
  } catch {
    throw new HttpError(400, 'bad_request', 'the body is not valid JSON');
  }
}

function hostIsLoopback(host: string | undefined): boolean {
  if (host === undefined) return false;
  const match = /^(\[[^\]]+\]|[^:]+)(?::\d{1,5})?$/.exec(host.trim().toLowerCase());
  return match?.[1] !== undefined && LOOPBACK_HOSTS.has(match[1]);
}

export function createLabControllerServer(options: LabControllerServerOptions): Server {
  if (options.token.length < MIN_TOKEN_LENGTH) {
    throw new Error(
      `the Lab Controller token must be at least ${String(MIN_TOKEN_LENGTH)} characters`,
    );
  }
  const expected = digest(`Bearer ${options.token}`);
  const { backend, exercises, log } = options;

  const route = async (request: IncomingMessage, response: ServerResponse): Promise<void> => {
    if (!hostIsLoopback(request.headers.host))
      throw new HttpError(421, 'misdirected', 'this service answers on loopback only');
    const authorization = request.headers.authorization;
    if (authorization === undefined || !timingSafeEqual(digest(authorization), expected)) {
      throw new HttpError(401, 'unauthorized', 'a valid bearer token is required', {
        'WWW-Authenticate': 'Bearer',
      });
    }

    const url = new URL(request.url ?? '/', 'http://localhost');
    const parts = url.pathname.split('/').filter((part) => part.length > 0);
    const method = request.method ?? 'GET';
    if (parts[0] !== 'v1') throw new HttpError(404, 'not_found', 'no such route');
    const allow = (methods: string): never => {
      throw new HttpError(405, 'method_not_allowed', `use ${methods}`, { Allow: methods });
    };

    // /v1/exercises
    if (parts[1] === 'exercises' && parts.length === 2) {
      if (method !== 'GET') allow('GET');
      const list = await exercises.list();
      send(response, 200, {
        exercises: list.map(({ id, title, summary }) => ({ id, title, summary })),
      });
      return;
    }

    if (parts[1] !== 'labs') throw new HttpError(404, 'not_found', 'no such route');

    // /v1/labs
    if (parts.length === 2) {
      if (method === 'GET') {
        send(response, 200, { labs: await backend.list() });
        return;
      }
      if (method !== 'POST') allow('GET, POST');
      const body = await readJson(request);
      const exerciseId =
        typeof body === 'object' && body !== null && !Array.isArray(body)
          ? (body as Record<string, unknown>).exercise
          : undefined;
      if (typeof exerciseId !== 'string')
        throw new LabError('bad_request', 'send {"exercise": "<id>"}');
      const exercise = await exercises.get(exerciseId);
      if (exercise === undefined)
        throw new LabError('unknown_exercise', `no exercise "${exerciseId}"`);
      const lab = await backend.create(exercise);
      send(response, 201, lab, { Location: `/v1/labs/${lab.id}` });
      return;
    }

    const labId = parts[2] ?? '';
    // /v1/labs/:id
    if (parts.length === 3) {
      if (method === 'GET') {
        const lab = await backend.get(labId);
        if (lab === undefined) throw new LabError('not_found', `no lab "${labId}"`);
        send(response, 200, lab);
        return;
      }
      if (method === 'DELETE') {
        if (!(await backend.delete(labId))) throw new LabError('not_found', `no lab "${labId}"`);
        send(response, 204, undefined);
        return;
      }
      allow('GET, DELETE');
    }

    // /v1/labs/:id/reset and /v1/labs/:id/access
    if (parts.length === 4 && (parts[3] === 'reset' || parts[3] === 'access')) {
      if (method !== 'POST') allow('POST');
      if (parts[3] === 'reset') {
        send(response, 200, await backend.reset(labId));
      } else {
        send(response, 200, await backend.access(labId));
      }
      return;
    }
    throw new HttpError(404, 'not_found', 'no such route');
  };

  return createServer((request, response) => {
    const started = Date.now();
    route(request, response)
      .catch((error: unknown) => {
        if (error instanceof HttpError) {
          sendError(response, error.status, error.code, error.message, { ...error.headers });
        } else if (error instanceof LabError) {
          if (error.status >= 500) log.error('lab operation failed', { error });
          sendError(response, error.status, error.code, error.message);
        } else {
          log.error('request failed', { error });
          if (!response.headersSent)
            sendError(response, 500, 'internal', 'internal error; see the Lab Controller log');
        }
      })
      .finally(() => {
        // Paths hold only route names and lab ids; never log headers or bodies.
        log.debug('request', {
          method: request.method,
          path: request.url,
          status: response.statusCode,
          ms: Date.now() - started,
        });
      });
  });
}
