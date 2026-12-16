#!/usr/bin/env node
// Secret scan for Lurad. Runs gitleaks from PATH when installed, otherwise the pinned
// official container image. Fails closed: if neither is available, the commit is blocked.
//
//   node scripts/gitleaks.mjs staged   scan staged changes (pre-commit hook)
//   node scripts/gitleaks.mjs git      scan the full git history (pnpm secrets, CI)

import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const GITLEAKS_VERSION = '8.30.1';
const IMAGE = `ghcr.io/gitleaks/gitleaks:v${GITLEAKS_VERSION}`;

const mode = process.argv[2];
if (mode !== 'staged' && mode !== 'git') {
  process.stderr.write('usage: node scripts/gitleaks.mjs <staged|git>\n');
  process.exit(2);
}

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const scanArgs = (source) => [
  'git',
  '--redact',
  '--no-banner',
  '--verbose',
  ...(mode === 'staged' ? ['--pre-commit', '--staged'] : []),
  source,
];

function available(command, args) {
  const probe = spawnSync(command, args, { stdio: 'ignore' });
  return probe.error === undefined && probe.status === 0;
}

function run(command, args) {
  const result = spawnSync(command, args, { stdio: 'inherit', cwd: repoRoot });
  if (result.error) {
    process.stderr.write(`gitleaks: failed to start ${command}: ${result.error.message}\n`);
    process.exit(1);
  }
  process.exit(result.status ?? 1);
}

if (available('gitleaks', ['version'])) {
  run('gitleaks', scanArgs(repoRoot));
} else if (available('docker', ['info'])) {
  run('docker', [
    'run',
    '--rm',
    // The mounted repo is owned by another user inside the container; let git read it.
    '-e',
    'GIT_CONFIG_COUNT=1',
    '-e',
    'GIT_CONFIG_KEY_0=safe.directory',
    '-e',
    'GIT_CONFIG_VALUE_0=*',
    '-v',
    `${repoRoot}:/repo`,
    IMAGE,
    ...scanArgs('/repo'),
  ]);
} else {
  process.stderr.write(
    `gitleaks: neither gitleaks ${GITLEAKS_VERSION} nor a running Docker engine was found.\n` +
      'Install gitleaks (https://github.com/gitleaks/gitleaks) or start Docker, then retry.\n',
  );
  process.exit(1);
}
