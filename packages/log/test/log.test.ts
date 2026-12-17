import { describe, expect, it } from 'vitest';

import { createLogger, isSecretKey, sanitize } from '../src/index.js';

function capture(level?: 'debug' | 'info' | 'warn' | 'error') {
  const lines: string[] = [];
  const log = createLogger('svc', {
    ...(level !== undefined ? { level } : {}),
    write: (line) => lines.push(line),
    now: () => new Date('2026-12-17T00:00:00.000Z'),
  });
  const records = () => lines.map((line) => JSON.parse(line) as Record<string, unknown>);
  return { log, lines, records };
}

describe('createLogger', () => {
  it('writes one JSON line per record with time, level, name and message', () => {
    const { log, lines, records } = capture();
    log.info('hello', { labId: 'lab-1' });
    expect(lines).toHaveLength(1);
    expect(lines[0]?.endsWith('\n')).toBe(true);
    expect(records()[0]).toEqual({
      time: '2026-12-17T00:00:00.000Z',
      level: 'info',
      name: 'svc',
      msg: 'hello',
      labId: 'lab-1',
    });
  });

  it('drops records below the threshold', () => {
    const { log, records } = capture('warn');
    log.debug('a');
    log.info('b');
    log.warn('c');
    log.error('d');
    expect(records().map((r) => r.msg)).toEqual(['c', 'd']);
  });

  it('keeps the reserved fields when a caller passes the same names', () => {
    const { log, records } = capture();
    log.info('real', { msg: 'fake', level: 'error', name: 'other', time: 'never' });
    expect(records()[0]).toMatchObject({
      msg: 'real',
      level: 'info',
      name: 'svc',
      time: '2026-12-17T00:00:00.000Z',
    });
  });

  it('merges child fields under the record fields', () => {
    const { log, records } = capture();
    log.child({ labId: 'lab-1', step: 1 }).info('x', { step: 2 });
    expect(records()[0]).toMatchObject({ labId: 'lab-1', step: 2 });
  });

  it('redacts secret-named fields at any depth, including in child fields', () => {
    const { log, lines } = capture();
    log.child({ apiKey: 'sk-child' }).info('x', {
      token: 't1',
      nested: { password: 'p1', list: [{ privateKey: 'k1' }] },
      headers: { authorization: 'Bearer z' },
    });
    const line = lines[0] ?? '';
    for (const secret of ['sk-child', 't1', 'p1', 'k1', 'Bearer z'])
      expect(line).not.toContain(secret);
    expect(line).toContain('[redacted]');
  });

  it('serialises errors with their cause and code', () => {
    const { log, records } = capture();
    const error = Object.assign(new Error('outer', { cause: new Error('inner') }), { code: 'E_X' });
    log.error('failed', { error });
    const out = records()[0]?.error as Record<string, unknown>;
    expect(out).toMatchObject({
      name: 'Error',
      message: 'outer',
      code: 'E_X',
      cause: { message: 'inner' },
    });
  });

  it('survives circular values and a throwing sink', () => {
    const circular: Record<string, unknown> = { a: 1 };
    circular.self = circular;
    const { log, records } = capture();
    log.info('c', { circular });
    expect(records()[0]?.circular).toEqual({ a: 1, self: '[circular]' });
    const broken = createLogger('svc', {
      write: () => {
        throw new Error('sink down');
      },
    });
    expect(() => {
      broken.error('x');
    }).not.toThrow();
  });
});

describe('isSecretKey', () => {
  it.each([
    'token',
    'apiKey',
    'api_key',
    'API-KEY',
    'password',
    'clientSecret',
    'authorization',
    'privateKey',
    'private_key',
    'cookies',
    'credentials',
    'DEEPSEEK_API_KEY',
    'bearer_token',
  ])('flags %s', (key) => {
    expect(isSecretKey(key)).toBe(true);
  });

  it.each([
    'tokens_used',
    'keyboard',
    'labId',
    'fingerprint',
    'publicKeyType',
    'monkey',
    'passwordless_login',
  ])('allows %s', (key) => {
    expect(isSecretKey(key)).toBe(false);
  });
});

describe('sanitize', () => {
  it('turns non-JSON values into strings', () => {
    expect(sanitize({ big: 10n, nan: Number.NaN, date: new Date(0) })).toEqual({
      big: '10',
      nan: 'NaN',
      date: '1970-01-01T00:00:00.000Z',
    });
  });
});
