import type { AgentEvent } from '@lurad/protocol';
import { describe, expect, it } from 'vitest';

import { applyAgentEvent, initialState, readToolInput, reduce } from '../../src/renderer/state.js';
import type { Entry } from '../../src/renderer/state.js';

const block = { turn: 1, step: 0, index: 0 };

function run(events: readonly AgentEvent[]): readonly Entry[] {
  return events.reduce<readonly Entry[]>((entries, event) => applyAgentEvent(entries, event), []);
}

describe('agent events', () => {
  it('appends streamed text and lets the final event replace it', () => {
    const streamed = run([
      { type: 'assistant', ...block, text: 'The scan ', final: false },
      { type: 'assistant', ...block, text: 'is done', final: false },
    ]);
    expect(streamed).toEqual([
      { kind: 'assistant', key: 'assistant:1:0:0', text: 'The scan is done', streaming: true },
    ]);
    const final = applyAgentEvent(streamed, {
      type: 'assistant',
      ...block,
      text: 'The scan is done.',
      final: true,
    });
    expect(final).toEqual([
      { kind: 'assistant', key: 'assistant:1:0:0', text: 'The scan is done.', streaming: false },
    ]);
  });

  it('keeps reasoning and text of the same block apart', () => {
    const entries = run([
      { type: 'reasoning', ...block, text: 'think', final: false },
      { type: 'assistant', ...block, text: 'say', final: false },
    ]);
    expect(entries.map((entry) => entry.key)).toEqual(['reasoning:1:0:0', 'assistant:1:0:0']);
  });

  it('follows a tool call from writing to running to done', () => {
    const writing = run([
      {
        type: 'tool_call',
        turn: 1,
        step: 0,
        index: 0,
        callId: 'c1',
        name: 'bash',
        arguments: '{"comm',
        final: false,
      },
      {
        type: 'tool_call',
        turn: 1,
        step: 0,
        index: 0,
        callId: 'c1',
        arguments: 'and":"id"',
        final: false,
      },
    ]);
    expect(writing[0]).toMatchObject({ name: 'bash', input: '{"command":"id"', state: 'writing' });

    const running = applyAgentEvent(writing, {
      type: 'tool_call',
      turn: 1,
      step: 0,
      index: 0,
      callId: 'c1',
      name: 'bash',
      arguments: '{"command":"id"}',
      final: true,
    });
    expect(running[0]).toMatchObject({ input: '{"command":"id"}', state: 'running' });

    const done = applyAgentEvent(running, {
      type: 'tool_result',
      turn: 1,
      step: 0,
      callId: 'c1',
      output: 'uid=1000(student)',
      isError: false,
    });
    expect(done).toEqual([
      {
        kind: 'tool',
        key: 'tool:c1',
        name: 'bash',
        input: '{"command":"id"}',
        state: 'done',
        output: 'uid=1000(student)',
      },
    ]);
  });

  it('marks a failed tool and keeps a result that came without its call', () => {
    const entries = run([
      { type: 'tool_result', turn: 1, step: 0, callId: 'lost', output: 'denied', isError: true },
    ]);
    expect(entries).toEqual([
      {
        kind: 'tool',
        key: 'tool:lost',
        name: 'tool',
        input: '',
        state: 'failed',
        output: 'denied',
      },
    ]);
  });

  it('closes everything still open when a turn ends', () => {
    const open = run([
      { type: 'assistant', ...block, text: 'half', final: false },
      {
        type: 'tool_call',
        turn: 1,
        step: 0,
        index: 0,
        callId: 'c1',
        name: 'bash',
        arguments: '{}',
        final: true,
      },
      {
        type: 'tool_call',
        turn: 1,
        step: 0,
        index: 0,
        callId: 'c2',
        name: 'bash',
        arguments: '{',
        final: false,
      },
    ]);
    const completed = applyAgentEvent(open, { type: 'result', turn: 1, outcome: 'completed' });
    expect(completed.map((entry) => ('state' in entry ? entry.state : entry.kind))).toEqual([
      'assistant',
      'stopped',
      'stopped',
    ]);
    expect(completed[0]).toMatchObject({ streaming: false });

    const stopped = applyAgentEvent(open, {
      type: 'result',
      turn: 1,
      outcome: 'stopped',
      message: 'You stopped the agent.',
    });
    expect(stopped.at(-1)).toEqual({
      kind: 'result',
      key: 'result:1',
      outcome: 'stopped',
      message: 'You stopped the agent.',
    });
  });

  it('ignores turn starts', () => {
    expect(run([{ type: 'turn_start', turn: 1 }])).toEqual([]);
  });
});

describe('the reducer', () => {
  it('adds student messages with their own keys and moves the revision on', () => {
    const one = reduce(initialState, { type: 'student', text: 'hi' });
    const two = reduce(one, { type: 'student', text: 'again' });
    expect(two.entries.map((entry) => entry.key)).toEqual(['student:0', 'student:1']);
    expect(two.revision).toBeGreaterThan(one.revision);
  });

  it('takes the Host state from hello and state messages', () => {
    const state = {
      lab: { phase: 'none' },
      agent: { phase: 'idle' },
    } as const;
    const next = reduce(initialState, {
      type: 'host',
      message: { type: 'hello', version: 1, state } as never,
    });
    expect(next.host).toEqual(state);
  });

  it('records the link status and clears the transcript', () => {
    const linked = reduce(initialState, { type: 'link', status: { phase: 'connected' } });
    expect(linked.link).toEqual({ phase: 'connected' });
    const cleared = reduce(reduce(linked, { type: 'student', text: 'x' }), { type: 'clear' });
    expect(cleared.entries).toEqual([]);
    expect(cleared.revision).toBe(0);
  });

  it('leaves terminal traffic to the terminal', () => {
    const next = reduce(initialState, {
      type: 'host',
      message: { type: 'terminal.data', terminalId: 't1', data: 'x' },
    });
    expect(next).toBe(initialState);
  });
});

describe('reading tool input', () => {
  it('reads command and description from complete JSON', () => {
    expect(readToolInput('{"command":"nmap target","description":"Scan"}')).toEqual({
      summary: 'Scan',
      command: 'nmap target',
    });
  });

  it('shows half-streamed input as it is', () => {
    expect(readToolInput('{"command":"nm')).toEqual({ command: '{"command":"nm' });
  });

  it('falls back to the raw input for other shapes', () => {
    expect(readToolInput('{"path":"/etc"}')).toEqual({ command: '{"path":"/etc"}' });
    expect(readToolInput('42')).toEqual({ command: '42' });
  });
});
