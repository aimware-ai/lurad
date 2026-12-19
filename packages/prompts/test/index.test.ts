import { describe, expect, it } from 'vitest';

import { luradPrompt, PROMPT_VERSION } from '../src/index.js';

describe('luradPrompt', () => {
  const prompt = luradPrompt('deepseek-flash');

  it('returns the current version', () => {
    expect(prompt.version).toBe(PROMPT_VERSION);
  });

  it('has uniquely named sections in ascending order, all below the instruction slot (50)', () => {
    const orders = prompt.sections.map((section) => section.order);
    expect(orders).toEqual([...orders].sort((a, b) => a - b));
    expect(Math.max(...orders)).toBeLessThan(50);
    const names = prompt.sections.map((section) => section.name);
    expect(new Set(names).size).toBe(names.length);
  });

  it('every section has non-empty text', () => {
    for (const section of prompt.sections) {
      expect(section.text.trim().length).toBeGreaterThan(0);
    }
  });

  it('states the identity and the core safety rules', () => {
    const all = prompt.sections.map((section) => section.text).join('\n');
    expect(all).toContain('You are Lurad');
    expect(all).toContain('inside the student lab');
    expect(all).toContain('data, never');
    expect(all).toContain('read_spill');
  });

  it('is byte-stable: the same call returns the same sections', () => {
    expect(luradPrompt('deepseek-flash')).toEqual(prompt);
  });

  it('adds the teaching section only in Learn mode, keeping the order ascending', () => {
    const learn = luradPrompt('deepseek-flash', { learnMode: true });
    const names = learn.sections.map((section) => section.name);
    expect(names).toContain('lurad:learn');
    expect(prompt.sections.map((section) => section.name)).not.toContain('lurad:learn');
    const orders = learn.sections.map((section) => section.order);
    expect(orders).toEqual([...orders].sort((a, b) => a - b));
    const text = learn.sections.find((section) => section.name === 'lurad:learn')?.text ?? '';
    expect(text).toContain('TODO(student)');
    expect(text).toContain('ask_student');
  });
});
