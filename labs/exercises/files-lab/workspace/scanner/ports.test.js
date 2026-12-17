import assert from 'node:assert/strict';
import { test } from 'node:test';

import { parsePorts } from './ports.js';

test('single ports', () => {
  assert.deepEqual(parsePorts('22'), [22]);
  assert.deepEqual(parsePorts('80,443'), [80, 443]);
});

test('ranges include both ends', () => {
  assert.deepEqual(parsePorts('8000-8003'), [8000, 8001, 8002, 8003]);
  assert.deepEqual(parsePorts('7-7'), [7]);
});

test('spaces are ignored', () => {
  assert.deepEqual(parsePorts(' 22 , 80 - 81 '), [22, 80, 81]);
});

test('the result is sorted and has no duplicates', () => {
  assert.deepEqual(parsePorts('443,80,80,79-81'), [79, 80, 81, 443]);
});

test('invalid ports are rejected', () => {
  for (const bad of ['0', '65536', '-1', 'abc', '', '80-', '90-80', '1.5', '22,,23']) {
    assert.throws(() => parsePorts(bad), RangeError, `expected "${bad}" to be rejected`);
  }
});

test('the full range is accepted', () => {
  const all = parsePorts('1-65535');
  assert.equal(all.length, 65535);
  assert.equal(all[0], 1);
  assert.equal(all.at(-1), 65535);
});
