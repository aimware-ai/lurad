import { describe, expect, it } from 'vitest';

import { buildReport } from '../src/report.js';
import type { RunRecord } from '../src/runner.js';

function record(
  arm: string,
  task: string,
  category: string,
  repeat: number,
  passed: boolean,
): RunRecord {
  return {
    arm,
    task,
    category,
    repeat,
    passed,
    outcome: passed ? 'completed' : 'failed',
    toolCalls: 3,
    durationMs: 1000,
    answer: '',
    checks: [],
  };
}

describe('buildReport and gate', () => {
  it('tallies passes per arm and category', () => {
    const records = [
      record('lurad', 't1', 'recon', 1, true),
      record('lurad', 't1', 'recon', 2, true),
      record('dsh', 't1', 'recon', 1, true),
      record('dsh', 't1', 'recon', 2, false),
    ];
    const report = buildReport(records);
    const lurad = report.summaries.find((s) => s.arm === 'lurad');
    expect(lurad?.passes).toBe(2);
    expect(lurad?.byCategory[0]).toEqual({ category: 'recon', passes: 2, runs: 2 });
  });

  it('passes the gate when Lurad leads overall and loses no category', () => {
    const records = [
      record('lurad', 't1', 'recon', 1, true),
      record('lurad', 't2', 'web', 1, true),
      record('dsh', 't1', 'recon', 1, true),
      record('dsh', 't2', 'web', 1, false),
    ];
    const gate = buildReport(records).gate;
    expect(gate?.passed).toBe(true);
    expect(gate?.totalRule).toBe(true);
    expect(gate?.categoryRule).toBe(true);
  });

  it('fails the gate when Lurad loses a category even if the total leads', () => {
    const records = [
      record('lurad', 't1', 'recon', 1, true),
      record('lurad', 't2', 'web', 1, true),
      record('lurad', 't3', 'web', 1, true),
      record('dsh', 't1', 'recon', 1, true),
      record('dsh', 't1', 'recon', 2, true),
      record('dsh', 't2', 'web', 1, false),
    ];
    const gate = buildReport(records).gate;
    expect(gate?.totalRule).toBe(true);
    expect(gate?.categoryRule).toBe(false);
    expect(gate?.lostCategories).toContain('recon');
    expect(gate?.passed).toBe(false);
  });

  it('has no gate without both arms', () => {
    expect(buildReport([record('lurad', 't1', 'recon', 1, true)]).gate).toBeUndefined();
  });
});
