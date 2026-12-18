import { createHash } from 'node:crypto';

import { describe, expect, it } from 'vitest';

import { SPILL_READ_CAP, SPILL_THRESHOLD, SpillStore } from '../src/spill.js';

const big = (char: string, length: number) => char.repeat(length);

describe('SpillStore', () => {
  it('records a large output and returns it in full with its size and hash', () => {
    const store = new SpillStore();
    const text = big('a', SPILL_THRESHOLD);
    store.record('call-1', text);
    const result = store.read('call-1');
    expect(result).toEqual({
      text,
      bytes: Buffer.byteLength(text, 'utf8'),
      sha256: createHash('sha256').update(text).digest('hex'),
      truncated: false,
    });
  });

  it('does not record an output below the threshold', () => {
    const store = new SpillStore();
    store.record('call-1', big('a', SPILL_THRESHOLD - 1));
    expect(store.read('call-1')).toBeUndefined();
  });

  it('ignores an empty call id', () => {
    const store = new SpillStore();
    store.record('', big('a', SPILL_THRESHOLD));
    expect(store.read('')).toBeUndefined();
  });

  it('returns undefined for an id it never recorded', () => {
    const store = new SpillStore();
    expect(store.read('missing')).toBeUndefined();
  });

  it('caps the returned text but reports the full size and hash', () => {
    const store = new SpillStore();
    const text = big('b', SPILL_READ_CAP + 10);
    store.record('call-1', text);
    const result = store.read('call-1');
    expect(result?.text.length).toBe(SPILL_READ_CAP);
    expect(result?.truncated).toBe(true);
    expect(result?.bytes).toBe(text.length);
    expect(result?.sha256).toBe(createHash('sha256').update(text).digest('hex'));
  });

  it('honours an explicit per-call cap', () => {
    const store = new SpillStore();
    store.record('call-1', big('c', SPILL_THRESHOLD));
    const result = store.read('call-1', 100);
    expect(result?.text.length).toBe(100);
    expect(result?.truncated).toBe(true);
  });

  it('replaces an earlier output for the same call id', () => {
    const store = new SpillStore();
    store.record('call-1', big('a', SPILL_THRESHOLD));
    store.record('call-1', big('z', SPILL_THRESHOLD + 5));
    expect(store.read('call-1')?.bytes).toBe(SPILL_THRESHOLD + 5);
  });

  it('evicts the oldest entries when over its byte budget, keeping the newest', () => {
    const store = new SpillStore({ maxBytes: 2 * SPILL_THRESHOLD, threshold: SPILL_THRESHOLD });
    store.record('old', big('a', SPILL_THRESHOLD));
    store.record('mid', big('b', SPILL_THRESHOLD));
    store.record('new', big('c', SPILL_THRESHOLD));
    expect(store.read('old')).toBeUndefined();
    expect(store.read('new')).toBeDefined();
  });

  it('forgets everything on clear', () => {
    const store = new SpillStore();
    store.record('call-1', big('a', SPILL_THRESHOLD));
    store.clear();
    expect(store.read('call-1')).toBeUndefined();
  });
});
