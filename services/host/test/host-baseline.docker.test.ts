/**
 * The dsh-baseline agent profile end to end: the same real stack as host.docker.test.ts, but with
 * `LURAD_AGENT_PROFILE=dsh-baseline`, so this proves plain dsh — with dsh's own
 * `agent-instructions` loader — comes up under Lurad's lab-safety overlay and runs a tool bound to
 * the lab. Uses the scripted fake model, so it spends nothing. Needs Docker, OpenSSH and a prepared
 * dsh (`pnpm dsh:prepare`); run with `pnpm --filter @lurad/host test:docker`.
 */
import { randomBytes } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { createLogger } from '@lurad/log';
import { parseHostMessage } from '@lurad/protocol';
import type { AgentEvent, HostMessage, LabSummary } from '@lurad/protocol';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { WebSocket } from 'ws';

import { loadConfig } from '../src/config.js';
import { startHost } from '../src/start.js';
import type { RunningHost } from '../src/start.js';

import { SCAN_COMMAND, SCAN_MARK, startFakeModel } from './fake-model.js';
import type { FakeModel } from './fake-model.js';

const TOKEN = randomBytes(32).toString('base64url');
const UPSTREAM_KEY = 'fake-upstream-key-for-baseline';
const log = createLogger('host-baseline-e2e', { level: 'warn' });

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

const agentEvents = () => messages.flatMap((m) => (m.type === 'agent' ? [m.event] : []));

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
  const requestId = `b${String(nextRequest++)}`;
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

async function waitForEvent(from: number, test: (event: AgentEvent) => boolean, timeout = 120_000) {
  await waitUntil('an agent event', () => agentEvents().slice(from).some(test), timeout);
  return agentEvents().slice(from).find(test);
}

beforeAll(async () => {
  const upstream = await startFakeModel();
  model = upstream;
  home = mkdtempSync(join(tmpdir(), 'lurad-host-baseline-'));
  const config = loadConfig({
    ...process.env,
    DEEPSEEK_API_KEY: UPSTREAM_KEY,
    LURAD_ENV_FILE: join(home, 'none.env'),
    LURAD_HOME: home,
    LURAD_GATEWAY_UPSTREAM_URL: upstream.baseUrl,
    LURAD_AGENT_PROFILE: 'dsh-baseline',
  });
  expect(config.agentProfile).toBe('dsh-baseline');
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
});

afterAll(async () => {
  if (lab !== undefined && ws?.readyState === WebSocket.OPEN) {
    await request({ type: 'lab.delete' }, 120_000).catch(() => undefined);
  }
  if (ws?.readyState === WebSocket.OPEN) ws.close();
  await host?.close();
  await model?.close();
  rmSync(home, { recursive: true, force: true });
});

describe('Lurad Host with the dsh-baseline profile', () => {
  it('starts a lab and a lab-bound plain-dsh agent', async () => {
    const result = await request({ type: 'lab.start', exercise: 'hello-lab' }, 600_000);
    lab = result?.lab as LabSummary;
    expect(lab.exercise).toBe('hello-lab');
    const state = messages.filter((m) => m.type === 'state').at(-1);
    // The agent reaching idle proves the baseline overlay — including dsh's agent-instructions —
    // loaded in the real harness.
    expect(state?.type === 'state' && state.state).toMatchObject({
      lab: { phase: 'ready' },
      agent: { phase: 'idle', model: 'deepseek-flash' },
    });
  });

  it('runs a tool bound to the lab and completes', async () => {
    const from = agentEvents().length;
    await request({ type: 'chat.send', text: `Please scan the target. ${SCAN_MARK}` });
    const result = await waitForEvent(from, (e) => e.type === 'result');
    expect(result?.type === 'result' && result.outcome).toBe('completed');
    const events = agentEvents().slice(from);
    const call = events.find((e) => e.type === 'tool_call' && e.final);
    expect(call?.type === 'tool_call' && JSON.parse(call.arguments)).toMatchObject({
      command: SCAN_COMMAND,
    });
    const output = events.find((e) => e.type === 'tool_result');
    expect(output).toMatchObject({ isError: false });
    expect(output?.type === 'tool_result' && output.output).toMatch(/8080\/tcp\s+open/);
  });

  it('sent its model requests through the gateway with the fixed sampling', () => {
    const calls = need(model, 'the model').requests.filter(
      (r) => r.path === '/anthropic/v1/messages',
    );
    expect(calls.length).toBeGreaterThanOrEqual(2);
    for (const call of calls) {
      expect(call.headers['x-api-key']).toBe(UPSTREAM_KEY);
      expect(call.body).toMatchObject({ temperature: 1, top_p: 0.95, stream: true });
    }
  });
});
