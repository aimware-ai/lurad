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
  LuradBridge,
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
  it('accepts a successful and a failed tool.result', () => {
    expect(
      parseInMessage(
        '{"type":"tool.result","id":"r1","result":{"ok":true,"value":{"open":[8080]}}}',
      ),
    ).toEqual({
      type: 'tool.result',
      id: 'r1',
      result: { ok: true, value: { open: [8080] } },
    });
    expect(
      parseInMessage(
        '{"type":"tool.result","id":"r2","result":{"ok":false,"reason":"out of scope"}}',
      ),
    ).toEqual({
      type: 'tool.result',
      id: 'r2',
      result: { ok: false, reason: 'out of scope' },
    });
  });
  it.each([
    'nope',
    '[]',
    'null',
    '{"type":"cancel"}',
    '{"type":"cancel","sessionId":""}',
    '{"type":"exec","sessionId":"x"}',
    `{"type":"cancel","sessionId":"${'x'.repeat(1_048_600)}"}`,
    '{"type":"tool.result","id":"","result":{"ok":true}}',
    '{"type":"tool.result","id":"r","result":{"ok":false}}',
    '{"type":"tool.result","id":"r","result":{}}',
    '{"type":"tool.result","id":"r"}',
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
  let bridgeService: LuradBridge | undefined;
  const ctx: BridgePluginContext = {
    luradLabGuard: { host: 'lab', cwd: '/w' },
    agents: { get: (id) => (id === 'live' ? agent : undefined) },
    provide: (_name, value) => {
      bridgeService = value;
      return () => undefined;
    },
    on: (_name, listener) => {
      streamListener = listener;
      return () => undefined;
    },
  };
  apply(ctx, {}, channel);
  const service = (): LuradBridge => {
    if (bridgeService === undefined) throw new Error('luradBridge was not provided');
    return bridgeService;
  };
  return {
    written,
    cancelled,
    service,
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

  const toolRequest = (written: readonly unknown[]) => {
    const sent = written.find(
      (m): m is { type: 'tool.request'; id: string; tool: string; input: unknown } =>
        typeof m === 'object' && m !== null && (m as { type?: unknown }).type === 'tool.request',
    );
    if (sent === undefined) throw new Error('no tool.request was sent');
    return sent;
  };

  it('forwards a tool request and resolves with the Host answer', async () => {
    const h = harness();
    const result = h.service().request('run_scan', { target: 'web' });
    const sent = toolRequest(h.written);
    expect(sent).toMatchObject({
      type: 'tool.request',
      tool: 'run_scan',
      input: { target: 'web' },
    });
    expect(typeof sent.id).toBe('string');
    h.line(
      JSON.stringify({
        type: 'tool.result',
        id: sent.id,
        result: { ok: true, value: { open: [8080] } },
      }),
    );
    await expect(result).resolves.toEqual({ ok: true, value: { open: [8080] } });
  });

  it('ignores a tool.result whose id matches no pending request', async () => {
    const h = harness();
    const result = h.service().request('run_scan', { target: 'web' });
    h.line(
      JSON.stringify({ type: 'tool.result', id: 'no-such-id', result: { ok: true, value: 1 } }),
    );
    const sent = toolRequest(h.written);
    h.line(
      JSON.stringify({
        type: 'tool.result',
        id: sent.id,
        result: { ok: false, reason: 'out of scope' },
      }),
    );
    await expect(result).resolves.toEqual({ ok: false, reason: 'out of scope' });
  });

  it('resolves as cancelled on abort and sends nothing when already aborted', async () => {
    const h = harness();
    const pre = new AbortController();
    pre.abort();
    await expect(h.service().request('run_scan', {}, pre.signal)).resolves.toEqual({
      ok: false,
      reason: 'the request was cancelled',
    });
    expect(h.written.some((m) => (m as { type?: unknown }).type === 'tool.request')).toBe(false);

    const ctrl = new AbortController();
    const result = h.service().request('run_scan', {}, ctrl.signal);
    ctrl.abort();
    await expect(result).resolves.toEqual({ ok: false, reason: 'the request was cancelled' });
  });

  it('talks both ways over real inherited pipes', async () => {
    const script = `
      import { apply } from ${JSON.stringify(new URL('../src/bridge.ts', import.meta.url).href)};
      apply({ luradLabGuard: { host: 'lab', cwd: '/w' }, agents: { get: () => ({ session: { id: 's' }, cancel() { setTimeout(() => process.exit(0), 50); } }) }, provide() { return () => {}; }, on() {} }, {});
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
