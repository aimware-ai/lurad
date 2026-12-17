#!/usr/bin/env node
// Prepare vendor/dsh for the Lurad Host: install its own workspace (its pinned pnpm and
// lockfile), build the exec-host daemon bundle that dsh copies into the student's lab, and on
// Linux and macOS build the small flock addon dsh's session store locks its files with (needs a
// C compiler, `cc`; on Windows the step does nothing). The Host runs dsh from source, so
// nothing else needs building.
//
//   pnpm dsh:prepare

import { spawnSync } from 'node:child_process';
import { existsSync, statSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const dsh = path.join(repoRoot, 'vendor', 'dsh');
const execHost = path.join(dsh, 'packages', 'experimental', 'exec-host');
const daemon = path.join(execHost, 'lib', 'daemon.js');

// Run pnpm the way it ran us when it did; otherwise from PATH (a .cmd shim on Windows, which
// needs cmd.exe). Every argument here is a fixed string.
const execPath = process.env.npm_execpath ?? '';
const [command, prefix] = /\.[cm]?js$/.test(execPath)
  ? [process.execPath, [execPath]]
  : process.platform === 'win32'
    ? ['cmd.exe', ['/d', '/s', '/c', 'pnpm']]
    : ['pnpm', []];

function step(title, args, cwd) {
  process.stderr.write(`dsh:prepare: ${title}\n`);
  const result = spawnSync(command, [...prefix, ...args], { cwd, stdio: 'inherit' });
  if (result.error !== undefined) {
    process.stderr.write(`dsh:prepare: could not run pnpm: ${result.error.message}\n`);
    process.exit(1);
  }
  if (result.status !== 0) {
    process.stderr.write(`dsh:prepare: "${title}" failed (exit ${String(result.status)})\n`);
    process.exit(result.status ?? 1);
  }
}

if (!existsSync(path.join(dsh, 'package.json'))) {
  process.stderr.write(`dsh:prepare: ${dsh} is missing; is the checkout complete?\n`);
  process.exit(1);
}

step('install vendor/dsh from its lockfile', ['install', '--frozen-lockfile'], dsh);
step('build the flock addon for this platform', ['run', 'build:native-system'], dsh);
step(
  'compile the exec-host package and its references',
  ['exec', 'tsc-compat', '-b', 'packages/experimental/exec-host/tsconfig.json'],
  dsh,
);
step('bundle the exec-host daemon', ['exec', 'tsdown', '--config-loader', 'native'], execHost);

if (!existsSync(daemon) || statSync(daemon).size === 0) {
  process.stderr.write(`dsh:prepare: the daemon bundle was not written to ${daemon}\n`);
  process.exit(1);
}
process.stderr.write(`dsh:prepare: done (${path.relative(repoRoot, daemon)})\n`);
