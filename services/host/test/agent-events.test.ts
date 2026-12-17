import { describe, expect, it } from 'vitest';

import { fromSessionEvent, MAX_TOOL_OUTPUT, StreamTranslator } from '../src/agent-events.js';

const ev = (type: string, data: unknown) => ({ type, seq: 1, data });

describe('fromSessionEvent', () => {
  it('maps turn start and end', () => {
    expect(fromSessionEvent(ev('turn/start', { turn: 2 }))).toEqual([
      { type: 'turn_start', turn: 2 },
    ]);
    expect(fromSessionEvent(ev('turn/end', { turn: 2, reason: { kind: 'completed' } }))).toEqual([
      { type: 'result', turn: 2, outcome: 'completed' },
    ]);
    expect(
      fromSessionEvent(
        ev('turn/end', { turn: 2, reason: { kind: 'aborted', reason: { kind: 'user' } } }),
      ),
    ).toEqual([{ type: 'result', turn: 2, outcome: 'stopped' }]);
    expect(
      fromSessionEvent(
        ev('turn/end', {
          turn: 3,
          reason: { kind: 'error', error: { message: 'rate limited', code: 'X' } },
        }),
      ),
    ).toEqual([{ type: 'result', turn: 3, outcome: 'failed', message: 'rate limited' }]);
    expect(
      fromSessionEvent(ev('turn/end', { turn: 3, reason: { kind: 'max-tokens' } }))[0],
    ).toMatchObject({
      outcome: 'failed',
    });
  });

  it('maps every block of an assistant message with its index', () => {
    const events = fromSessionEvent(
      ev('assistant/message', {
        turn: 1,
        step: 2,
        message: {
          content: [
            { type: 'reasoning', text: 'think' },
            { type: 'text', text: 'say' },
            { type: 'tool-call', id: 'c1', name: 'bash', arguments: '{"command":"id"}' },
            { type: 'image', data: 'x' },
          ],
        },
      }),
    );
    expect(events).toEqual([
      { type: 'reasoning', turn: 1, step: 2, index: 0, text: 'think', final: true },
      { type: 'assistant', turn: 1, step: 2, index: 1, text: 'say', final: true },
      {
        type: 'tool_call',
        turn: 1,
        step: 2,
        index: 2,
        callId: 'c1',
        name: 'bash',
        arguments: '{"command":"id"}',
        final: true,
      },
    ]);
  });

  it('maps tool results, including errors and their reason', () => {
    expect(
      fromSessionEvent(
        ev('tool/result', {
          turn: 1,
          step: 1,
          message: {
            toolCallId: 'c1',
            content: [{ type: 'text', text: 'out' }, { type: 'image' }],
            isError: false,
          },
        }),
      ),
    ).toEqual([
      {
        type: 'tool_result',
        turn: 1,
        step: 1,
        callId: 'c1',
        output: 'out\n[image]',
        isError: false,
      },
    ]);
    expect(
      fromSessionEvent(
        ev('tool/result', {
          turn: 1,
          step: 1,
          message: {
            toolCallId: 'c2',
            content: [{ type: 'text', text: 'Error: denied' }],
            isError: true,
          },
          error: { name: 'E', code: 'DENIED', reason: 'outside the lab' },
        }),
      )[0],
    ).toMatchObject({ output: 'Error: denied\noutside the lab', isError: true });
  });

  it('caps long tool output', () => {
    const [event] = fromSessionEvent(
      ev('tool/result', {
        turn: 1,
        step: 1,
        message: {
          toolCallId: 'c',
          content: [{ type: 'text', text: 'x'.repeat(MAX_TOOL_OUTPUT + 10) }],
        },
      }),
    );
    expect(
      event?.type === 'tool_result' && event.output.endsWith('[output shortened for display]'),
    ).toBe(true);
  });

  it('ignores bookkeeping and malformed events', () => {
    for (const event of [
      ev('request/header', {}),
      ev('session/title', { title: 'x' }),
      ev('turn/start', {}),
      ev('assistant/message', { turn: 1 }),
      ev('tool/result', { turn: 1, step: 1, message: {} }),
      ev('turn/end', null),
    ]) {
      expect(fromSessionEvent(event)).toEqual([]);
    }
  });
});

describe('StreamTranslator', () => {
  const stream = (attemptId: string, frame: unknown) =>
    ({ type: 'stream', sessionId: 's', attemptId, frame }) as Parameters<
      StreamTranslator['translate']
    >[0];

  it('places fragments in their turn and step', () => {
    const t = new StreamTranslator();
    expect(t.translate(stream('a', { type: 'start', turn: 1, step: 3 }))).toBeUndefined();
    expect(
      t.translate(
        stream('a', { type: 'chunk', chunk: { type: 'text-delta', index: 1, text: 'hi' } }),
      ),
    ).toEqual({
      type: 'assistant',
      turn: 1,
      step: 3,
      index: 1,
      text: 'hi',
      final: false,
    });
    expect(
      t.translate(
        stream('a', {
          type: 'chunk',
          chunk: { type: 'tool-call-delta', index: 2, id: 'c', name: 'bash', argumentsDelta: '' },
        }),
      ),
    ).toEqual({
      type: 'tool_call',
      turn: 1,
      step: 3,
      index: 2,
      callId: 'c',
      name: 'bash',
      arguments: '',
      final: false,
    });
    expect(
      t.translate(
        stream('a', { type: 'chunk', chunk: { type: 'block-start', index: 0, blockType: 'text' } }),
      ),
    ).toBeUndefined();
    t.translate(stream('a', { type: 'end' }));
    expect(
      t.translate(
        stream('a', { type: 'chunk', chunk: { type: 'text-delta', index: 1, text: 'x' } }),
      ),
    ).toBeUndefined();
  });

  it('drops fragments that arrive after their block or turn is final', () => {
    const t = new StreamTranslator();
    t.translate(stream('a', { type: 'start', turn: 1, step: 1 }));
    t.observe({ type: 'assistant', turn: 1, step: 1, index: 0, text: 'done', final: true });
    expect(
      t.translate(
        stream('a', { type: 'chunk', chunk: { type: 'text-delta', index: 0, text: 'late' } }),
      ),
    ).toBeUndefined();
    expect(
      t.translate(
        stream('a', { type: 'chunk', chunk: { type: 'text-delta', index: 1, text: 'ok' } }),
      ),
    ).toBeDefined();
    t.observe({ type: 'result', turn: 1, outcome: 'completed' });
    expect(
      t.translate(
        stream('a', { type: 'chunk', chunk: { type: 'text-delta', index: 1, text: 'late' } }),
      ),
    ).toBeUndefined();
    t.translate(stream('b', { type: 'start', turn: 2, step: 1 }));
    expect(
      t.translate(
        stream('b', { type: 'chunk', chunk: { type: 'text-delta', index: 0, text: 'next' } }),
      ),
    ).toBeDefined();
    t.clear();
    expect(
      t.translate(
        stream('b', { type: 'chunk', chunk: { type: 'text-delta', index: 0, text: 'x' } }),
      ),
    ).toBeUndefined();
  });
});
