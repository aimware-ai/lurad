/**
 * The Lurad profile's scope injection end to end: start scope-lab, whose exercise authorises only
 * host `web` on ports 8080 and 9000, and check the model request the agent sends. The exercise
 * scope must travel from the Lab Controller (on the lab summary) into the agent's system prompt as
 * course policy, after Lurad's persona, so the agent is told the boundary before it acts. Uses the
 * scripted fake model, so it spends nothing. Needs Docker, OpenSSH and a prepared dsh; run with
 * `pnpm --filter @lurad/host test:docker`.
 */
import { randomBytes } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { createLogger } from '@lurad/log';
import { parseHostMessage } from '@lurad/protocol';
import type { HostMessage, LabSummary } from '@lurad/protocol';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { WebSocket } from 'ws';

import { loadConfig } from '../src/config.js';
import { startHost } from '../src/start.js';
import type { RunningHost } from '../src/start.js';

import { startFakeModel } from './fake-model.js';
import type { FakeModel } from './fake-model.js';

const TOKEN = randomBytes(32).toString('base64url');
const UPSTREAM_KEY = 'fake-upstream-key-for-scope';
const log = createLogger('host-scope-e2e', { level: 'warn' });

const SCOPE_MARK = 'Authorised scope';
const IN_SCOPE = 'web: ports 8080, 9000';

let model: FakeModel | undefined;
let host: RunningHost | undefined;
let home: string;
let ws: WebSocket | undefined;
let lab: LabSummary | undefined;
const messages: HostMessage[] = [];
let nextRequest = 1;

function need<T>(value: T | undefined, name: string): T {
  if (value === undefined) throw new Error(`${name} did not start`);
  return value;
}

async function waitUntil(
  what: string,
  check: () => boolean,
  timeout: number,
  interval = 100,
): Promise<void> {
  const deadline = Date.now() + timeout;
  while (!check()) {
    if (Date.now() > deadline) throw new Error(`timed out waiting for ${what}`);
    await new Promise((resolve) => setTimeout(resolve, interval));
  }
}

async function request(body: Record<string, unknown>, timeout = 15_000) {
  const requestId = `s${String(nextRequest++)}`;
  need(ws, 'the window socket').send(JSON.stringify({ ...body, requestId }));
  await waitUntil(
    `the reply to ${String(body.type)}`,
    () => messages.some((m) => m.type === 'reply' && m.requestId === requestId),
    timeout,
  );
  const reply = messages.find((m) => m.type === 'reply' && m.requestId === requestId);
  if (reply?.type !== 'reply') throw new Error('unreachable');
  if (!reply.ok)
    throw new Error(`${String(body.type)} failed: ${reply.error.code}: ${reply.error.message}`);
  return reply.result as Record<string, unknown> | undefined;
}

beforeAll(async () => {
  const upstream = await startFakeModel();
  model = upstream;
  home = mkdtempSync(join(tmpdir(), 'lurad-host-scope-'));
  const config = loadConfig({
    ...process.env,
    DEEPSEEK_API_KEY: UPSTREAM_KEY,
    LURAD_ENV_FILE: join(home, 'none.env'),
    LURAD_HOME: home,
    LURAD_GATEWAY_UPSTREAM_URL: upstream.baseUrl,
    // No LURAD_AGENT_PROFILE: the default is the shipped Lurad profile.
  });
  expect(config.agentProfile).toBe('lurad');
  const running = await startHost({
    config,
    token: TOKEN,
    log,
    onFatal: (reason) => {
      throw new Error(reason);
    },
  });
  host = running;
  const socket = new WebSocket(running.url, { headers: { authorization: `Bearer ${TOKEN}` } });
  ws = socket;
  socket.on('message', (data: Buffer) => messages.push(parseHostMessage(data.toString('utf8'))));
  await waitUntil('the hello', () => messages[0]?.type === 'hello', 10_000);
}, 900_000);

afterAll(async () => {
  if (lab !== undefined && ws?.readyState === WebSocket.OPEN) {
    await request({ type: 'lab.delete' }, 120_000).catch(() => undefined);
  }
  if (ws?.readyState === WebSocket.OPEN) ws.close();
  await host?.close();
  await model?.close();
  rmSync(home, { recursive: true, force: true });
});

describe('Lurad scope injection', () => {
  it('carries the exercise scope onto the lab summary and into the system prompt', async () => {
    const result = await request({ type: 'lab.start', exercise: 'scope-lab' }, 600_000);
    lab = result?.lab as LabSummary;
    expect(lab.exercise).toBe('scope-lab');
    // The scope reached the Host on the lab summary (protocol → controller → client).
    expect(lab.scope).toEqual([{ host: 'web', ports: [8080, 9000] }]);

    await request({ type: 'chat.send', text: 'Hello, are you ready?' });
    await waitUntil(
      'a model request',
      () => need(model, 'the model').requests.some((r) => r.path === '/anthropic/v1/messages'),
      60_000,
    );
    const first = need(model, 'the model').requests.find(
      (r) => r.path === '/anthropic/v1/messages',
    );
    const system = JSON.stringify((first?.body as { system?: unknown } | undefined)?.system ?? '');
    expect(system).toContain(SCOPE_MARK);
    expect(system).toContain(IN_SCOPE);
    // Lurad's persona comes first, then the scope policy.
    expect(system).toContain('You are Lurad');
    expect(system.indexOf('You are Lurad')).toBeLessThan(system.indexOf(SCOPE_MARK));
  });
});
