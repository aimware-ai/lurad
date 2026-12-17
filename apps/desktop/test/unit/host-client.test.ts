import type { ClientMessage } from '@lurad/protocol';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { HostClient, HostRequestError } from '../../src/renderer/host-client.js';
import type { LuradBridge } from '../../src/shared/bridge.js';

function bridge(): { bridge: LuradBridge; sent: ClientMessage[] } {
  const sent: ClientMessage[] = [];
  return {
    sent,
    bridge: {
      send: (message) => {
        sent.push(message);
      },
      status: () => Promise.resolve({ phase: 'connected' }),
      onMessage: () => () => undefined,
      onStatus: () => () => undefined,
    },
  };
}

afterEach(() => {
  vi.useRealTimers();
});

describe('HostClient', () => {
  it('gives each request a fresh id and resolves it with its reply', async () => {
    const { bridge: b, sent } = bridge();
    const client = new HostClient(b);
    const first = client.request({ type: 'exercises.list' });
    const second = client.request({ type: 'chat.send', text: 'hi' });
    expect(sent).toEqual([
      { type: 'exercises.list', requestId: 'w1' },
      { type: 'chat.send', text: 'hi', requestId: 'w2' },
    ]);
    client.receive({ type: 'reply', requestId: 'w2', ok: true, result: 'second' });
    client.receive({ type: 'reply', requestId: 'w1', ok: true, result: 'first' });
    await expect(first).resolves.toBe('first');
    await expect(second).resolves.toBe('second');
  });

  it("rejects with the Host's error", async () => {
    const { bridge: b } = bridge();
    const client = new HostClient(b);
    const request = client.request({ type: 'lab.delete' });
    client.receive({
      type: 'reply',
      requestId: 'w1',
      ok: false,
      error: { code: 'no_lab', message: 'There is no lab.' },
    });
    await expect(request).rejects.toEqual(new HostRequestError('no_lab', 'There is no lab.'));
  });

  it('ignores replies it did not ask for and other messages', async () => {
    const { bridge: b } = bridge();
    const client = new HostClient(b);
    const request = client.request({ type: 'chat.stop' });
    client.receive({ type: 'reply', requestId: 'w9', ok: true });
    client.receive({ type: 'terminal.data', terminalId: 't', data: 'x' });
    client.receive({ type: 'reply', requestId: 'w1', ok: true, result: 1 });
    client.receive({ type: 'reply', requestId: 'w1', ok: true, result: 2 });
    await expect(request).resolves.toBe(1);
  });

  it('times a request out', async () => {
    vi.useFakeTimers();
    const { bridge: b } = bridge();
    const client = new HostClient(b);
    const request = client.request({ type: 'lab.start', exercise: 'hello-lab' }, 1000);
    vi.advanceTimersByTime(1000);
    await expect(request).rejects.toMatchObject({ code: 'timeout' });
    // A late reply changes nothing.
    client.receive({ type: 'reply', requestId: 'w1', ok: true });
  });

  it('fails every open request when the link goes', async () => {
    const { bridge: b } = bridge();
    const client = new HostClient(b);
    const a = client.request({ type: 'chat.stop' });
    const c = client.request({ type: 'lab.delete' });
    client.disconnect();
    await expect(a).rejects.toMatchObject({ code: 'disconnected' });
    await expect(c).rejects.toMatchObject({ code: 'disconnected' });
  });

  it('sends notices as they are', () => {
    const { bridge: b, sent } = bridge();
    new HostClient(b).notify({ type: 'terminal.input', terminalId: 't1', data: 'ls\r' });
    expect(sent).toEqual([{ type: 'terminal.input', terminalId: 't1', data: 'ls\r' }]);
  });
});
