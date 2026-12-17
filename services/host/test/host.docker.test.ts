/**
 * The Host end to end: real gateway, Lab Controller, dsh and Docker lab, with a scripted model
 * upstream in place of DeepSeek. Drives the window socket the way the desktop window does.
 * Needs Docker, OpenSSH and a prepared dsh (`pnpm dsh:prepare`). Run with
 * `pnpm --filter @lurad/host test:docker`.
 */
import { execFile } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';

import { createLogger } from '@lurad/log';
import { parseHostMessage } from '@lurad/protocol';
import type { AgentEvent, HostMessage, LabSummary } from '@lurad/protocol';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { WebSocket } from 'ws';

import { loadConfig } from '../src/config.js';
import { startHost } from '../src/start.js';
import type { RunningHost } from '../src/start.js';

import { SCAN_COMMAND, SCAN_MARK, SLEEP_MARK, startFakeModel } from './fake-model.js';
import type { FakeModel } from './fake-model.js';

const run = promisify(execFile);
const TOKEN = randomBytes(32).toString('base64url');
const UPSTREAM_KEY = 'fake-upstream-key-for-e2e';
const log = createLogger('host-e2e', { level: 'warn' });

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

/** Poll until `check` holds; usable in hooks, unlike `expect.poll`. */
async function waitUntil(
  what: string,
  check: () => boolean | Promise<boolean>,
  timeout: number,
  interval = 100,
): Promise<void> {
  const deadline = Date.now() + timeout;
  while (!(await check())) {
    if (Date.now() > deadline) throw new Error(`timed out waiting for ${what}`);
    await new Promise((resolve) => setTimeout(resolve, interval));
  }
}

async function request(body: Record<string, unknown>, timeout = 15_000) {
  const requestId = `e${String(nextRequest++)}`;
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

/** Wait for an agent event after position `from` matching `test`. */
async function waitForEvent(from: number, test: (event: AgentEvent) => boolean, timeout = 120_000) {
  await waitUntil('an agent event', () => agentEvents().slice(from).some(test), timeout);
  return agentEvents().slice(from).find(test);
}

async function sleepRunning(box: string): Promise<boolean> {
  try {
    // Match the whole command line: the box's PID 1 is `sleep infinity`.
    await run('docker', ['exec', box, 'pgrep', '-fx', 'sleep 120']);
    return true;
  } catch {
    return false;
  }
}

beforeAll(async () => {
  const upstream = await startFakeModel();
  model = upstream;
  home = mkdtempSync(join(tmpdir(), 'lurad-host-e2e-'));
  const config = loadConfig({
    ...process.env,
    DEEPSEEK_API_KEY: UPSTREAM_KEY,
    LURAD_ENV_FILE: join(home, 'none.env'),
    LURAD_HOME: home,
    LURAD_GATEWAY_UPSTREAM_URL: upstream.baseUrl,
  });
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

describe('Lurad Host end to end', () => {
  it('starts the lab and an agent bound to it', async () => {
    const result = await request({ type: 'lab.start', exercise: 'hello-lab' }, 600_000);
    lab = result?.lab as LabSummary;
    expect(lab.exercise).toBe('hello-lab');
    const state = messages.filter((m) => m.type === 'state').at(-1);
    expect(state?.type === 'state' && state.state).toMatchObject({
      lab: { phase: 'ready' },
      agent: { phase: 'idle', model: 'deepseek-flash' },
    });
  });

  it('opens a terminal in the attack box', async () => {
    const opened = await request({ type: 'terminal.open', cols: 100, rows: 30 }, 60_000);
    const terminalId = String(opened?.terminalId);
    need(ws, 'the window socket').send(
      JSON.stringify({
        type: 'terminal.input',
        terminalId,
        data: 'echo TERM-$((40+2)) $(whoami)@$(hostname)\r',
      }),
    );
    const output = () =>
      messages
        .flatMap((m) => (m.type === 'terminal.data' && m.terminalId === terminalId ? [m.data] : []))
        .join('');
    await expect.poll(output, { timeout: 30_000 }).toMatch(/TERM-42 student@box/);
    need(ws, 'the window socket').send(JSON.stringify({ type: 'terminal.close', terminalId }));
  });

  it('runs a scan in the lab and streams it to the window', async () => {
    const from = agentEvents().length;
    await request({ type: 'chat.send', text: `Please scan the target. ${SCAN_MARK}` });
    const result = await waitForEvent(from, (e) => e.type === 'result');
    if (result?.type === 'result' && result.outcome !== 'completed') {
      const paths = need(model, 'the model').requests.map((r) => r.path);
      log.warn('the scan turn did not complete', { upstreamPaths: paths });
    }
    // Compare the message too, so a failed turn says why.
    expect(
      result?.type === 'result' ? { outcome: result.outcome, message: result.message } : result,
    ).toEqual({ outcome: 'completed', message: undefined });
    const events = agentEvents().slice(from);

    expect(events.some((e) => e.type === 'reasoning' && !e.final)).toBe(true);
    expect(events.some((e) => e.type === 'tool_call' && !e.final)).toBe(true);
    const call = events.find((e) => e.type === 'tool_call' && e.final);
    expect(call?.type === 'tool_call' && JSON.parse(call.arguments)).toMatchObject({
      command: SCAN_COMMAND,
    });
    const output = events.find((e) => e.type === 'tool_result');
    expect(output).toMatchObject({ isError: false });
    expect(output?.type === 'tool_result' && output.output).toMatch(/8080\/tcp\s+open/);

    const fragments = events.filter((e) => e.type === 'assistant' && !e.final);
    expect(fragments.length).toBeGreaterThan(1);
    const final = events.find((e) => e.type === 'assistant' && e.final);
    expect(final?.type === 'assistant' && final.text).toMatch(
      /The scan is done: 8080\/tcp\s+open\./,
    );
    const streamed = fragments.map((e) => (e.type === 'assistant' ? e.text : '')).join('');
    expect(final?.type === 'assistant' && final.text).toBe(streamed);
  });

  it('stops a running command inside the lab', async () => {
    const box = `lurad-${lab?.id ?? ''}-box`;
    const from = agentEvents().length;
    await request({ type: 'chat.send', text: `Wait a while. ${SLEEP_MARK}` });
    await waitForEvent(from, (e) => e.type === 'tool_call' && e.final);
    await expect.poll(() => sleepRunning(box), { timeout: 30_000, interval: 250 }).toBe(true);
    expect(await request({ type: 'chat.stop' })).toEqual({ stopped: true });
    expect(await waitForEvent(from, (e) => e.type === 'result', 30_000)).toMatchObject({
      outcome: 'stopped',
    });
    await expect.poll(() => sleepRunning(box), { timeout: 15_000, interval: 250 }).toBe(false);
  });

  it('sent every model request through the gateway with the fixed sampling', () => {
    const calls = need(model, 'the model').requests.filter(
      (r) => r.path === '/anthropic/v1/messages',
    );
    expect(calls.length).toBeGreaterThanOrEqual(3);
    for (const call of calls) {
      expect(call.headers['x-api-key']).toBe(UPSTREAM_KEY);
      expect(call.body).toMatchObject({ temperature: 1, top_p: 0.95, stream: true });
    }
  });

  it('deletes the lab', async () => {
    const id = lab?.id ?? '';
    await request({ type: 'lab.delete' }, 120_000);
    lab = undefined;
    const { stdout } = await run('docker', [
      'ps',
      '-a',
      '--filter',
      `name=lurad-${id}`,
      '--format',
      '{{.Names}}',
    ]);
    expect(stdout.trim()).toBe('');
  });
});
