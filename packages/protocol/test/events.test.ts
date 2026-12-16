import { describe, expect, it } from 'vitest';

import { LURAD_EVENT_TYPES, isLuradEventType } from '../src/index.js';

describe('LURAD_EVENT_TYPES', () => {
  it('lists exactly the eight event types from the blueprint, in order', () => {
    expect(LURAD_EVENT_TYPES).toEqual([
      'turn_start',
      'assistant',
      'reasoning',
      'tool_call',
      'tool_result',
      'approval',
      'compact_boundary',
      'result',
    ]);
  });

  it('has no duplicates', () => {
    expect(new Set(LURAD_EVENT_TYPES).size).toBe(LURAD_EVENT_TYPES.length);
  });
});

describe('isLuradEventType', () => {
  it.each(LURAD_EVENT_TYPES)('accepts %s', (type) => {
    expect(isLuradEventType(type)).toBe(true);
  });

  it.each([
    ['unknown name', 'tool_use'],
    ['wrong case', 'TURN_START'],
    ['surrounding space', ' result'],
    ['empty string', ''],
    ['number', 1],
    ['null', null],
    ['undefined', undefined],
    ['object', { type: 'result' }],
    ['prototype key', 'toString'],
  ])('rejects %s', (_label, value) => {
    expect(isLuradEventType(value)).toBe(false);
  });
});
