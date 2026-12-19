/**
 * The Lurad profile's instruction loading end to end: start report-lab, whose seeded workspace
 * holds both AGENTS.md and LURAD.md, and check the model request the agent sends. It must carry
 * both files' text, with AGENTS.md before LURAD.md so LURAD.md speaks last and wins (the
 * blueprint's "Instruction files" rules). Uses the scripted fake model, so it spends nothing.
 * Needs Docker, OpenSSH and a prepared dsh; run with `pnpm --filter @lurad/host test:docker`.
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
const UPSTREAM_KEY = 'fake-upstream-key-for-instructions';
const log = createLogger('host-instructions-e2e', { level: 'warn' });

// Distinctive lines from report-lab's seeded files.
const AGENTS_MARK = 'Save scan findings as JSON';
const LURAD_MARK = 'Classification: TRAINING';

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
  const requestId = `i${String(nextRequest++)}`;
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
  home = mkdtempSync(join(tmpdir(), 'lurad-host-instructions-'));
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

describe('Lurad instruction loading', () => {
  it('loads AGENTS.md and LURAD.md from the lab, LURAD.md after AGENTS.md', async () => {
    const result = await request({ type: 'lab.start', exercise: 'report-lab' }, 600_000);
    lab = result?.lab as LabSummary;
    expect(lab.exercise).toBe('report-lab');

    // The Host reads the lab's instruction files at agent start and injects them as a
    // system-prompt section, so the very first model request already carries them.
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
    expect(system).toContain(AGENTS_MARK);
    expect(system).toContain(LURAD_MARK);
    // AGENTS.md goes into the prompt first; LURAD.md after it, so the stronger file speaks last.
    expect(system.indexOf(AGENTS_MARK)).toBeLessThan(system.indexOf(LURAD_MARK));

    // Lurad's own persona replaces dsh's default, and sits before the instruction files.
    expect(system).toContain('You are Lurad');
    expect(system).not.toContain('helpful software engineer assistant');
    expect(system.indexOf('You are Lurad')).toBeLessThan(system.indexOf(AGENTS_MARK));
  });
});
