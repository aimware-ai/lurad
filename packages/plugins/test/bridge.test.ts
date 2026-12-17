import { spawn } from 'node:child_process';
import { createInterface } from 'node:readline';
import type { Readable, Writable } from 'node:stream';
import { fileURLToPath } from 'node:url';

import { describe, expect, it } from 'vitest';

import { apply, parseConfig, parseInMessage, streamMessage } from '../src/bridge.js';
import type {
  AssistantStreamFrame,
  BridgeAgent,
  BridgeChannel,
  BridgePluginContext,
} from '../src/bridge.js';

describe('parseConfig', () => {
  it('defaults to fds 3 (out) and 4 (in) and accepts others', () => {
    expect(parseConfig(undefined)).toEqual({ out: 3, in: 4 });
    expect(parseConfig({ out: 5, in: 6 })).toEqual({ out: 5, in: 6 });
  });
  it.each([{ out: 2 }, { in: 3.5 }, { out: '3' }, { out: 4, in: 4 }])('rejects %j', (value) => {
    expect(() => parseConfig(value)).toThrow(/lurad-bridge/);
  });
});

describe('streamMessage', () => {
  it('forwards start, end and live text, reasoning and tool-call fragments', () => {
    expect(streamMessage('s', { type: 'start', attemptId: 'a', turn: 1, step: 2 })).toEqual({
      type: 'stream',
      sessionId: 's',
      attemptId: 'a',
      frame: { type: 'start', turn: 1, step: 2 },
    });
    expect(streamMessage('s', { type: 'end', attemptId: 'a' })).toMatchObject({
      frame: { type: 'end' },
    });
    for (const chunk of [
      { type: 'text-delta', index: 0, text: 'hi' },
      { type: 'reasoning-delta', index: 0, text: 'hm' },
      { type: 'tool-call-delta', index: 1, id: 'c', argumentsDelta: '{' },
      { type: 'block-start', index: 1, blockType: 'tool-call' },
    ]) {
      expect(streamMessage('s', { type: 'chunk', attemptId: 'a', chunk })).toMatchObject({
        frame: { type: 'chunk', chunk },
      });
    }
  });
  it('drops usage, finish and whole-block chunks', () => {
    for (const type of ['usage', 'finish', 'block-end']) {
      expect(
        streamMessage('s', { type: 'chunk', attemptId: 'a', chunk: { type } }),
      ).toBeUndefined();
    }
  });
});

describe('parseInMessage', () => {
  it('accepts a cancel command', () => {
    expect(parseInMessage('{"type":"cancel","sessionId":"x"}')).toEqual({
      type: 'cancel',
      sessionId: 'x',
    });
  });
  it.each([
    'nope',
    '[]',
    'null',
    '{"type":"cancel"}',
    '{"type":"cancel","sessionId":""}',
    '{"type":"exec","sessionId":"x"}',
    `{"type":"cancel","sessionId":"${'x'.repeat(5000)}"}`,
  ])('rejects %s', (line) => {
    expect(parseInMessage(line)).toBeUndefined();
  });
});

function harness() {
  const written: unknown[] = [];
  let lineListener: ((line: string) => void) | undefined;
  let streamListener:
    ((payload: { agent: BridgeAgent; frame: AssistantStreamFrame }) => void) | undefined;
  const cancelled: string[] = [];
  const agent: BridgeAgent = {
    session: { id: 'live' },
    cancel: () => {
      cancelled.push('live');
    },
  };
  const channel: BridgeChannel = {
    write: (line) => {
      written.push(JSON.parse(line));
    },
    onLine: (listener) => {
      lineListener = listener;
    },
  };
  const ctx: BridgePluginContext = {
    luradLabGuard: { host: 'lab', cwd: '/w' },
    agents: { get: (id) => (id === 'live' ? agent : undefined) },
    on: (_name, listener) => {
      streamListener = listener;
      return () => undefined;
    },
  };
  apply(ctx, {}, channel);
  return {
    written,
    cancelled,
    line: (l: string) => lineListener?.(l),
    stream: (frame: AssistantStreamFrame) => streamListener?.({ agent, frame }),
  };
}

describe('apply', () => {
  it('announces itself, forwards frames and cancels on request', () => {
    const h = harness();
    expect(h.written).toEqual([
      { type: 'bridge.ready', version: 1, guard: { host: 'lab', cwd: '/w' } },
    ]);
    h.stream({
      type: 'chunk',
      attemptId: 'a',
      chunk: { type: 'text-delta', index: 0, text: 'x' } as never,
    });
    h.stream({ type: 'chunk', attemptId: 'a', chunk: { type: 'usage' } });
    expect(h.written).toHaveLength(2);
    h.line('{"type":"cancel","sessionId":"live"}');
    h.line('{"type":"cancel","sessionId":"gone"}');
    h.line('garbage');
    expect(h.cancelled).toEqual(['live']);
    expect(h.written.slice(2)).toEqual([
      { type: 'cancel.result', sessionId: 'live', cancelled: true },
      { type: 'cancel.result', sessionId: 'gone', cancelled: false },
    ]);
  });

  it('talks both ways over real inherited pipes', async () => {
    const script = `
      import { apply } from ${JSON.stringify(new URL('../src/bridge.ts', import.meta.url).href)};
      apply({ luradLabGuard: { host: 'lab', cwd: '/w' }, agents: { get: () => ({ session: { id: 's' }, cancel() { setTimeout(() => process.exit(0), 50); } }) }, on() {} }, {});
    `;
    const child = spawn(process.execPath, ['--input-type=module', '-e', script], {
      stdio: ['ignore', 'ignore', 'inherit', 'pipe', 'pipe'],
      cwd: fileURLToPath(new URL('..', import.meta.url)),
    });
    const out = child.stdio[3] as Readable;
    const input = child.stdio[4] as Writable;
    const lines = createInterface({ input: out })[Symbol.asyncIterator]();
    expect(JSON.parse(String((await lines.next()).value))).toEqual({
      type: 'bridge.ready',
      version: 1,
      guard: { host: 'lab', cwd: '/w' },
    });
    input.write('{"type":"cancel","sessionId":"s"}\n');
    expect(JSON.parse(String((await lines.next()).value))).toEqual({
      type: 'cancel.result',
      sessionId: 's',
      cancelled: true,
    });
    const code = await new Promise((resolve) => child.on('exit', resolve));
    expect(code).toBe(0);
  });
});
