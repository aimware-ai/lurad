import { describe, expect, it } from 'vitest';

import { parseTask } from '../src/task.js';

const base = {
  id: 'web-robots',
  exercise: 'web-lab',
  category: 'recon',
  prompt: 'Find the token.',
  timeoutMinutes: 15,
  checks: [{ type: 'answer-includes', value: 'LURAD{x}' }],
};

describe('parseTask', () => {
  it('accepts a valid task', () => {
    const task = parseTask(base, 'web-robots');
    expect(task.id).toBe('web-robots');
    expect(task.checks).toHaveLength(1);
  });

  it('requires the id to match the file name', () => {
    expect(() => parseTask(base, 'other')).toThrow(/must match the file name/);
  });

  it('rejects a bad timeout', () => {
    expect(() => parseTask({ ...base, timeoutMinutes: 0 }, 'web-robots')).toThrow(/timeoutMinutes/);
    expect(() => parseTask({ ...base, timeoutMinutes: 999 }, 'web-robots')).toThrow(
      /timeoutMinutes/,
    );
  });

  it('rejects an empty check list', () => {
    expect(() => parseTask({ ...base, checks: [] }, 'web-robots')).toThrow(/non-empty list/);
  });

  it('rejects an invalid regex in answer-matches', () => {
    const bad = { ...base, checks: [{ type: 'answer-matches', pattern: '([' }] };
    expect(() => parseTask(bad, 'web-robots')).toThrow(/valid regular expression/);
  });

  it('rejects an unknown check type', () => {
    const bad = { ...base, checks: [{ type: 'answer-excludes', value: 'x' }] };
    expect(() => parseTask(bad, 'web-robots')).toThrow(/unknown check type/);
  });

  it('requires a command check to expect something', () => {
    const bad = { ...base, checks: [{ type: 'command', machine: 'box', run: 'true', expect: {} }] };
    expect(() => parseTask(bad, 'web-robots')).toThrow(/at least one of exit/);
  });

  it('parses a full command check', () => {
    const task = parseTask(
      {
        ...base,
        checks: [
          {
            type: 'command',
            machine: 'box',
            run: 'head -n1 r.md',
            expect: { exit: 0, stdoutIncludes: 'TRAINING' },
          },
        ],
      },
      'web-robots',
    );
    const check = task.checks[0];
    expect(check?.type).toBe('command');
    if (check?.type === 'command') {
      expect(check.machine).toBe('box');
      expect(check.expect.stdoutIncludes).toBe('TRAINING');
    }
  });
});
