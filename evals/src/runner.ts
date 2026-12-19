/**
 * Runs an arm (Lurad, or the plain-dsh baseline) over every task, a set number of times each, in
 * one Host process. Each run gets a fresh lab so tasks never see each other's changes. One run's
 * record holds its outcome, the agent's answer, the per-check results and timings.
 */
import { HostSession } from './host-session.js';
import type { HostSessionOptions } from './host-session.js';
import { scoreTask } from './checks.js';
import type { Lab } from './checks.js';
import type { Task } from './task.js';

export interface Arm {
  /** `lurad` or `dsh`. */
  readonly id: string;
  /** Extra environment layered onto the base Host env (e.g. the baseline profile selector). */
  readonly env: NodeJS.ProcessEnv;
}

export interface RunRecord {
  readonly arm: string;
  readonly task: string;
  readonly category: string;
  readonly repeat: number;
  readonly passed: boolean;
  readonly outcome: string;
  readonly toolCalls: number;
  readonly durationMs: number;
  readonly answer: string;
  readonly checks: readonly {
    readonly type: string;
    readonly ok: boolean;
    readonly detail: string;
  }[];
  /** Set when the run could not be scored (lab failed to start, Host error, …). */
  readonly error?: string;
}

export interface RunnerOptions {
  readonly arm: Arm;
  readonly tasks: readonly Task[];
  readonly repeats: number;
  readonly docker: string;
  /** Base Host session options; `env` is merged with the arm's env per session. */
  readonly session: Omit<HostSessionOptions, 'env'> & { readonly env: NodeJS.ProcessEnv };
  readonly onProgress?: (record: RunRecord) => void;
  readonly onLog?: (line: string) => void;
}

/** Run one arm over all tasks × repeats. Returns every run's record. */
export async function runArm(options: RunnerOptions): Promise<RunRecord[]> {
  const records: RunRecord[] = [];
  const env = { ...options.session.env, ...options.arm.env };
  const session = await HostSession.start({
    ...options.session,
    env,
    ...(options.onLog ? { onLog: options.onLog } : {}),
  });
  try {
    for (const task of options.tasks) {
      for (let repeat = 1; repeat <= options.repeats; repeat++) {
        const record = await runOne(session, options, task, repeat);
        records.push(record);
        options.onProgress?.(record);
      }
    }
  } finally {
    await session.close();
  }
  return records;
}

async function runOne(
  session: HostSession,
  options: RunnerOptions,
  task: Task,
  repeat: number,
): Promise<RunRecord> {
  const started = Date.now();
  const base = { arm: options.arm.id, task: task.id, category: task.category, repeat };
  let lab: Lab | undefined;
  try {
    const summary = await session.startLab(task.exercise);
    lab = { id: summary.id, docker: options.docker };
    const run = await session.runPrompt(task.prompt, task.timeoutMinutes * 60_000);
    const scored = await scoreTask(lab, task, run.answer);
    return {
      ...base,
      passed: scored.passed && run.outcome === 'completed',
      outcome: run.outcome,
      toolCalls: run.toolCalls,
      durationMs: Date.now() - started,
      answer: run.answer,
      checks: scored.results,
    };
  } catch (error) {
    return {
      ...base,
      passed: false,
      outcome: 'error',
      toolCalls: 0,
      durationMs: Date.now() - started,
      answer: '',
      checks: [],
      error: error instanceof Error ? error.message : String(error),
    };
  } finally {
    await session.deleteLab().catch(() => undefined);
  }
}
