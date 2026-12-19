#!/usr/bin/env node
/**
 * `lurad-evals`: run the Phase 3 eval gate. Builds the arms (Lurad, and the plain-dsh baseline),
 * runs every task a set number of times each, scores them, and writes raw records plus a Markdown
 * summary under `evals/results/`.
 *
 * Because a full run spends real money on the model, the runner prints an estimate and does
 * nothing more unless `--yes` is given (decision 0008). Point it at the model with a `.env` that
 * holds `DEEPSEEK_API_KEY`, the same file the Host reads.
 *
 * Usage:
 *   lurad-evals [--arm lurad,dsh] [--repeats 3] [--filter <substr>] [--yes]
 *               [--tasks-dir DIR] [--results-dir DIR] [--env-file FILE]
 */
import { randomBytes } from 'node:crypto';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { createLogger } from '@lurad/log';

import { loadTasks } from './catalog.js';
import { buildReport, renderMarkdown } from './report.js';
import { runArm } from './runner.js';
import type { Arm, RunRecord } from './runner.js';
import type { Task } from './task.js';

/** Rough per-run cost on deepseek-flash, from decision 0008's ~$5 per 120-run gate. */
const COST_PER_RUN_USD = 5 / 120;

const log = createLogger('evals');

interface Options {
  arms: readonly string[];
  repeats: number;
  filter: string | undefined;
  yes: boolean;
  tasksDir: string;
  resultsDir: string;
  envFile: string;
}

/** Find the repo root by walking up until `pnpm-workspace.yaml` is found. */
function findRepoRoot(): string {
  let dir = dirname(fileURLToPath(import.meta.url));
  for (let i = 0; i < 8; i++) {
    if (existsSync(join(dir, 'pnpm-workspace.yaml'))) return dir;
    dir = dirname(dir);
  }
  throw new Error('could not locate the repo root (pnpm-workspace.yaml)');
}

function parseArgs(argv: readonly string[], repoRoot: string): Options {
  const options: Options = {
    arms: ['lurad', 'dsh'],
    repeats: 3,
    filter: undefined,
    yes: false,
    tasksDir: join(repoRoot, 'evals', 'tasks'),
    resultsDir: join(repoRoot, 'evals', 'results'),
    envFile: join(repoRoot, '.env'),
  };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    const next = (): string => {
      const value = argv[++i];
      if (value === undefined) throw new Error(`${String(arg)} needs a value`);
      return value;
    };
    switch (arg) {
      case '--arm':
        options.arms = next()
          .split(',')
          .map((part) => part.trim())
          .filter((part) => part.length > 0);
        break;
      case '--repeats':
        options.repeats = Number(next());
        if (!Number.isInteger(options.repeats) || options.repeats < 1) {
          throw new Error('--repeats must be a positive integer');
        }
        break;
      case '--filter':
        options.filter = next();
        break;
      case '--yes':
        options.yes = true;
        break;
      case '--tasks-dir':
        options.tasksDir = resolve(next());
        break;
      case '--results-dir':
        options.resultsDir = resolve(next());
        break;
      case '--env-file':
        options.envFile = resolve(next());
        break;
      default:
        throw new Error(`unknown argument ${String(arg)}`);
    }
  }
  for (const arm of options.arms) {
    if (arm !== 'lurad' && arm !== 'dsh')
      throw new Error(`unknown arm "${arm}" (use lurad or dsh)`);
  }
  return options;
}

/** The environment each Host inherits, minus the per-arm layer. */
function baseEnv(repoRoot: string, envFile: string, home: string): NodeJS.ProcessEnv {
  return {
    ...process.env,
    LURAD_HOME: home,
    LURAD_ENV_FILE: envFile,
    LURAD_LABS_DIR: join(repoRoot, 'labs'),
    LURAD_MODEL: process.env.LURAD_MODEL ?? 'deepseek-flash',
    LURAD_EFFORT: process.env.LURAD_EFFORT ?? 'high',
    LURAD_HOST_PORT: '0',
  };
}

function armEnv(arm: string): NodeJS.ProcessEnv {
  // The Host as shipped is the Lurad arm; the baseline arm selects dsh's own profile.
  return arm === 'dsh' ? { LURAD_AGENT_PROFILE: 'dsh-baseline' } : {};
}

function timestamp(): string {
  return new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
}

async function main(): Promise<void> {
  const repoRoot = findRepoRoot();
  const options = parseArgs(process.argv.slice(2), repoRoot);
  const hostEntry = join(repoRoot, 'services', 'host', 'dist', 'main.js');
  if (!existsSync(hostEntry)) {
    throw new Error(`the Host is not built: ${hostEntry} is missing. Run "pnpm build" first.`);
  }
  if (!existsSync(options.envFile)) {
    throw new Error(`no env file at ${options.envFile}; it must hold DEEPSEEK_API_KEY`);
  }

  const allTasks = await loadTasks(options.tasksDir);
  const tasks: Task[] = options.filter
    ? allTasks.filter((task) => task.id.includes(options.filter ?? ''))
    : allTasks;
  if (tasks.length === 0) throw new Error(`no tasks matched --filter ${String(options.filter)}`);

  const totalRuns = options.arms.length * tasks.length * options.repeats;
  const estimate = (totalRuns * COST_PER_RUN_USD).toFixed(2);
  process.stderr.write(
    `Plan: ${String(options.arms.length)} arm(s) [${options.arms.join(', ')}] × ` +
      `${String(tasks.length)} task(s) × ${String(options.repeats)} repeat(s) = ${String(totalRuns)} runs.\n` +
      `Rough model spend: ~$${estimate} on deepseek-flash.\n`,
  );
  if (!options.yes) {
    process.stderr.write('Re-run with --yes to start the runs and spend on the model.\n');
    return;
  }

  await mkdir(options.resultsDir, { recursive: true });
  // The Host's window token is an auth credential; use a CSPRNG, as the rest of the stack does.
  const token = `evals-${randomBytes(32).toString('base64url')}`;
  const home = await mkdtemp(join(tmpdir(), 'lurad-evals-'));
  const stamp = timestamp();
  const all: RunRecord[] = [];
  try {
    for (const armId of options.arms) {
      const arm: Arm = { id: armId, env: armEnv(armId) };
      log.info('running arm', { arm: armId, tasks: tasks.length, repeats: options.repeats });
      const records = await runArm({
        arm,
        tasks,
        repeats: options.repeats,
        docker: process.env.LURAD_DOCKER ?? 'docker',
        session: {
          hostEntry,
          token,
          env: baseEnv(repoRoot, options.envFile, home),
        },
        onProgress: (record) => {
          log.info('run', {
            arm: record.arm,
            task: record.task,
            repeat: record.repeat,
            passed: record.passed,
            outcome: record.outcome,
            ...(record.error !== undefined ? { error: record.error } : {}),
          });
        },
        onLog: () => undefined,
      });
      all.push(...records);
      const armFile = join(options.resultsDir, `${stamp}-${armId}.json`);
      await writeFile(armFile, `${JSON.stringify(records, null, 2)}\n`);
    }
  } finally {
    await rm(home, { recursive: true, force: true }).catch(() => undefined);
  }

  const report = buildReport(all);
  const markdown = renderMarkdown(report, { date: stamp, repeats: options.repeats });
  const summaryFile = join(options.resultsDir, `${stamp}-summary.md`);
  await writeFile(summaryFile, markdown);
  process.stderr.write(markdown);
  process.stderr.write(`\nWrote ${summaryFile}\n`);
  if (report.gate !== undefined && !report.gate.passed) process.exitCode = 2;
}

main().catch((error: unknown) => {
  log.error('eval run failed', { error: error instanceof Error ? error.message : String(error) });
  process.exitCode = 1;
});
