// Phase 1 exit check: the vendored DeepSeek Harness sends no telemetry and uploads no logs.
//
// Runs vendor/dsh from source (`--profile headless`) on a scratch workspace against a local
// mock of DeepSeek's Messages API. Every other route out goes through a capture proxy that
// refuses and records it. No telemetry switch or environment variable is set: the test proves
// the code paths are gone, not turned off.
//
// Needs vendor/dsh dependencies installed and its native addon built:
//   pnpm --dir vendor/dsh install --frozen-lockfile && pnpm --dir vendor/dsh run build:native-system
// LURAD_DSH_ROOT overrides the dsh location (used to test a copy elsewhere).

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import {
  existsSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
  mkdirSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import {
  FINAL_TEXT,
  findTelemetry,
  startCaptureProxy,
  startModelServer,
} from './egress-capture.mjs';

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const dshRoot = path.resolve(process.env.LURAD_DSH_ROOT ?? path.join(repoRoot, 'vendor', 'dsh'));
const RUN_TIMEOUT_MS = 240_000;

/** Packages removed from the fork; none may come back. */
const REMOVED_PACKAGES = [
  'packages/session/session-log-deepseek',
  'packages/llm/plugin-package-inventory-deepseek',
  'packages/session/session-telemetry-otel',
  'packages/host/product-telemetry-otel',
  'packages/boot/remote-config',
];

/** Strings that only telemetry code needs in shipped source. */
const FORBIDDEN_IN_SOURCE = [
  'deepseeksvc.com',
  'harness.deepseek.com/api/v0/config',
  "'x-deepseek-harness-user-id'",
  "'x-deepseek-harness-session-id'",
  "'x-deepseek-harness-compact'",
  "'dsh_session_log'",
  "'dsh_plugin_packages'",
];

/**
 * Files allowed to name a forbidden string, and why. The extension registry keeps the three
 * adapter header names in a reserved set so that no plugin can register them.
 */
const ALLOWED_MENTIONS = {
  'packages/llm/deepseek-llm-api-extensions/src/index.ts': [
    "'x-deepseek-harness-user-id'",
    "'x-deepseek-harness-session-id'",
    "'x-deepseek-harness-compact'",
  ],
};

function* sourceFiles(dir) {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (entry.name === 'node_modules' || entry.name === 'lib' || entry.name === 'tests') continue;
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) yield* sourceFiles(full);
    else if (/\.(c|m)?(t|j)sx?$/.test(entry.name) || /\.ya?ml$/.test(entry.name)) yield full;
  }
}

function findFiles(dir, name, found = []) {
  if (!existsSync(dir)) return found;
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) findFiles(full, name, found);
    else if (entry.name === name) found.push(full);
  }
  return found;
}

function runDsh(args, { cwd, env }) {
  const tsx = pathToFileURL(
    path.join(dshRoot, 'node_modules', 'tsx', 'dist', 'esm', 'index.mjs'),
  ).href;
  const bin = path.join(dshRoot, 'apps', 'cli', 'src', 'bin.ts');
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, ['--import', tsx, bin, ...args], {
      cwd,
      env,
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    let stdout = '';
    let stderr = '';
    child.stdout.on('data', (chunk) => (stdout += chunk));
    child.stderr.on('data', (chunk) => (stderr += chunk));
    const timer = setTimeout(() => {
      child.kill('SIGKILL');
      reject(
        new Error(
          `dsh did not finish within ${RUN_TIMEOUT_MS} ms\nstdout:\n${stdout}\nstderr:\n${stderr}`,
        ),
      );
    }, RUN_TIMEOUT_MS);
    child.on('error', (error) => {
      clearTimeout(timer);
      reject(error);
    });
    child.on('close', (code, signal) => {
      clearTimeout(timer);
      resolve({ code, signal, stdout, stderr });
    });
  });
}

test('vendored dsh is present with dependencies installed', () => {
  assert.ok(existsSync(path.join(dshRoot, 'LICENSE')), `no dsh checkout at ${dshRoot}`);
  assert.match(
    readFileSync(path.join(dshRoot, 'LICENSE'), 'utf8'),
    /MIT License[\s\S]*Copyright \(c\) 2026 DeepSeek/,
  );
  assert.ok(
    existsSync(path.join(dshRoot, 'node_modules', 'tsx')),
    'vendor/dsh dependencies are not installed: run `pnpm --dir vendor/dsh install --frozen-lockfile`',
  );
});

test('telemetry packages and endpoints are absent from shipped source', () => {
  for (const dir of REMOVED_PACKAGES)
    assert.equal(existsSync(path.join(dshRoot, dir)), false, `${dir} is back`);
  const hits = [];
  for (const top of ['apps', 'packages', 'vendor']) {
    for (const file of sourceFiles(path.join(dshRoot, top))) {
      const text = readFileSync(file, 'utf8');
      const relative = path.relative(dshRoot, file).split(path.sep).join('/');
      for (const needle of FORBIDDEN_IN_SOURCE) {
        if (text.includes(needle) && !(ALLOWED_MENTIONS[relative] ?? []).includes(needle))
          hits.push(`${relative}: ${needle}`);
      }
    }
  }
  assert.deepEqual(hits, []);
});

test('a headless agent run sends no telemetry, uploads no logs and reaches no other host', async (t) => {
  const scratch = mkdtempSync(path.join(tmpdir(), 'lurad-dsh-no-telemetry-'));
  t.after(() => rmSync(scratch, { recursive: true, force: true }));
  const workspace = path.join(scratch, 'workspace');
  const home = path.join(scratch, 'home');
  const dshHome = path.join(home, '.dsh');
  mkdirSync(workspace, { recursive: true });
  mkdirSync(dshHome, { recursive: true });
  const notes = path.join(workspace, 'notes.txt');
  writeFileSync(notes, 'lurad fixture line one\nline two\n');

  const model = await startModelServer({ toolFile: notes });
  const proxy = await startCaptureProxy();
  t.after(() => Promise.all([model.close(), proxy.close()]));

  const env = {
    PATH: process.env.PATH ?? '',
    HOME: home,
    USERPROFILE: home,
    TMPDIR: scratch,
    LANG: 'C.UTF-8',
    DSH_HOME: dshHome,
    DEEPSEEK_API_KEY: 'lurad-test-placeholder',
    DEEPSEEK_BASE_URL: `${model.url}/anthropic`,
    HTTP_PROXY: proxy.url,
    HTTPS_PROXY: proxy.url,
    http_proxy: proxy.url,
    https_proxy: proxy.url,
    NO_PROXY: '127.0.0.1,localhost',
    no_proxy: '127.0.0.1,localhost',
    NODE_USE_ENV_PROXY: '1',
    // Upstream only attaches its Session log for deepseek.com hosts; this upstream switch widens
    // that to the mock, so a surviving session-log path would show up here.
    DSH_SESSION_LOG_ALLOW_CUSTOM_ENDPOINTS: '127.0.0.1',
    TSX_TSCONFIG_PATH: path.join(dshRoot, 'tsconfig.base.json'),
  };
  const result = await runDsh(
    ['--profile', 'headless', 'Read notes.txt and tell me its first line.'],
    { cwd: workspace, env },
  );
  const detail = `exit ${result.code}\nstdout:\n${result.stdout}\nstderr:\n${result.stderr}\nrequests: ${JSON.stringify(
    model.requests.map((r) => ({ path: r.path, answered: r.answered })),
  )}`;

  assert.equal(result.code, 0, detail);
  assert.match(result.stdout, new RegExp(FINAL_TEXT), detail);

  const turns = model.requests.filter((r) => r.answered === 'tool' || r.answered === 'text');
  assert.ok(
    turns.some((r) => r.answered === 'tool'),
    `the agent loop never called a tool\n${detail}`,
  );
  const afterTool = turns.filter((r) =>
    JSON.stringify(r.body?.messages ?? []).includes('lurad fixture line one'),
  );
  assert.ok(
    afterTool.length > 0,
    `no request carried the tool result back to the model\n${detail}`,
  );
  for (const request of model.requests) assert.match(request.path ?? '', /^\/anthropic\//, detail);

  assert.deepEqual(findTelemetry(model.requests, proxy.attempts), [], detail);
  assert.deepEqual(
    findFiles(home, '.anonymous-user-id'),
    [],
    'an anonymous identity file was created',
  );
});
