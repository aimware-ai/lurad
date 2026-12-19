import { existsSync, mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { createLogger } from '@lurad/log';
import type { HostMessage } from '@lurad/protocol';
import { describe, expect, it } from 'vitest';

import { HostOperationError, HostRuntime } from '../src/runtime.js';

import { FakeAgents, FakeLabs, FakeTerminals, labSummary } from './fakes.js';

const log = createLogger('test', { level: 'error', write: () => undefined });

function setup(contextWindowCeiling: 262_144 | 524_288 | 786_432 = 786_432, learnMode = false) {
  const stateDir = mkdtempSync(join(tmpdir(), 'lurad-runtime-'));
  const labs = new FakeLabs();
  const agents = new FakeAgents();
  const terminals = new FakeTerminals();
  const runtime = new HostRuntime({
    config: {
      stateDir,
      dshDir: '/dsh',
      agentProfile: 'lurad',
      model: 'deepseek-flash',
      effort: 'high',
      contextWindow: Math.min(524_288, contextWindowCeiling) as 262_144 | 524_288,
      contextWindowCeiling,
      learnMode,
      ssh: 'ssh',
      sshKeygen: 'ssh-keygen',
    },
    labs: labs.asClient(),
    gateway: { baseUrl: 'http://127.0.0.1:1/anthropic', token: 'g'.repeat(40) },
    plugins: {
      lab: '/plugins/lab.js',
      bridge: '/plugins/bridge.js',
      instructions: '/plugins/instructions.js',
      prompt: '/plugins/prompt.js',
      scope: '/plugins/scope.js',
      tools: '/plugins/tools.js',
    },
    log,
    startAgent: agents.start,
    openTerminal: terminals.open,
    readInstructions: () => Promise.resolve(undefined),
  });
  const messages: HostMessage[] = [];
  runtime.subscribe((message) => messages.push(message));
  return { stateDir, labs, agents, terminals, runtime, messages };
}

const code = async (promise: Promise<unknown>) => {
  try {
    await promise;
  } catch (error) {
    return error instanceof HostOperationError ? error.code : 'other';
  }
  return 'resolved';
};

describe('HostRuntime labs', () => {
  it('creates a lab, writes its SSH files and overlay, and starts a bound agent', async () => {
    const { runtime, labs, agents, messages, stateDir } = setup();
    expect(runtime.state).toEqual({
      lab: { phase: 'none' },
      agent: {
        phase: 'offline',
        model: 'deepseek-flash',
        effort: 'high',
        contextWindow: 524_288,
        contextWindowCeiling: 786_432,
        learnMode: false,
      },
    });
    const lab = await runtime.startLab('hello-lab');
    expect(labs.calls).toEqual(['labs', 'create:hello-lab', `access:${lab.id}`]);
    const phases = messages.flatMap((m) =>
      m.type === 'state' ? [`${m.state.lab.phase}/${m.state.agent.phase}`] : [],
    );
    expect(phases).toEqual(['starting/starting', 'ready/idle']);

    const dir = join(stateDir, 'labs', lab.id);
    expect(readFileSync(join(dir, 'config'), 'utf8')).toContain(
      `ProxyCommand docker exec -i lurad-${lab.id}-box lurad-sshd`,
    );
    const overlay = readFileSync(join(dir, 'overlay.json'), 'utf8');
    expect(overlay).toContain('"lurad-lab"');
    expect(overlay).toContain('"/plugins/bridge.js"');
    // Lurad's toolset is always inserted for the lurad profile.
    expect(overlay).toContain('"/plugins/tools.js"');
    // The compression slider: the pruner is inserted and compaction-basic is patched (default 512K).
    expect(overlay).toContain('"compaction-tool-result-pruner"');
    expect(overlay).toContain('"compaction-basic"');
    expect(overlay).toContain('"retainTokens": 83886');
    // hello-lab's fake summary carries no scope, so no scope section is injected.
    expect(overlay).not.toContain('"lurad-scope"');

    const options = agents.last.options;
    expect(options).toMatchObject({
      overlayFile: join(dir, 'overlay.json'),
      localCwd: join(dir, 'local'),
      dshHome: join(stateDir, 'dsh-home'),
      gatewayToken: 'g'.repeat(40),
      expectGuard: { host: 'lab', cwd: '/home/student/work' },
    });
    // The Host wires a lab-tool handler so run_scan/submit_flag can be answered over the bridge.
    expect(typeof options.onToolRequest).toBe('function');
    expect(existsSync(options.localCwd)).toBe(true);
  });

  it('injects the exercise scope into the overlay for Lurad', async () => {
    const { runtime, labs, stateDir } = setup();
    labs.labsList.push(
      labSummary('lab-scoped0001', 'scope-lab', 'running', [{ host: 'web', ports: [8080, 9000] }]),
    );
    const lab = await runtime.startLab('scope-lab');
    const overlay = readFileSync(join(stateDir, 'labs', lab.id, 'overlay.json'), 'utf8');
    expect(overlay).toContain('"lurad-scope"');
    expect(overlay).toContain('web: ports 8080, 9000');
  });

  it('applies a changed working window to the next agent start', async () => {
    const { runtime, messages, stateDir } = setup();
    expect(runtime.updateContextWindow(262_144)).toBe(262_144);
    const windows = messages.flatMap((m) =>
      m.type === 'state' ? [m.state.agent.contextWindow] : [],
    );
    expect(windows.at(-1)).toBe(262_144);
    const lab = await runtime.startLab('hello-lab');
    const overlay = readFileSync(join(stateDir, 'labs', lab.id, 'overlay.json'), 'utf8');
    expect(overlay).toContain('"retainTokens": 41943');
  });

  it('clamps a working window above the course ceiling', () => {
    const { runtime } = setup(524_288);
    expect(runtime.updateContextWindow(786_432)).toBe(524_288);
    expect(runtime.state.agent.contextWindow).toBe(524_288);
  });

  it('reuses a running lab of the same exercise', async () => {
    const { runtime, labs } = setup();
    labs.labsList.push(labSummary('lab-old0000001', 'other'), labSummary('lab-existing01'));
    const lab = await runtime.startLab('hello-lab');
    expect(lab.id).toBe('lab-existing01');
    expect(labs.calls).not.toContain('create:hello-lab');
  });

  it('does not reuse a stopped lab', async () => {
    const { runtime, labs } = setup();
    labs.labsList.push(labSummary('lab-stopped001', 'hello-lab', 'stopped'));
    expect((await runtime.startLab('hello-lab')).id).not.toBe('lab-stopped001');
  });

  it('is idempotent while the agent runs, and refuses a second exercise', async () => {
    const { runtime, agents } = setup();
    const first = await runtime.startLab('hello-lab');
    expect(await runtime.startLab('hello-lab')).toEqual(first);
    expect(agents.started).toHaveLength(1);
    expect(await code(runtime.startLab('other-lab'))).toBe('busy');
  });

  it('refuses a lab change while one is in progress', async () => {
    const { runtime } = setup();
    const starting = runtime.startLab('hello-lab');
    expect(await code(runtime.startLab('hello-lab'))).toBe('busy');
    expect(await code(runtime.deleteLab())).toBe('busy');
    await starting;
  });

  it('reports a lab failure', async () => {
    const { runtime, labs } = setup();
    const { LabApiError } = await import('../src/lab-client.js');
    labs.failCreate = new LabApiError('docker is not running', 502, 'backend_failed');
    expect(await code(runtime.startLab('hello-lab'))).toBe('lab_failed');
    expect(runtime.state.lab).toEqual({ phase: 'failed', error: 'docker is not running' });
    expect(runtime.state.agent).toMatchObject({ phase: 'failed', error: 'docker is not running' });
  });

  it('reports an agent failure and recovers on the next start', async () => {
    const { runtime, agents, labs } = setup();
    agents.fail = new Error('dsh could not load every plugin');
    expect(await code(runtime.startLab('hello-lab'))).toBe('agent_failed');
    expect(runtime.state.lab.phase).toBe('failed');
    expect(runtime.state.lab.summary).toBeDefined();
    agents.fail = undefined;
    await runtime.startLab('hello-lab');
    expect(runtime.state.lab.phase).toBe('ready');
    expect(runtime.state.agent).toEqual({
      phase: 'idle',
      model: 'deepseek-flash',
      effort: 'high',
      contextWindow: 524_288,
      contextWindowCeiling: 786_432,
      learnMode: false,
    });
    expect(labs.calls.filter((call) => call.startsWith('create'))).toHaveLength(1);
  });

  it('deletes the lab, its agent and its files', async () => {
    const { runtime, labs, agents, terminals, stateDir } = setup();
    const lab = await runtime.startLab('hello-lab');
    await runtime.openTerminal(
      'c1',
      { cols: 80, rows: 24 },
      { data: () => undefined, exit: () => undefined },
    );
    await runtime.deleteLab();
    expect(agents.last.stopped).toBe(true);
    expect(terminals.opened[0]?.closed).toBe(true);
    expect(labs.calls).toContain(`delete:${lab.id}`);
    expect(existsSync(join(stateDir, 'labs', lab.id))).toBe(false);
    expect(runtime.state).toMatchObject({ lab: { phase: 'none' }, agent: { phase: 'offline' } });
    expect(await code(runtime.deleteLab())).toBe('no_lab');
  });

  it('treats a lab that is already gone as deleted', async () => {
    const { runtime, labs } = setup();
    await runtime.startLab('hello-lab');
    labs.labsList.length = 0;
    await runtime.deleteLab();
    expect(runtime.state.lab.phase).toBe('none');
  });
});

describe('HostRuntime agent', () => {
  it('needs a lab first', async () => {
    const { runtime } = setup();
    expect(await code(runtime.send('hi'))).toBe('no_lab');
    expect(await code(runtime.stop())).toBe('no_lab');
    expect(
      await code(
        runtime.openTerminal(
          'c',
          { cols: 80, rows: 24 },
          { data: () => undefined, exit: () => undefined },
        ),
      ),
    ).toBe('no_lab');
  });

  it('sends messages and stops turns in its own session', async () => {
    const { runtime, agents } = setup();
    await runtime.startLab('hello-lab');
    await runtime.send('scan the target');
    const [[sessionId, text]] = agents.last.prompts as [[string, string]];
    expect(sessionId).toMatch(/^session-[0-9a-f]{32}$/);
    expect(text).toBe('scan the target');
    expect(await runtime.stop()).toBe(true);
    expect(agents.last.cancels).toEqual([sessionId]);
  });

  it('reports learn mode in the agent state and overlay when the course sets it', async () => {
    const { runtime, stateDir } = setup(786_432, true);
    expect(runtime.state.agent.learnMode).toBe(true);
    const lab = await runtime.startLab('hello-lab');
    const overlay = readFileSync(join(stateDir, 'labs', lab.id, 'overlay.json'), 'utf8');
    // The toolset is told learn mode, ask_student is allowed, and the teaching section is present.
    expect(overlay).toContain('"ask_student"');
    expect(overlay).toContain('"learnMode": true');
    expect(overlay).toContain('lurad:learn');
  });

  it('asks the student and resolves the tool with their answer in learn mode', async () => {
    const { runtime, agents, messages } = setup(786_432, true);
    await runtime.startLab('hello-lab');
    const pending = agents.last.options.onToolRequest?.({
      tool: 'ask_student',
      input: { question: 'Which port is open?' },
    });
    const askMessage = messages.find((m) => m.type === 'ask');
    expect(askMessage).toMatchObject({ type: 'ask', ask: { question: 'Which port is open?' } });
    const id = askMessage?.type === 'ask' ? askMessage.ask.id : '';
    expect(runtime.answerAsk(id, '8080')).toBe(true);
    expect(await pending).toEqual({ ok: true, value: { answer: '8080' } });
    // Answering a settled ask is a no-op.
    expect(runtime.answerAsk(id, 'again')).toBe(false);
  });

  it('refuses ask_student when learn mode is off', async () => {
    const { runtime, agents } = setup();
    await runtime.startLab('hello-lab');
    const result = await agents.last.options.onToolRequest?.({
      tool: 'ask_student',
      input: { question: 'q' },
    });
    expect(result).toEqual({ ok: false, reason: 'ask_student is only available in Learn mode' });
  });

  it('cancels a pending ask when the turn is stopped', async () => {
    const { runtime, agents, messages } = setup(786_432, true);
    await runtime.startLab('hello-lab');
    const pending = agents.last.options.onToolRequest?.({
      tool: 'ask_student',
      input: { question: 'q' },
    });
    expect(messages.some((m) => m.type === 'ask')).toBe(true);
    expect(await runtime.stop()).toBe(true);
    expect(messages.some((m) => m.type === 'ask.cancel')).toBe(true);
    expect(await pending).toMatchObject({ ok: false });
  });

  it('forwards only its own session events, live fragments included', async () => {
    const { runtime, agents, messages } = setup();
    await runtime.startLab('hello-lab');
    await runtime.send('hi');
    const sessionId = agents.last.prompts[0]?.[0] ?? '';
    const { events } = agents.last;
    events.sessionEvent?.('session-other', { type: 'turn/start', seq: 1, data: { turn: 1 } });
    events.sessionEvent?.(sessionId, { type: 'turn/start', seq: 1, data: { turn: 1 } });
    events.status?.(sessionId, 'running');
    events.stream?.({
      type: 'stream',
      sessionId,
      attemptId: 'a',
      frame: { type: 'start', turn: 1, step: 1 },
    });
    events.stream?.({
      type: 'stream',
      sessionId,
      attemptId: 'a',
      frame: { type: 'chunk', chunk: { type: 'text-delta', index: 0, text: 'Hi' } },
    });
    events.stream?.({
      type: 'stream',
      sessionId: 'session-other',
      attemptId: 'b',
      frame: { type: 'start', turn: 1, step: 1 },
    });
    events.sessionEvent?.(sessionId, {
      type: 'assistant/message',
      seq: 2,
      data: { turn: 1, step: 1, message: { content: [{ type: 'text', text: 'Hi!' }] } },
    });
    events.stream?.({
      type: 'stream',
      sessionId,
      attemptId: 'a',
      frame: { type: 'chunk', chunk: { type: 'text-delta', index: 0, text: ' late' } },
    });
    events.sessionEvent?.(sessionId, {
      type: 'turn/end',
      seq: 3,
      data: { turn: 1, reason: { kind: 'completed' } },
    });
    events.status?.(sessionId, 'idle');

    const agentEvents = messages.flatMap((m) => (m.type === 'agent' ? [m.event] : []));
    expect(agentEvents).toEqual([
      { type: 'turn_start', turn: 1 },
      { type: 'assistant', turn: 1, step: 1, index: 0, text: 'Hi', final: false },
      { type: 'assistant', turn: 1, step: 1, index: 0, text: 'Hi!', final: true },
      { type: 'result', turn: 1, outcome: 'completed' },
    ]);
    const phases = messages.flatMap((m) => (m.type === 'state' ? [m.state.agent.phase] : []));
    expect(phases.slice(-2)).toEqual(['running', 'idle']);
  });

  it('marks the agent failed when dsh dies, and restarts it on the next start', async () => {
    const { runtime, agents, labs } = setup();
    const lab = await runtime.startLab('hello-lab');
    agents.last.crash();
    expect(runtime.state.agent).toMatchObject({ phase: 'failed' });
    expect(await code(runtime.send('hi'))).toBe('agent_failed');
    expect(await runtime.startLab('hello-lab')).toEqual(lab);
    expect(agents.started).toHaveLength(2);
    expect(runtime.state.agent.phase).toBe('idle');
    expect(labs.calls.filter((call) => call.startsWith('create'))).toHaveLength(1);
  });
});

describe('HostRuntime terminals', () => {
  it('gives each connection only its own terminals', async () => {
    const { runtime, terminals } = setup();
    await runtime.startLab('hello-lab');
    const exits: (number | null)[] = [];
    const a = await runtime.openTerminal(
      'c1',
      { cols: 80, rows: 24 },
      { data: () => undefined, exit: (c) => exits.push(c) },
    );
    const b = await runtime.openTerminal(
      'c2',
      { cols: 100, rows: 30 },
      { data: () => undefined, exit: () => undefined },
    );
    expect([a, b]).toEqual(['t1', 't2']);
    expect(runtime.terminal('c1', a)).toBeDefined();
    expect(runtime.terminal('c2', a)).toBeUndefined();
    runtime.closeTerminalsOf('c1');
    expect(terminals.opened[0]?.closed).toBe(true);
    expect(terminals.opened[1]?.closed).toBe(false);
    terminals.opened[1]?.callbacks.exit(0);
    expect(runtime.terminal('c2', b)).toBeUndefined();
    expect(exits).toEqual([]);
  });

  it('caps the number of open terminals', async () => {
    const { runtime } = setup();
    await runtime.startLab('hello-lab');
    const callbacks = { data: () => undefined, exit: () => undefined };
    for (let i = 0; i < 8; i++) await runtime.openTerminal('c', { cols: 80, rows: 24 }, callbacks);
    expect(await code(runtime.openTerminal('c', { cols: 80, rows: 24 }, callbacks))).toBe('busy');
  });

  it('closes terminals and the agent on close, leaving the lab', async () => {
    const { runtime, agents, terminals, labs } = setup();
    await runtime.startLab('hello-lab');
    await runtime.openTerminal(
      'c',
      { cols: 80, rows: 24 },
      { data: () => undefined, exit: () => undefined },
    );
    await runtime.close();
    expect(agents.last.stopped).toBe(true);
    expect(terminals.opened[0]?.closed).toBe(true);
    expect(labs.calls.some((call) => call.startsWith('delete'))).toBe(false);
    expect(await code(runtime.startLab('hello-lab'))).toBe('internal');
  });
});
