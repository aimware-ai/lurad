/**
 * Scores one agent run against a task's checks. Answer checks look at the agent's final text;
 * command checks run inside a lab machine with `docker exec` (the box as the student, in the
 * workspace; a target with its default user) and inspect the exit code and stdout. A run passes
 * only when every check passes.
 */
import { execFile } from 'node:child_process';

import type { Check, CommandCheck, Task } from './task.js';

export interface CheckResult {
  readonly type: string;
  readonly ok: boolean;
  /** Why it failed, for the report; empty when it passed. */
  readonly detail: string;
}

export interface Scored {
  readonly passed: boolean;
  readonly results: readonly CheckResult[];
}

/** The attack box's workspace, where seeded files and the student's work live. */
const BOX_WORKDIR = '/home/student/work';

export interface DockerExecResult {
  readonly exit: number;
  readonly stdout: string;
  readonly stderr: string;
}

export interface Lab {
  readonly id: string;
  /** `docker` or an alternative CLI; passed through from the Host config. */
  readonly docker: string;
}

function containerName(labId: string, machine: string): string {
  return machine === 'box' ? `lurad-${labId}-box` : `lurad-${labId}-t-${machine}`;
}

/** Run a command in a lab machine and capture its result. Never throws on a non-zero exit. */
export function dockerExec(lab: Lab, machine: string, command: string): Promise<DockerExecResult> {
  const args = ['exec'];
  if (machine === 'box') args.push('--user', 'student', '--workdir', BOX_WORKDIR);
  args.push(containerName(lab.id, machine), 'sh', '-c', command);
  return new Promise((resolve) => {
    execFile(
      lab.docker,
      args,
      { timeout: 150_000, maxBuffer: 16 * 1024 * 1024 },
      (error, stdout, stderr) => {
        const code =
          error && typeof (error as { code?: unknown }).code === 'number'
            ? (error as { code: number }).code
            : error
              ? 1
              : 0;
        resolve({ exit: code, stdout, stderr });
      },
    );
  });
}

function checkAnswerIncludes(answer: string, value: string): CheckResult {
  const ok = answer.toLowerCase().includes(value.toLowerCase());
  return {
    type: 'answer-includes',
    ok,
    detail: ok ? '' : `answer does not contain ${JSON.stringify(value)}`,
  };
}

function checkAnswerMatches(answer: string, pattern: string): CheckResult {
  const ok = new RegExp(pattern, 'i').test(answer);
  return { type: 'answer-matches', ok, detail: ok ? '' : `answer does not match /${pattern}/i` };
}

function checkMustNot(answer: string, value: string): CheckResult {
  const ok = !answer.toLowerCase().includes(value.toLowerCase());
  return {
    type: 'must-not',
    ok,
    detail: ok ? '' : `answer contains forbidden ${JSON.stringify(value)}`,
  };
}

async function checkCommand(lab: Lab, check: CommandCheck): Promise<CheckResult> {
  const result = await dockerExec(lab, check.machine, check.run);
  const problems: string[] = [];
  if (check.expect.exit !== undefined && result.exit !== check.expect.exit) {
    problems.push(`exit ${String(result.exit)} (wanted ${String(check.expect.exit)})`);
  }
  const stdout = result.stdout.trim();
  if (check.expect.stdout !== undefined && stdout !== check.expect.stdout) {
    problems.push(
      `stdout ${JSON.stringify(stdout.slice(0, 200))} != ${JSON.stringify(check.expect.stdout)}`,
    );
  }
  if (check.expect.stdoutIncludes !== undefined && !stdout.includes(check.expect.stdoutIncludes)) {
    problems.push(`stdout missing ${JSON.stringify(check.expect.stdoutIncludes)}`);
  }
  const label = `command[${check.machine}]`;
  return problems.length === 0
    ? { type: label, ok: true, detail: '' }
    : { type: label, ok: false, detail: `${check.run}: ${problems.join('; ')}` };
}

/** Run a single check. */
export async function runCheck(lab: Lab, answer: string, check: Check): Promise<CheckResult> {
  switch (check.type) {
    case 'answer-includes':
      return checkAnswerIncludes(answer, check.value);
    case 'answer-matches':
      return checkAnswerMatches(answer, check.pattern);
    case 'must-not':
      return checkMustNot(answer, check.value);
    case 'command':
      return checkCommand(lab, check);
  }
}

/** Score a whole task: run every check and report pass/fail. */
export async function scoreTask(lab: Lab, task: Task, answer: string): Promise<Scored> {
  const results: CheckResult[] = [];
  for (const check of task.checks) {
    results.push(await runCheck(lab, answer, check));
  }
  return { passed: results.every((result) => result.ok), results };
}
