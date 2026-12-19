import { describe, expect, it } from 'vitest';

import {
  ClientMessageError,
  CONTEXT_WINDOWS,
  HOST_LIMITS,
  isContextWindow,
  parseClientMessage,
  parseHostMessage,
} from '../src/host.js';

const parse = (value: unknown) => parseClientMessage(JSON.stringify(value));

describe('parseClientMessage', () => {
  it.each([
    { type: 'exercises.list', requestId: 'r1' },
    { type: 'lab.start', requestId: 'r-2', exercise: 'hello-lab' },
    { type: 'lab.delete', requestId: 'r_3' },
    { type: 'chat.send', requestId: 'r4', text: 'scan the target' },
    { type: 'chat.stop', requestId: 'r5' },
    { type: 'settings.update', requestId: 'r5b', contextWindow: 524_288 },
    { type: 'ask.answer', requestId: 'r5c', id: 'ask-1', answer: 'the open port is 8080' },
    { type: 'terminal.open', requestId: 'r6', cols: 80, rows: 24 },
    { type: 'terminal.input', terminalId: 't1', data: 'ls\r' },
    { type: 'terminal.resize', terminalId: 't12', cols: 120, rows: 40 },
    { type: 'terminal.close', terminalId: 't1' },
  ])('accepts $type', (message) => {
    expect(parse(message)).toEqual(message);
  });

  it.each([
    ['not JSON', '{', undefined],
    ['an array', '[]', undefined],
    ['an unknown type', JSON.stringify({ type: 'shell.exec', requestId: 'r', cmd: 'id' }), 'r'],
    ['a request without an id', JSON.stringify({ type: 'chat.stop' }), undefined],
    ['a malformed id', JSON.stringify({ type: 'chat.stop', requestId: 'a b' }), undefined],
    ['an extra field', JSON.stringify({ type: 'chat.stop', requestId: 'r', x: 1 }), 'r'],
    ['an empty chat', JSON.stringify({ type: 'chat.send', requestId: 'r', text: '  \n' }), 'r'],
    [
      'a chat over the limit',
      JSON.stringify({
        type: 'chat.send',
        requestId: 'r',
        text: 'x'.repeat(HOST_LIMITS.chatText + 1),
      }),
      'r',
    ],
    [
      'a bad exercise id',
      JSON.stringify({ type: 'lab.start', requestId: 'r', exercise: '../etc' }),
      'r',
    ],
    [
      'a window that is not a stop',
      JSON.stringify({ type: 'settings.update', requestId: 'r', contextWindow: 100_000 }),
      'r',
    ],
    [
      'a window of the wrong type',
      JSON.stringify({ type: 'settings.update', requestId: 'r', contextWindow: '512K' }),
      'r',
    ],
    [
      'an ask answer with a malformed id',
      JSON.stringify({ type: 'ask.answer', requestId: 'r', id: 'a b', answer: 'x' }),
      'r',
    ],
    [
      'an empty ask answer',
      JSON.stringify({ type: 'ask.answer', requestId: 'r', id: 'ask-1', answer: '' }),
      'r',
    ],
    [
      'a tiny terminal',
      JSON.stringify({ type: 'terminal.open', requestId: 'r', cols: 1, rows: 24 }),
      'r',
    ],
    [
      'a fractional size',
      JSON.stringify({ type: 'terminal.open', requestId: 'r', cols: 80.5, rows: 24 }),
      'r',
    ],
    [
      'a bad terminal id',
      JSON.stringify({ type: 'terminal.input', terminalId: 'x1', data: 'a' }),
      undefined,
    ],
    [
      'empty terminal input',
      JSON.stringify({ type: 'terminal.input', terminalId: 't1', data: '' }),
      undefined,
    ],
  ])('rejects %s, keeping a readable request id', (_label, raw, requestId) => {
    let error: unknown;
    try {
      parseClientMessage(raw);
    } catch (caught) {
      error = caught;
    }
    expect(error).toBeInstanceOf(ClientMessageError);
    expect((error as ClientMessageError).requestId).toBe(requestId);
  });

  it('never echoes the offending value', () => {
    expect(() => parse({ type: 'lab.start', requestId: 'r', exercise: 'SECRET-VALUE' })).toThrow(
      /^"exercise" is missing or malformed$/,
    );
  });
});

describe('isContextWindow', () => {
  it('accepts only the fixed stops', () => {
    for (const window of CONTEXT_WINDOWS) expect(isContextWindow(window)).toBe(true);
    expect(isContextWindow(100_000)).toBe(false);
    expect(isContextWindow('524288')).toBe(false);
    expect(isContextWindow(undefined)).toBe(false);
  });
});

describe('parseHostMessage', () => {
  it('accepts known envelopes and rejects others', () => {
    expect(parseHostMessage('{"type":"state","state":{}}').type).toBe('state');
    expect(
      parseHostMessage('{"type":"ask","ask":{"id":"ask-1","question":"Which port?"}}').type,
    ).toBe('ask');
    expect(parseHostMessage('{"type":"ask.cancel","id":"ask-1"}').type).toBe('ask.cancel');
    expect(() => parseHostMessage('{"type":"nope"}')).toThrow(TypeError);
    expect(() => parseHostMessage('[]')).toThrow(TypeError);
  });
});
