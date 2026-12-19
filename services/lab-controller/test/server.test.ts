import { request as httpRequest } from 'node:http';
import type { AddressInfo } from 'node:net';
import type { Server } from 'node:http';

import { createLogger } from '@lurad/log';
import type { LabAccess, LabSummary } from '@lurad/protocol';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import type { LabBackend } from '../src/backend.js';
import { LabError } from '../src/errors.js';
import { ExerciseCatalog } from '../src/exercise.js';
import type { Exercise } from '../src/exercise.js';
import { createLabControllerServer } from '../src/server.js';

const TOKEN = 'a'.repeat(40);
const exercise: Exercise = {
  id: 'hello-lab',
  title: 'Hello lab',
  summary: 'Find the services.',
  attackBox: { image: 'attack-box' },
  targets: [{ name: 'target', image: 'hello-target' }],
  scope: [],
};
const lab: LabSummary = {
  id: 'lab-1',
  exercise: 'hello-lab',
  status: 'running',
  createdAt: '2026-12-17T00:00:00.000Z',
  workdir: '/home/student/work',
  machines: [],
  scope: [],
};

let server: Server;
let base: string;
let calls: string[];
let logged: string[];

beforeEach(async () => {
  calls = [];
  logged = [];
  const backend: LabBackend = {
    create: (ex) => {
      calls.push(`create ${ex.id}`);
      return Promise.resolve(lab);
    },
    list: () => Promise.resolve([lab]),
    get: (id) => Promise.resolve(id === 'lab-1' ? lab : undefined),
    reset: (id) => {
      calls.push(`reset ${id}`);
      return id === 'lab-1'
        ? Promise.resolve(lab)
        : Promise.reject(new LabError('not_found', `no lab "${id}"`));
    },
    delete: (id) => Promise.resolve(id === 'lab-1'),
    access: (id) => {
      if (id === 'boom') return Promise.reject(new Error('docker exploded with secret stuff'));
      return Promise.resolve({ labId: id } as unknown as LabAccess);
    },
  };
  const exercises = {
    list: () => Promise.resolve([exercise]),
    get: (id: string) => Promise.resolve(id === exercise.id ? exercise : undefined),
  } as unknown as ExerciseCatalog;
  server = createLabControllerServer({
    backend,
    exercises,
    token: TOKEN,
    log: createLogger('test', { write: (line) => logged.push(line), level: 'debug' }),
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  base = `http://127.0.0.1:${String((server.address() as AddressInfo).port)}`;
});

afterEach(async () => {
  await new Promise<void>((resolve) =>
    server.close(() => {
      resolve();
    }),
  );
});

const auth = { Authorization: `Bearer ${TOKEN}` };

async function call(
  method: string,
  path: string,
  init: { body?: unknown; headers?: Record<string, string> } = {},
) {
  const response = await fetch(`${base}${path}`, {
    method,
    headers: {
      ...auth,
      ...(init.body !== undefined ? { 'Content-Type': 'application/json' } : {}),
      ...init.headers,
    },
    ...(init.body !== undefined
      ? { body: typeof init.body === 'string' ? init.body : JSON.stringify(init.body) }
      : {}),
  });
  const text = await response.text();
  return {
    status: response.status,
    headers: response.headers,
    body: text === '' ? undefined : (JSON.parse(text) as unknown),
  };
}

describe('authentication', () => {
  it.each([
    ['no header', {}],
    ['wrong token', { Authorization: `Bearer ${'b'.repeat(40)}` }],
    ['token prefix', { Authorization: `Bearer ${TOKEN.slice(0, 39)}` }],
    ['wrong scheme', { Authorization: `Basic ${TOKEN}` }],
  ])('rejects %s with 401', async (_label, headers) => {
    const response = await fetch(`${base}/v1/labs`, { headers });
    expect(response.status).toBe(401);
    expect(response.headers.get('www-authenticate')).toBe('Bearer');
  });

  it('rejects a non-loopback Host header (DNS rebinding) even with the token', async () => {
    const status = await new Promise<number>((resolve, reject) => {
      const req = httpRequest(
        `${base}/v1/labs`,
        { headers: { ...auth, Host: 'attacker.example:80' } },
        (res) => {
          res.resume();
          resolve(res.statusCode ?? 0);
        },
      );
      req.on('error', reject);
      req.end();
    });
    expect(status).toBe(421);
  });

  it('refuses to start with a short token', () => {
    expect(() =>
      createLabControllerServer({
        backend: {} as LabBackend,
        exercises: new ExerciseCatalog('unused'),
        token: 'short',
        log: createLogger('t', { write: () => undefined }),
      }),
    ).toThrow(/at least 32/);
  });
});

describe('routes', () => {
  it('lists exercises without their internals', async () => {
    const response = await call('GET', '/v1/exercises');
    expect(response.body).toEqual({
      exercises: [{ id: 'hello-lab', title: 'Hello lab', summary: 'Find the services.' }],
    });
    expect(response.headers.get('cache-control')).toBe('no-store');
  });

  it('creates a lab from an exercise', async () => {
    const response = await call('POST', '/v1/labs', { body: { exercise: 'hello-lab' } });
    expect(response.status).toBe(201);
    expect(response.headers.get('location')).toBe('/v1/labs/lab-1');
    expect(response.body).toEqual(lab);
    expect(calls).toEqual(['create hello-lab']);
  });

  it.each([
    ['unknown exercise', { exercise: 'nope' }, 404, 'unknown_exercise'],
    ['missing field', { name: 'hello-lab' }, 400, 'bad_request'],
    ['not JSON', '{oops', 400, 'bad_request'],
  ])('rejects a create with %s', async (_label, body, status, code) => {
    const response = await call('POST', '/v1/labs', { body });
    expect(response.status).toBe(status);
    expect(response.body).toMatchObject({ error: { code } });
    expect(calls).toEqual([]);
  });

  it('rejects a body that is not JSON-typed or too large', async () => {
    expect(
      (await call('POST', '/v1/labs', { body: '{}', headers: { 'Content-Type': 'text/plain' } }))
        .status,
    ).toBe(415);
    expect(
      (await call('POST', '/v1/labs', { body: { exercise: 'x'.repeat(20_000) } })).status,
    ).toBe(413);
  });

  it('gets, resets, deletes and opens access', async () => {
    expect((await call('GET', '/v1/labs')).body).toEqual({ labs: [lab] });
    expect((await call('GET', '/v1/labs/lab-1')).body).toEqual(lab);
    expect((await call('GET', '/v1/labs/lab-2')).status).toBe(404);
    expect((await call('POST', '/v1/labs/lab-1/reset')).status).toBe(200);
    expect((await call('POST', '/v1/labs/lab-2/reset')).body).toMatchObject({
      error: { code: 'not_found' },
    });
    expect((await call('POST', '/v1/labs/lab-1/access')).body).toEqual({ labId: 'lab-1' });
    const deleted = await call('DELETE', '/v1/labs/lab-1');
    expect(deleted.status).toBe(204);
    expect(deleted.body).toBeUndefined();
    expect((await call('DELETE', '/v1/labs/lab-2')).status).toBe(404);
  });

  it('answers wrong methods with 405 and Allow, and unknown paths with 404', async () => {
    const wrong = await call('GET', '/v1/labs/lab-1/access');
    expect(wrong.status).toBe(405);
    expect(wrong.headers.get('allow')).toBe('POST');
    expect((await call('PUT', '/v1/labs')).headers.get('allow')).toBe('GET, POST');
    expect((await call('GET', '/v2/labs')).status).toBe(404);
    expect((await call('GET', '/v1/labs/lab-1/other')).status).toBe(404);
  });

  it('hides internal errors from the client and never logs the bearer token', async () => {
    const response = await call('POST', '/v1/labs/boom/access');
    expect(response.status).toBe(500);
    expect(JSON.stringify(response.body)).not.toContain('secret stuff');
    expect(logged.join('')).toContain('secret stuff');
    expect(logged.join('')).not.toContain(TOKEN);
  });
});
