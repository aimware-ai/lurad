/**
 * Aggregates run records into per-arm and per-category pass counts, applies the Phase 3 gate
 * rule, and renders a Markdown summary. The gate (decision 0008): Lurad's total passes exceed the
 * baseline's, and Lurad loses no category outright (its pass count in each category is at least
 * the baseline's).
 */
import type { RunRecord } from './runner.js';

export interface CategoryTally {
  readonly category: string;
  readonly passes: number;
  readonly runs: number;
}

export interface ArmSummary {
  readonly arm: string;
  readonly passes: number;
  readonly runs: number;
  readonly byCategory: readonly CategoryTally[];
  /** Tasks that passed at least once, out of all tasks. */
  readonly tasksEverPassed: number;
  readonly taskCount: number;
}

export interface Gate {
  readonly luradPasses: number;
  readonly baselinePasses: number;
  readonly totalRule: boolean;
  readonly categoryRule: boolean;
  readonly lostCategories: readonly string[];
  readonly passed: boolean;
}

function tally(records: readonly RunRecord[]): ArmSummary[] {
  const byArm = new Map<string, RunRecord[]>();
  for (const record of records) {
    byArm.set(record.arm, [...(byArm.get(record.arm) ?? []), record]);
  }
  return [...byArm.entries()].map(([arm, armRecords]) => {
    const categories = new Map<string, { passes: number; runs: number }>();
    const taskPassed = new Map<string, boolean>();
    for (const record of armRecords) {
      const cat = categories.get(record.category) ?? { passes: 0, runs: 0 };
      cat.runs += 1;
      if (record.passed) cat.passes += 1;
      categories.set(record.category, cat);
      taskPassed.set(record.task, (taskPassed.get(record.task) ?? false) || record.passed);
    }
    return {
      arm,
      passes: armRecords.filter((record) => record.passed).length,
      runs: armRecords.length,
      byCategory: [...categories.entries()]
        .map(([category, counts]) => ({ category, ...counts }))
        .sort((a, b) => a.category.localeCompare(b.category)),
      tasksEverPassed: [...taskPassed.values()].filter(Boolean).length,
      taskCount: taskPassed.size,
    };
  });
}

/** Apply the gate rule between the `lurad` and `dsh` arms. */
export function gate(summaries: readonly ArmSummary[]): Gate | undefined {
  const lurad = summaries.find((summary) => summary.arm === 'lurad');
  const baseline = summaries.find((summary) => summary.arm === 'dsh');
  if (lurad === undefined || baseline === undefined) return undefined;
  const baselineByCat = new Map(baseline.byCategory.map((cat) => [cat.category, cat.passes]));
  const lost: string[] = [];
  for (const cat of lurad.byCategory) {
    if (cat.passes < (baselineByCat.get(cat.category) ?? 0)) lost.push(cat.category);
  }
  const totalRule = lurad.passes > baseline.passes;
  const categoryRule = lost.length === 0;
  return {
    luradPasses: lurad.passes,
    baselinePasses: baseline.passes,
    totalRule,
    categoryRule,
    lostCategories: lost,
    passed: totalRule && categoryRule,
  };
}

export interface Report {
  readonly summaries: readonly ArmSummary[];
  readonly gate: Gate | undefined;
}

export function buildReport(records: readonly RunRecord[]): Report {
  const summaries = tally(records);
  return { summaries, gate: gate(summaries) };
}

function row(cells: readonly string[]): string {
  return `| ${cells.join(' | ')} |`;
}

/** Render a Markdown summary of a report. */
export function renderMarkdown(report: Report, meta: { date: string; repeats: number }): string {
  const lines: string[] = [];
  lines.push(`# Eval results — ${meta.date}`, '');
  lines.push(`Each task run ${String(meta.repeats)} time(s).`, '');
  const categories = [
    ...new Set(
      report.summaries.flatMap((summary) => summary.byCategory.map((cat) => cat.category)),
    ),
  ].sort();

  lines.push('## Totals', '');
  lines.push(row(['Arm', 'Passes', 'Runs', 'Tasks ever passed']));
  lines.push(row(['---', '---', '---', '---']));
  for (const summary of report.summaries) {
    lines.push(
      row([
        summary.arm,
        String(summary.passes),
        String(summary.runs),
        `${String(summary.tasksEverPassed)}/${String(summary.taskCount)}`,
      ]),
    );
  }
  lines.push('');

  lines.push('## Passes by category', '');
  lines.push(row(['Arm', ...categories]));
  lines.push(row(['---', ...categories.map(() => '---')]));
  for (const summary of report.summaries) {
    const byCat = new Map(summary.byCategory.map((cat) => [cat.category, cat]));
    lines.push(
      row([
        summary.arm,
        ...categories.map((category) => {
          const cat = byCat.get(category);
          return cat ? `${String(cat.passes)}/${String(cat.runs)}` : '—';
        }),
      ]),
    );
  }
  lines.push('');

  if (report.gate !== undefined) {
    const g = report.gate;
    lines.push('## Gate', '');
    lines.push(
      `- Total: Lurad ${String(g.luradPasses)} vs baseline ${String(g.baselinePasses)} — ${g.totalRule ? 'pass' : 'fail'}`,
    );
    lines.push(
      `- No category lost: ${g.categoryRule ? 'pass' : `fail (${g.lostCategories.join(', ')})`}`,
    );
    lines.push('', `**Gate ${g.passed ? 'PASSED' : 'NOT passed'}.**`, '');
  }
  return `${lines.join('\n')}\n`;
}
