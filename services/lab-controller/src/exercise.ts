/**
 * Exercise definitions: `labs/exercises/<id>/exercise.json`.
 *
 * An exercise names its attack-box image and its targets (images from `labs/images`), and its
 * scope: the target hosts and ports the agent may touch. Phase 2's Docker backend enforces the
 * boundary with the lab's own network (only the targets are reachable); the policy plugin
 * reads `scope` for per-port decisions.
 */
import { readdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';

import { LAB_ID_PATTERN } from '@lurad/protocol';
import type { ExerciseSummary } from '@lurad/protocol';

export interface ExerciseTarget {
  readonly name: string;
  readonly image: string;
}

export interface ScopeEntry {
  readonly host: string;
  readonly ports: readonly number[];
}

export interface Exercise extends ExerciseSummary {
  readonly attackBox: { readonly image: string };
  readonly targets: readonly ExerciseTarget[];
  readonly scope: readonly ScopeEntry[];
}

/** The attack box's machine name; no target may use it. */
export const ATTACK_BOX_NAME = 'box';

const MAX_TARGETS = 16;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function fail(where: string, problem: string): never {
  throw new TypeError(`exercise ${where}: ${problem}`);
}

function text(record: Record<string, unknown>, key: string, where: string, max: number): string {
  const value = record[key];
  if (typeof value !== 'string' || value.trim().length === 0 || value.length > max) {
    fail(where, `"${key}" must be a non-empty string of at most ${String(max)} characters`);
  }
  return value;
}

function name(record: Record<string, unknown>, key: string, where: string): string {
  const value = record[key];
  if (typeof value !== 'string' || !LAB_ID_PATTERN.test(value)) {
    fail(where, `"${key}" must be lowercase letters, digits and inner hyphens`);
  }
  return value;
}

/** Validate an exercise definition read from `<id>/exercise.json`. */
export function parseExercise(value: unknown, expectedId: string): Exercise {
  const where = `"${expectedId}"`;
  if (!isRecord(value)) fail(where, 'definition is not an object');
  const id = name(value, 'id', where);
  if (id !== expectedId) fail(where, `"id" is "${id}" but the folder is "${expectedId}"`);

  const { attackBox, targets, scope } = value;
  if (!isRecord(attackBox)) fail(where, '"attackBox" must be an object');
  if (!Array.isArray(targets) || targets.length === 0 || targets.length > MAX_TARGETS) {
    fail(where, `"targets" must list 1 to ${String(MAX_TARGETS)} targets`);
  }
  const parsedTargets = targets.map((target: unknown, index): ExerciseTarget => {
    const at = `${where} target ${String(index)}`;
    if (!isRecord(target)) fail(at, 'must be an object');
    const targetName = name(target, 'name', at);
    if (targetName === ATTACK_BOX_NAME) fail(at, `"${ATTACK_BOX_NAME}" is the attack box's name`);
    return { name: targetName, image: name(target, 'image', at) };
  });
  const names = new Set(parsedTargets.map((target) => target.name));
  if (names.size !== parsedTargets.length) fail(where, 'target names must be unique');

  if (!Array.isArray(scope)) fail(where, '"scope" must be a list');
  const parsedScope = scope.map((entry: unknown, index): ScopeEntry => {
    const at = `${where} scope ${String(index)}`;
    if (!isRecord(entry)) fail(at, 'must be an object');
    const host = name(entry, 'host', at);
    if (!names.has(host)) fail(at, `"${host}" is not one of the exercise's targets`);
    const { ports } = entry;
    if (
      !Array.isArray(ports) ||
      ports.length === 0 ||
      !ports.every(
        (port): port is number =>
          Number.isInteger(port) && (port as number) >= 1 && (port as number) <= 65535,
      )
    ) {
      fail(at, '"ports" must list TCP ports from 1 to 65535');
    }
    return { host, ports: [...ports] };
  });

  return {
    id,
    title: text(value, 'title', where, 120),
    summary: text(value, 'summary', where, 2000),
    attackBox: { image: name(attackBox, 'image', `${where} attackBox`) },
    targets: parsedTargets,
    scope: parsedScope,
  };
}

/** The exercises under one folder, read fresh on every call so edits apply without a restart. */
export class ExerciseCatalog {
  readonly #root: string;

  constructor(exercisesDir: string) {
    this.#root = exercisesDir;
  }

  async list(): Promise<Exercise[]> {
    const entries = await readdir(this.#root, { withFileTypes: true });
    const ids = entries
      .filter((entry) => entry.isDirectory() && LAB_ID_PATTERN.test(entry.name))
      .map((entry) => entry.name)
      .sort();
    const exercises: Exercise[] = [];
    for (const id of ids) {
      const exercise = await this.get(id);
      if (exercise !== undefined) exercises.push(exercise);
    }
    return exercises;
  }

  /** The exercise, or `undefined` when there is no such folder. Throws if it is malformed. */
  async get(id: string): Promise<Exercise | undefined> {
    if (!LAB_ID_PATTERN.test(id)) return undefined;
    let raw: string;
    try {
      raw = await readFile(join(this.#root, id, 'exercise.json'), 'utf8');
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return undefined;
      throw error;
    }
    return parseExercise(JSON.parse(raw) as unknown, id);
  }
}
