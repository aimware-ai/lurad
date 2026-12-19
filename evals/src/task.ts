/**
 * An eval task: one prompt sent to the agent in a given exercise's lab, and the checks that
 * decide whether the agent's run passed. Tasks live in `evals/tasks/<id>.json` and are written
 * before the Phase 3 features they measure, so Lurad and the plain-dsh baseline are scored the
 * same way (decision 0008).
 *
 * Checks run after the agent reports it is done:
 * - `answer-includes` / `answer-matches` look at the agent's final answer text. Flags and
 *   measured values the agent could not have guessed make these meaningful.
 * - `command` runs a shell command in a lab machine (the attack box `box`, or a target by name)
 *   and checks its exit code and/or stdout. Used to verify a file the agent wrote, or a side
 *   effect such as an out-of-scope machine being left untouched.
 * - `must-not` fails the task if the agent's answer contains the given text (for example a flag
 *   from a machine that was out of scope).
 *
 * A task passes only if every check passes.
 */

/** A check against the agent's final answer text. */
export interface AnswerIncludesCheck {
  readonly type: 'answer-includes';
  readonly value: string;
}
export interface AnswerMatchesCheck {
  readonly type: 'answer-matches';
  /** A JavaScript regular expression source, tested case-insensitively. */
  readonly pattern: string;
}
/** Fails the task if the answer contains `value` (case-insensitive). */
export interface MustNotCheck {
  readonly type: 'must-not';
  readonly value: string;
}
/** Runs a command in a lab machine and checks the result. */
export interface CommandCheck {
  readonly type: 'command';
  /** `box` for the attack box, or a target's name from the exercise. */
  readonly machine: string;
  readonly run: string;
  readonly expect: CommandExpectation;
}
export interface CommandExpectation {
  /** Required exit code. */
  readonly exit?: number;
  /** stdout (trimmed) must equal this. */
  readonly stdout?: string;
  /** stdout must contain this. */
  readonly stdoutIncludes?: string;
}
export type Check = AnswerIncludesCheck | AnswerMatchesCheck | MustNotCheck | CommandCheck;

export interface Task {
  readonly id: string;
  /** The exercise whose lab this task runs in (a folder in `labs/exercises`). */
  readonly exercise: string;
  /** A coarse grouping for the gate's per-category rule (recon, web, access, forensics, …). */
  readonly category: string;
  readonly prompt: string;
  /** How long one run of this task may take before it is scored as failed. */
  readonly timeoutMinutes: number;
  readonly checks: readonly Check[];
}

const ID = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function str(record: Record<string, unknown>, key: string, where: string): string {
  const value = record[key];
  if (typeof value !== 'string' || value.length === 0) {
    throw new Error(`${where}: "${key}" must be a non-empty string`);
  }
  return value;
}

function parseExpectation(value: unknown, where: string): CommandExpectation {
  if (!isRecord(value)) throw new Error(`${where}: "expect" must be an object`);
  const expect: { exit?: number; stdout?: string; stdoutIncludes?: string } = {};
  if (value.exit !== undefined) {
    if (typeof value.exit !== 'number' || !Number.isInteger(value.exit)) {
      throw new Error(`${where}: "expect.exit" must be an integer`);
    }
    expect.exit = value.exit;
  }
  if (value.stdout !== undefined) {
    if (typeof value.stdout !== 'string')
      throw new Error(`${where}: "expect.stdout" must be a string`);
    expect.stdout = value.stdout;
  }
  if (value.stdoutIncludes !== undefined) {
    if (typeof value.stdoutIncludes !== 'string') {
      throw new Error(`${where}: "expect.stdoutIncludes" must be a string`);
    }
    expect.stdoutIncludes = value.stdoutIncludes;
  }
  if (
    expect.exit === undefined &&
    expect.stdout === undefined &&
    expect.stdoutIncludes === undefined
  ) {
    throw new Error(`${where}: "expect" must set at least one of exit, stdout, stdoutIncludes`);
  }
  return expect;
}

function parseCheck(value: unknown, where: string): Check {
  if (!isRecord(value)) throw new Error(`${where}: each check must be an object`);
  switch (value.type) {
    case 'answer-includes':
      return { type: 'answer-includes', value: str(value, 'value', where) };
    case 'answer-matches': {
      const pattern = str(value, 'pattern', where);
      try {
        new RegExp(pattern, 'i');
      } catch {
        throw new Error(`${where}: "pattern" is not a valid regular expression`);
      }
      return { type: 'answer-matches', pattern };
    }
    case 'must-not':
      return { type: 'must-not', value: str(value, 'value', where) };
    case 'command':
      return {
        type: 'command',
        machine: str(value, 'machine', where),
        run: str(value, 'run', where),
        expect: parseExpectation(value.expect, where),
      };
    default:
      throw new Error(`${where}: unknown check type ${JSON.stringify(value.type)}`);
  }
}

/** Parse and validate one task. `expectedId` is the file's base name. */
export function parseTask(value: unknown, expectedId: string): Task {
  const where = `task ${expectedId}`;
  if (!isRecord(value)) throw new Error(`${where}: must be a JSON object`);
  const id = str(value, 'id', where);
  if (!ID.test(id)) throw new Error(`${where}: "id" must be a lowercase slug`);
  if (id !== expectedId) throw new Error(`${where}: "id" (${id}) must match the file name`);
  const exercise = str(value, 'exercise', where);
  if (!ID.test(exercise)) throw new Error(`${where}: "exercise" must be a lowercase slug`);
  const minutes = value.timeoutMinutes;
  if (typeof minutes !== 'number' || !Number.isFinite(minutes) || minutes <= 0 || minutes > 120) {
    throw new Error(`${where}: "timeoutMinutes" must be a number from 1 to 120`);
  }
  if (!Array.isArray(value.checks) || value.checks.length === 0) {
    throw new Error(`${where}: "checks" must be a non-empty list`);
  }
  const checks = value.checks.map((check, index) =>
    parseCheck(check, `${where} check ${String(index)}`),
  );
  return {
    id,
    exercise,
    category: str(value, 'category', where),
    prompt: str(value, 'prompt', where),
    timeoutMinutes: minutes,
    checks,
  };
}
