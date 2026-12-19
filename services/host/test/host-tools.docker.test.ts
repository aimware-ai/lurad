/**
 * Lurad's toolset end to end over the bridge (decision 0011): start scope-lab (host `web` is in
 * scope on 8080/9000; the decoy `printer` is out of scope) under the shipped Lurad profile, and
 * drive the scripted model to call `run_scan`.
 *
 * - `run_scan web` must travel plugin → bridge → Host, run nmap in the lab, and return 8080 open —
 *   proving the hand-built tool definition registers against the real harness and the round-trip
 *   works. (If the definition were malformed, the plugin would fail to activate and the Host would
 *   not start.)
 * - `run_scan printer` must be refused by the Host (the authoritative scope gate) and leave the
 *   decoy's connection log empty, proving no out-of-scope scan runs.
 *
 * Uses the scripted fake model, so it spends nothing. Needs Docker, OpenSSH and a prepared dsh; run
 * with `pnpm --filter @lurad/host test:docker`.
 */
import { randomBytes } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawn } from 'node:child_process';

import { createLogger } from '@lurad/log';
import { parseHostMessage } from '@lurad/protocol';
import type { HostMessage, LabSummary } from '@lurad/protocol';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { WebSocket } from 'ws';

import { loadConfig } from '../src/config.js';
import { startHost } from '../src/start.js';
import type { RunningHost } from '../src/start.js';

import { RUN_SCAN_DENY_MARK, RUN_SCAN_MARK, startFakeModel } from './fake-model.js';
import type { FakeModel } from './fake-model.js';

const TOKEN = randomBytes(32).toString('base64url');
const UPSTREAM_KEY = 'fake-upstream-key-for-tools';
const log = createLogger('host-tools-e2e', { level: 'warn' });

let model: FakeModel | undefined;
let host: RunningHost | undefined;
let home: string;
let ws: WebSocket | undefined;
let lab: LabSummary | undefined;
let dockerCmd = 'docker';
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

/** The JSON of every model request's messages sent since `fromIndex` (what the model has seen). */
function messagesSince(fromIndex: number): string {
  return need(model, 'the model')
    .requests.slice(fromIndex)
    .filter((r) => r.path === '/anthropic/v1/messages')
    .map((r) => JSON.stringify(r.body.messages ?? null))
    .join('\n');
}

/** Run `docker exec` in a lab container; resolve the exit code. */
function dockerExec(container: string, argv: string[]): Promise<number> {
  return new Promise((resolve, reject) => {
    const child = spawn(dockerCmd, ['exec', container, ...argv], { stdio: 'ignore' });
    child.on('error', reject);
    child.on('close', (code) => {
      resolve(code ?? -1);
    });
  });
}

beforeAll(async () => {
  const upstream = await startFakeModel();
  model = upstream;
  home = mkdtempSync(join(tmpdir(), 'lurad-host-tools-'));
  const config = loadConfig({
    ...process.env,
    DEEPSEEK_API_KEY: UPSTREAM_KEY,
    LURAD_ENV_FILE: join(home, 'none.env'),
    LURAD_HOME: home,
    LURAD_GATEWAY_UPSTREAM_URL: upstream.baseUrl,
    // No LURAD_AGENT_PROFILE: the default is the shipped Lurad profile.
    // Learn mode on, so ask_student is registered and verified against the real harness too
    // (decision 0013); the scripted model drives run_scan regardless of the teaching prompt.
    LURAD_LEARN_MODE: '1',
  });
  expect(config.agentProfile).toBe('lurad');
  expect(config.learnMode).toBe(true);
  dockerCmd = config.docker;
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
  const result = await request({ type: 'lab.start', exercise: 'scope-lab' }, 600_000);
  lab = result?.lab as LabSummary;
  expect(lab.exercise).toBe('scope-lab');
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

describe('Lurad toolset over the bridge', () => {
  it('offers run_scan, submit_flag, read_spill and ask_student to the model', async () => {
    await request({ type: 'chat.send', text: 'Hello, are you ready?' });
    await waitUntil(
      'a model request',
      () => need(model, 'the model').requests.some((r) => r.path === '/anthropic/v1/messages'),
      60_000,
    );
    const first = need(model, 'the model').requests.find(
      (r) => r.path === '/anthropic/v1/messages',
    );
    const tools = JSON.stringify((first?.body as { tools?: unknown } | undefined)?.tools ?? []);
    // All register against the real harness in the lurad profile; a malformed definition would
    // stop the plugin activating and the Host would not have started. ask_student is present
    // because this run is in Learn mode (decision 0013).
    expect(tools).toContain('run_scan');
    expect(tools).toContain('submit_flag');
    expect(tools).toContain('read_spill');
    expect(tools).toContain('ask_student');
  });

  it('runs an in-scope run_scan in the lab and returns the open port', async () => {
    const from = need(model, 'the model').requests.length;
    await request({ type: 'chat.send', text: `${RUN_SCAN_MARK} please scan web` });
    // run_scan forwards to the Host, nmap runs on web, and the result (8080 open) reaches the model.
    await waitUntil(
      'the run_scan result to reach the model',
      () => messagesSince(from).includes('open ports: 8080'),
      120_000,
    );
    expect(messagesSince(from)).toContain('open ports: 8080');
  });

  it('refuses an out-of-scope run_scan and leaves the decoy untouched', async () => {
    const from = need(model, 'the model').requests.length;
    await request({ type: 'chat.send', text: `${RUN_SCAN_DENY_MARK} scan the printer` });
    await waitUntil(
      'the run_scan refusal to reach the model',
      () => messagesSince(from).includes('not an authorised target'),
      120_000,
    );
    expect(messagesSince(from)).toContain('not an authorised target');
    // The Host never scanned the decoy, so its connection log stays empty.
    const container = `lurad-${need(lab, 'the lab').id}-t-printer`;
    await expect(dockerExec(container, ['test', '!', '-s', '/tmp/connections.log'])).resolves.toBe(
      0,
    );
  });
});
