import { describe, expect, it } from 'vitest';

import { applyPolicy, FIXED_SAMPLING, parseModelRoutes, PolicyError } from '../src/policy.js';

const models = parseModelRoutes('deepseek-flash,local=Qwen/Qwen3-32B');
const base = {
  model: 'deepseek-flash',
  stream: true,
  max_tokens: 100,
  messages: [{ role: 'user', content: 'hi' }],
};

describe('applyPolicy', () => {
  it('fixes temperature and top_p whatever the caller sent, and drops top_k', () => {
    const { body } = applyPolicy({ ...base, temperature: 0.1, top_p: 0.2, top_k: 5 }, models);
    expect(body.temperature).toBe(FIXED_SAMPLING.temperature);
    expect(body.top_p).toBe(FIXED_SAMPLING.top_p);
    expect(body).not.toHaveProperty('top_k');
    expect(FIXED_SAMPLING).toEqual({ temperature: 1.0, top_p: 0.95 });
  });

  it('adds the fixed sampling when the caller sent none, and keeps everything else', () => {
    const { body } = applyPolicy({ ...base, system: 's', tools: [] }, models);
    expect(body).toEqual({ ...base, system: 's', tools: [], temperature: 1, top_p: 0.95 });
  });

  it('routes the model to its upstream id', () => {
    const outcome = applyPolicy({ ...base, model: 'local' }, models);
    expect(outcome.model).toBe('local');
    expect(outcome.body.model).toBe('Qwen/Qwen3-32B');
  });

  it.each([
    [{}, 'high'],
    [{ thinking: { type: 'enabled' } }, 'high'],
    [{ thinking: { type: 'enabled' }, output_config: { effort: 'low' } }, 'low'],
    [{ thinking: { type: 'enabled' }, output_config: { effort: 'max' } }, 'max'],
    [{ thinking: { type: 'disabled' } }, 'off'],
  ])('reads the effort from %j as %s', (extra, effort) => {
    expect(applyPolicy({ ...base, ...extra }, models).effort).toBe(effort);
  });

  it.each([
    ['a non-object', [], /JSON object/],
    ['an unknown model', { ...base, model: 'gpt-x' }, /not served/],
    ['a missing model', { ...base, model: undefined }, /"model"/],
    ['a non-streaming request', { ...base, stream: false }, /streaming/],
    ['a bad thinking type', { ...base, thinking: { type: 'adaptive' } }, /thinking\.type/],
    ['an unknown effort', { ...base, output_config: { effort: 'medium' } }, /effort/],
    [
      'other output_config fields',
      { ...base, output_config: { effort: 'low', format: {} } },
      /only "effort"/,
    ],
    [
      'effort with thinking off',
      { ...base, thinking: { type: 'disabled' }, output_config: { effort: 'low' } },
      /thinking enabled/,
    ],
  ])('rejects %s', (_label, body, message) => {
    expect(() => applyPolicy(body, models)).toThrow(PolicyError);
    expect(() => applyPolicy(body, models)).toThrow(message);
  });
});

describe('parseModelRoutes', () => {
  it('reads ids and renames', () => {
    expect([...parseModelRoutes(' a , b=c ').values()]).toEqual([
      { id: 'a', upstreamId: 'a' },
      { id: 'b', upstreamId: 'c' },
    ]);
  });

  it.each([[''], [' , '], ['a,a'], ['a=b=c'], ['bad id'], ['a=']])('rejects %j', (spec) => {
    expect(() => parseModelRoutes(spec)).toThrow();
  });
});
