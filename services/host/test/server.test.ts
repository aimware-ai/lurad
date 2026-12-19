import { request } from 'node:http';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { createLogger } from '@lurad/log';
import { parseHostMessage } from '@lurad/protocol';
import type { HostMessage } from '@lurad/protocol';
import { afterEach, describe, expect, it } from 'vitest';
import { WebSocket } from 'ws';

import { HostRuntime } from '../src/runtime.js';
import { startHostServer } from '../src/server.js';
import type { HostServer } from '../src/server.js';

import { FakeAgents, FakeLabs, FakeTerminals } from './fakes.js';

const TOKEN = 'k'.repeat(48);
const log = createLogger('test', { level: 'error', write: () => undefined });
const cleanup: (() => Promise<void>)[] = [];

afterEach(async () => {
  for (const step of cleanup.splice(0).reverse()) await step();
});

async function setup(learnMode = false) {
  const labs = new FakeLabs();
  const agents = new FakeAgents();
  const terminals = new FakeTerminals();
  const runtime = new HostRuntime({
    config: {
      stateDir: mkdtempSync(join(tmpdir(), 'lurad-server-')),
      dshDir: '/dsh',
      agentProfile: 'lurad',
      model: 'deepseek-flash',
      effort: 'high',
      contextWindow: 524_288,
      contextWindowCeiling: 786_432,
      learnMode,
      ssh: 'ssh',
      sshKeygen: 'ssh-keygen',
    },
    labs: labs.asClient(),
    gateway: { baseUrl: 'http://127.0.0.1:1/anthropic', token: 'g'.repeat(40) },
    plugins: {
      lab: '/lab.js',
      bridge: '/bridge.js',
      instructions: '/instructions.js',
      prompt: '/prompt.js',
      scope: '/scope.js',
      tools: '/tools.js',
    },
    log,
    startAgent: agents.start,
    openTerminal: terminals.open,
    readInstructions: () => Promise.resolve(undefined),
  });
  const server = await startHostServer({ token: TOKEN, runtime, log });
  cleanup.push(
    () => server.close(),
    () => runtime.close(),
  );
  return { labs, agents, terminals, runtime, server };
}

/** A connected client that records every message and can wait for one. */
class Client {
  readonly messages: HostMessage[] = [];
  #next = 1;
  private constructor(readonly ws: WebSocket) {
    ws.on('message', (data: Buffer) => this.messages.push(parseHostMessage(data.toString('utf8'))));
  }
  static async connect(server: HostServer): Promise<Client> {
    const ws = new WebSocket(server.url, { headers: { authorization: `Bearer ${TOKEN}` } });
    const client = new Client(ws);
    cleanup.push(async () => {
      ws.close();
      await new Promise((resolve) => setTimeout(resolve, 10));
    });
    await expect.poll(() => client.messages.length).toBeGreaterThan(0);
    return client;
  }
  async request(body: Record<string, unknown>) {
    const requestId = `r${String(this.#next++)}`;
    this.ws.send(JSON.stringify({ ...body, requestId }));
    return this.reply(requestId);
  }
  async reply(requestId: string) {
    await expect
      .poll(() => this.messages.some((m) => m.type === 'reply' && m.requestId === requestId))
      .toBe(true);
    const found = this.messages.find((m) => m.type === 'reply' && m.requestId === requestId);
    if (found?.type !== 'reply') throw new Error('unreachable');
    return found;
  }
}

/** Attempt an upgrade with raw headers; resolves to the HTTP status (101 when admitted). */
function upgradeStatus(
  server: HostServer,
  headers: Record<string, string>,
  path = '/v1',
): Promise<number> {
  return new Promise((resolve, rejectStatus) => {
    const req = request({
      host: '127.0.0.1',
      port: server.port,
      path,
      headers: {
        connection: 'Upgrade',
        upgrade: 'websocket',
        'sec-websocket-version': '13',
        'sec-websocket-key': Buffer.alloc(16, 1).toString('base64'),
        ...headers,
      },
    });
    req.on('upgrade', (response, socket) => {
      socket.destroy();
      resolve(response.statusCode ?? 0);
    });
    req.on('response', (response) => {
      response.resume();
      resolve(response.statusCode ?? 0);
    });
    req.on('error', rejectStatus);
    req.end();
  });
}

describe('window socket admission', () => {
  it('refuses short tokens at start-up', async () => {
    const { runtime } = await setup();
    await expect(startHostServer({ token: 'short', runtime, log })).rejects.toThrow(/at least 32/);
  });

  it('admits only the bearer of the launch token, without an Origin, on the loopback name', async () => {
    const { server } = await setup();
    const auth = { authorization: `Bearer ${TOKEN}` };
    expect(await upgradeStatus(server, auth)).toBe(101);
    expect(await upgradeStatus(server, { ...auth, host: `localhost:${String(server.port)}` })).toBe(
      101,
    );
    expect(await upgradeStatus(server, {})).toBe(401);
    expect(await upgradeStatus(server, { authorization: `Bearer ${TOKEN}x` })).toBe(401);
    expect(await upgradeStatus(server, { authorization: TOKEN })).toBe(401);
    expect(await upgradeStatus(server, { ...auth, origin: 'http://localhost:5173' })).toBe(403);
    expect(await upgradeStatus(server, { ...auth, origin: 'null' })).toBe(403);
    expect(
      await upgradeStatus(server, { ...auth, host: `attacker.example:${String(server.port)}` }),
    ).toBe(421);
    expect(await upgradeStatus(server, auth, '/v2')).toBe(404);
  });

  it('serves nothing over plain HTTP', async () => {
    const { server } = await setup();
    const response = await fetch(`http://127.0.0.1:${String(server.port)}/v1`);
    expect(response.status).toBe(404);
  });

  it('caps the number of windows', async () => {
    const { server } = await setup();
    for (let i = 0; i < 4; i++) await Client.connect(server);
    expect(await upgradeStatus(server, { authorization: `Bearer ${TOKEN}` })).toBe(503);
  });
});

describe('window socket requests', () => {
  it('greets with the current state and answers requests', async () => {
    const { server } = await setup();
    const client = await Client.connect(server);
    expect(client.messages[0]).toEqual({
      type: 'hello',
      version: 1,
      state: {
        lab: { phase: 'none' },
        agent: {
          phase: 'offline',
          model: 'deepseek-flash',
          effort: 'high',
          contextWindow: 524_288,
          contextWindowCeiling: 786_432,
          learnMode: false,
        },
      },
    });
    expect(await client.request({ type: 'exercises.list' })).toMatchObject({
      ok: true,
      result: { exercises: [{ id: 'hello-lab' }] },
    });
    const started = await client.request({ type: 'lab.start', exercise: 'hello-lab' });
    expect(started).toMatchObject({ ok: true, result: { lab: { exercise: 'hello-lab' } } });
    expect(client.messages.some((m) => m.type === 'state' && m.state.lab.phase === 'ready')).toBe(
      true,
    );
    expect(await client.request({ type: 'chat.send', text: 'scan' })).toEqual({
      type: 'reply',
      requestId: 'r3',
      ok: true,
    });
    expect(await client.request({ type: 'chat.stop' })).toMatchObject({
      ok: true,
      result: { stopped: true },
    });
    expect(await client.request({ type: 'lab.delete' })).toMatchObject({ ok: true });
  });

  it('updates the working window and reports it in state', async () => {
    const { server } = await setup();
    const client = await Client.connect(server);
    expect(await client.request({ type: 'settings.update', contextWindow: 262_144 })).toMatchObject(
      {
        ok: true,
        result: { contextWindow: 262_144 },
      },
    );
    expect(
      client.messages.some((m) => m.type === 'state' && m.state.agent.contextWindow === 262_144),
    ).toBe(true);
  });

  it('routes a student answer, and rejects a malformed ask id', async () => {
    const { server } = await setup();
    const client = await Client.connect(server);
    // No ask is pending, so the runtime reports the answer matched nothing.
    expect(
      await client.request({ type: 'ask.answer', id: 'ask-1', answer: 'the port is 8080' }),
    ).toMatchObject({ ok: true, result: { accepted: false } });
    const bad = await client.request({ type: 'ask.answer', id: '', answer: 'x' });
    expect(bad).toMatchObject({ ok: false, error: { code: 'bad_request' } });
  });

  it('delivers an ask to the window and accepts the answer in learn mode', async () => {
    const { server, agents } = await setup(true);
    const client = await Client.connect(server);
    await client.request({ type: 'lab.start', exercise: 'hello-lab' });
    const pending = agents.last.options.onToolRequest?.({
      tool: 'ask_student',
      input: { question: 'Which port is open?' },
    });
    await expect.poll(() => client.messages.some((m) => m.type === 'ask')).toBe(true);
    const askMsg = client.messages.find((m) => m.type === 'ask');
    const id = askMsg?.type === 'ask' ? askMsg.ask.id : '';
    expect(await client.request({ type: 'ask.answer', id, answer: '8080' })).toMatchObject({
      ok: true,
      result: { accepted: true },
    });
    expect(await pending).toEqual({ ok: true, value: { answer: '8080' } });
  });

  it('reports failures with a code, and bad input without echoing it', async () => {
    const { server } = await setup();
    const client = await Client.connect(server);
    expect(await client.request({ type: 'chat.send', text: 'hi' })).toMatchObject({
      ok: false,
      error: { code: 'no_lab' },
    });
    const bad = await client.request({ type: 'lab.start', exercise: 'x', secret: 'leak-me' });
    expect(bad).toMatchObject({ ok: false, error: { code: 'bad_request' } });
    expect(JSON.stringify(bad)).not.toContain('leak-me');
    client.ws.send('not json');
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(client.ws.readyState).toBe(WebSocket.OPEN);
  });

  it('closes the connection on binary frames', async () => {
    const { server } = await setup();
    const client = await Client.connect(server);
    const closed = new Promise<number>((resolve) => client.ws.once('close', resolve));
    client.ws.send(Buffer.from([1, 2, 3]));
    expect(await closed).toBe(1003);
  });

  it('broadcasts state to every window', async () => {
    const { server } = await setup();
    const a = await Client.connect(server);
    const b = await Client.connect(server);
    await a.request({ type: 'lab.start', exercise: 'hello-lab' });
    await expect
      .poll(() => b.messages.some((m) => m.type === 'state' && m.state.lab.phase === 'ready'))
      .toBe(true);
  });
});

describe('window socket terminals', () => {
  it('sends the open reply before any output, then routes input to the owner only', async () => {
    const { server, terminals } = await setup();
    terminals.greeting = 'student@box:~$ ';
    const a = await Client.connect(server);
    const b = await Client.connect(server);
    await a.request({ type: 'lab.start', exercise: 'hello-lab' });
    const opened = await a.request({ type: 'terminal.open', cols: 80, rows: 24 });
    expect(opened).toMatchObject({ ok: true, result: { terminalId: 't1' } });
    await expect.poll(() => a.messages.some((m) => m.type === 'terminal.data')).toBe(true);
    const replyAt = a.messages.indexOf(opened);
    const dataAt = a.messages.findIndex((m) => m.type === 'terminal.data');
    expect(dataAt).toBeGreaterThan(replyAt);
    expect(a.messages[dataAt]).toEqual({
      type: 'terminal.data',
      terminalId: 't1',
      data: 'student@box:~$ ',
    });

    const terminal = terminals.opened[0];
    a.ws.send(JSON.stringify({ type: 'terminal.input', terminalId: 't1', data: 'id\r' }));
    a.ws.send(JSON.stringify({ type: 'terminal.resize', terminalId: 't1', cols: 120, rows: 40 }));
    b.ws.send(JSON.stringify({ type: 'terminal.input', terminalId: 't1', data: 'rm -rf ~\r' }));
    await expect.poll(() => terminal?.sizes.length).toBe(2);
    expect(terminal?.input).toEqual(['id\r']);
    expect(terminal?.sizes[1]).toEqual({ cols: 120, rows: 40 });
    expect(b.messages.some((m) => m.type === 'terminal.data')).toBe(false);

    terminal?.callbacks.exit(0);
    await expect.poll(() => a.messages.some((m) => m.type === 'terminal.exit')).toBe(true);
  });

  it('closes a window’s terminals when it disconnects', async () => {
    const { server, terminals } = await setup();
    const a = await Client.connect(server);
    await a.request({ type: 'lab.start', exercise: 'hello-lab' });
    await a.request({ type: 'terminal.open', cols: 80, rows: 24 });
    a.ws.close();
    await expect.poll(() => terminals.opened[0]?.closed).toBe(true);
  });
});
