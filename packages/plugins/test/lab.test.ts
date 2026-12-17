import { describe, expect, it } from 'vitest';

import { apply, LabRefusalError, parseConfig, refusal } from '../src/lab.js';
import type { AgentLike, LabPluginContext, PreToolDecision, ToolCall } from '../src/lab.js';

const config = { host: 'lab', cwd: '/home/student/work', independentTools: ['todo_write'] };

describe('refusal', () => {
  it.each<[string, ToolCall]>([
    [
      'a bound tool on the lab',
      { name: 'bash', definition: { host: 'bound' }, host: { id: 'lab' } },
    ],
    ['an allowed independent tool', { name: 'todo_write', definition: { host: 'independent' } }],
  ])('allows %s', (_label, call) => {
    expect(refusal(call, config)).toBeUndefined();
  });

  it.each<[string, ToolCall]>([
    ['a bound tool on this machine', { name: 'bash', definition: { host: 'bound' } }],
    [
      'a bound tool on another host',
      { name: 'read', definition: { host: 'bound' }, host: { id: 'other' } },
    ],
    ['a local-only tool', { name: 'persistent_bash', definition: {} }],
    ['a local-only tool aimed at the lab', { name: 'x', definition: {}, host: { id: 'lab' } }],
    ['an explicit-host tool', { name: 'scp', definition: { host: 'explicit' } }],
    ['an unlisted independent tool', { name: 'web_fetch', definition: { host: 'independent' } }],
    ['a subagent tool', { name: 'subagent', definition: { host: 'independent' } }],
    ['a call with no definition', { name: 'ghost' }],
  ])('refuses %s', (_label, call) => {
    expect(refusal(call, config)).toMatch(/lab/);
  });
});

describe('parseConfig', () => {
  it.each([
    [null, /object/],
    [{ cwd: '/w' }, /"host"/],
    [{ host: 'lab', cwd: 'relative' }, /"cwd"/],
    [{ host: 'lab', cwd: 'C:\\work' }, /"cwd"/],
    [{ host: 'lab', cwd: '/w', independentTools: [1] }, /independentTools/],
  ])('rejects %j', (value, message) => {
    expect(() => parseConfig(value)).toThrow(message);
  });
});

type Listener = (...args: never[]) => unknown;

function fakeContext(existing: AgentLike[] = [], failSet = false) {
  const listeners = new Map<string, Listener>();
  const pinned: [object, unknown][] = [];
  const provided: unknown[] = [];
  const ctx: LabPluginContext = {
    provide: (_name, value) => {
      provided.push(value);
      return () => undefined;
    },
    toolExecHosts: {
      set: (session, target) => {
        if (failSet) return Promise.reject(new Error('no such directory'));
        pinned.push([session, target]);
        return Promise.resolve(target);
      },
    },
    agents: { list: () => existing },
    on: (name: string, listener: Listener) => {
      listeners.set(name, listener);
      return () => undefined;
    },
  };
  return { ctx, listeners, pinned, provided };
}

describe('apply', () => {
  it('provides the guard service once its checks are registered', () => {
    const { ctx, listeners, provided } = fakeContext();
    apply(ctx, config);
    expect([...listeners.keys()].sort()).toEqual([
      'agent/created',
      'tools/execute',
      'tools/pre-execute',
    ]);
    expect(provided).toEqual([{ host: 'lab', cwd: '/home/student/work' }]);
  });

  it('pins every new agent and every existing one to the lab', async () => {
    const old = { id: 'a0', session: {} };
    const { ctx, listeners, pinned } = fakeContext([old]);
    apply(ctx, config);
    const created = listeners.get('agent/created') as (payload: {
      agent: AgentLike;
    }) => Promise<undefined>;
    const agent = { id: 'a1', session: {} };
    await created({ agent });
    await Promise.resolve();
    expect(pinned).toEqual([
      [old.session, { host: 'lab', cwd: '/home/student/work' }],
      [agent.session, { host: 'lab', cwd: '/home/student/work' }],
    ]);
  });

  it('fails agent creation when the lab cannot be selected', async () => {
    const { ctx, listeners } = fakeContext([], true);
    apply(ctx, config);
    const created = listeners.get('agent/created') as (payload: {
      agent: AgentLike;
    }) => Promise<undefined>;
    await expect(created({ agent: { id: 'a', session: {} } })).rejects.toThrow('no such directory');
  });

  it('denies before policy and throws at dispatch for calls outside the lab', async () => {
    const { ctx, listeners } = fakeContext();
    apply(ctx, config);
    const pre = listeners.get('tools/pre-execute') as (
      call: ToolCall,
      next: () => Promise<PreToolDecision>,
    ) => Promise<PreToolDecision>;
    const execute = listeners.get('tools/execute') as (
      call: ToolCall,
      next: () => Promise<unknown>,
    ) => Promise<unknown>;
    const local: ToolCall = { name: 'bash', definition: { host: 'bound' } };
    const lab: ToolCall = { ...local, host: { id: 'lab' } };
    let calls = 0;
    const next = () => {
      calls += 1;
      return Promise.resolve({ kind: 'allow' } as const);
    };
    expect(await pre(local, next)).toMatchObject({ kind: 'deny' });
    expect(calls).toBe(0);
    expect(await pre(lab, next)).toEqual({ kind: 'allow' });
    await expect(execute(local, next)).rejects.toBeInstanceOf(LabRefusalError);
    expect(await execute(lab, next)).toEqual({ kind: 'allow' });
    expect(calls).toBe(2);
  });
});
