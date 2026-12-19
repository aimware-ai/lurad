/**
 * Reading the student's project instruction files from the lab.
 *
 * dsh ships a host-aware `agent-instructions` loader, but Lurad keeps the agent's working
 * directory on this machine and routes only its tool calls to the lab (decision 0005), so that
 * loader reads an empty local directory. Instead the Host reads the instruction files from the
 * lab over the SSH it already set up for the execution host, composes them in the blueprint's
 * merge order, and hands the finished text to the `lurad-instructions` plugin, which injects it
 * as a system-prompt section. Reading here (not in a dsh plugin) keeps all lab access on the one
 * SSH channel the Host owns and makes the merge logic unit-testable without a live harness.
 *
 * Merge order is widest to nearest, `AGENTS.md` before `LURAD.md` at each level, so `LURAD.md`
 * speaks last and wins where they disagree (the blueprint's "Instruction files" rules):
 *
 *   $HOME/AGENTS.md, $HOME/LURAD.md, <workdir>/AGENTS.md, <workdir>/LURAD.md
 *
 * The merged text is capped; an over-cap merge is cut on a UTF-8 boundary and a notice is added.
 */
import { spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';

import type { Logger } from '@lurad/log';

import { childEnv } from './env.js';
import { LAB_HOST_ALIAS } from './ssh-files.js';

/** The blueprint's cap on the merged instruction text, in bytes of UTF-8. */
export const INSTRUCTION_MAX_BYTES = 32_768;

/** Candidate file names per directory level, `AGENTS.md` first so `LURAD.md` wins where they meet. */
export const INSTRUCTION_CANDIDATES = ['AGENTS.md', 'LURAD.md'] as const;

export interface ReadInstructionsOptions {
  /** The `ssh` executable (no options), as configured for the lab execution host. */
  readonly ssh: string;
  /** The lab's OpenSSH config file; its `lab` host alias is the only one used. */
  readonly configFile: string;
  /** The student's workspace inside the lab: an absolute POSIX path. */
  readonly workdir: string;
  readonly log: Logger;
  /** Byte cap for the merged text; defaults to {@link INSTRUCTION_MAX_BYTES}. */
  readonly maxBytes?: number;
  /** Timeout for the remote read, in milliseconds; defaults to 20s. */
  readonly timeoutMs?: number;
  /**
   * Test seam: run the remote shell `script` on the lab and resolve with its stdout. Defaults to
   * spawning `ssh` against the lab alias.
   */
  readonly run?: (script: string) => Promise<string>;
}

/** One instruction file found in the lab, in merge order. */
export interface InstructionSource {
  readonly path: string;
  readonly content: string;
}

/** Quote a string as a single POSIX shell word; safe for any content without a NUL. */
function shellQuote(value: string): string {
  return `'${value.replaceAll("'", "'\\''")}'`;
}

/** The candidate file paths this read inspects, widest (home) to nearest (workspace). */
function candidatePaths(): number {
  return INSTRUCTION_CANDIDATES.length * 2;
}

/**
 * Build the remote shell script that prints each present candidate file, preceded by a
 * `nonce path` marker line. The nonce is random per read, so no file's content can forge a marker.
 * Each file is read with `head -c` so a huge (or hostile) file cannot flood the Host: a file over
 * the cap is cut remotely, and `composeInstructions` applies the real cap to the merge anyway.
 */
function buildScript(workdir: string, nonce: string, perFileBytes: number): string {
  const quotedDir = shellQuote(workdir);
  const targets = [
    ...INSTRUCTION_CANDIDATES.map((name) => `"$HOME/${name}"`),
    ...INSTRUCTION_CANDIDATES.map((name) => `${quotedDir}/${name}`),
  ].join(' ');
  // printf a leading newline + marker so even the first file is delimited the same way.
  return (
    `for f in ${targets}; do ` +
    `if [ -f "$f" ]; then printf '\\n%s %s\\n' ${shellQuote(nonce)} "$f"; ` +
    `head -c ${String(perFileBytes)} -- "$f"; fi; ` +
    `done`
  );
}

/** Split the remote stdout into sources, in the order the script emitted them. */
export function parseInstructionStream(stdout: string, nonce: string): InstructionSource[] {
  const marker = `\n${nonce} `;
  const sources: InstructionSource[] = [];
  const parts = stdout.split(marker);
  for (const part of parts.slice(1)) {
    const newline = part.indexOf('\n');
    if (newline === -1) continue;
    const path = part.slice(0, newline);
    const content = part.slice(newline + 1);
    sources.push({ path, content });
  }
  return sources;
}

/** Merge sources into one block, capped at `maxBytes`; `undefined` when nothing has content. */
export function composeInstructions(
  sources: readonly InstructionSource[],
  maxBytes: number,
  log: Logger,
): string | undefined {
  const blocks = sources
    .map((source) => ({ path: source.path, content: source.content.trim() }))
    .filter((source) => source.content.length > 0)
    .map((source) => `# Instructions from ${source.path}\n\n${source.content}`);
  if (blocks.length === 0) return undefined;

  const merged = blocks.join('\n\n');
  const bytes = Buffer.from(merged, 'utf8');
  if (bytes.length <= maxBytes) return merged;

  // Cut on a UTF-8 boundary: decode the capped prefix and drop a trailing replacement char.
  const cut = bytes.subarray(0, maxBytes).toString('utf8').replace(/�+$/u, '');
  log.warn('instruction files exceeded the cap and were truncated', {
    bytes: bytes.length,
    cap: maxBytes,
  });
  return `${cut}\n\n[Lurad: instruction files truncated at ${String(maxBytes)} bytes.]`;
}

/** Cap on buffered stderr, so a chatty or hostile remote cannot flood the Host through it. */
const STDERR_LIMIT = 64 * 1024;

/**
 * Spawn `ssh` to run `script` on the lab and resolve with its stdout. Both streams are bounded:
 * stdout at `stdoutLimit` (the remote already caps each file, so legitimate output stays under it)
 * and stderr at a fixed ceiling. Passing either limit kills the child and rejects, so a file that
 * ignores the remote cap cannot exhaust the Host's memory.
 */
function sshRun(
  ssh: string,
  configFile: string,
  script: string,
  timeoutMs: number,
  stdoutLimit: number,
): Promise<string> {
  return new Promise((resolve, reject) => {
    const child = spawn(ssh, ['-F', configFile, '-T', LAB_HOST_ALIAS, script], {
      env: childEnv(),
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    let out = '';
    let err = '';
    let settled = false;
    const finish = (run: () => void) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      run();
    };
    const timer = setTimeout(() => {
      child.kill('SIGKILL');
      finish(() => {
        reject(new Error(`reading lab instructions timed out after ${String(timeoutMs)}ms`));
      });
    }, timeoutMs);
    timer.unref();
    child.stdout.setEncoding('utf8');
    child.stdout.on('data', (chunk: string) => {
      out += chunk;
      if (out.length > stdoutLimit) {
        child.kill('SIGKILL');
        finish(() => {
          reject(new Error(`lab instruction output exceeded ${String(stdoutLimit)} bytes`));
        });
      }
    });
    child.stderr.setEncoding('utf8');
    child.stderr.on('data', (chunk: string) => {
      if (err.length < STDERR_LIMIT) err += chunk.slice(0, STDERR_LIMIT - err.length);
    });
    child.on('error', (error) => {
      finish(() => {
        reject(error);
      });
    });
    child.on('close', (code) => {
      finish(() => {
        if (code === 0) resolve(out);
        else reject(new Error(`ssh exited with code ${String(code)}: ${err.trim()}`));
      });
    });
  });
}

/**
 * Read and merge the lab's instruction files. Returns the composed text, or `undefined` when no
 * instruction file is present. Throws only when the remote read itself fails; the caller decides
 * whether a read failure should block the agent.
 */
export async function readLabInstructions(
  options: ReadInstructionsOptions,
): Promise<string | undefined> {
  const maxBytes = options.maxBytes ?? INSTRUCTION_MAX_BYTES;
  const nonce = randomBytes(12).toString('hex');
  // Read at most the cap plus one byte per file: enough to fill and detect an over-cap merge,
  // bounded so no single file can flood the Host. Allow headroom for the per-file marker lines.
  const perFileBytes = maxBytes + 1;
  const stdoutLimit = candidatePaths() * (perFileBytes + 1024);
  const script = buildScript(options.workdir, nonce, perFileBytes);
  const run =
    options.run ??
    ((command: string) =>
      sshRun(options.ssh, options.configFile, command, options.timeoutMs ?? 20_000, stdoutLimit));
  const stdout = await run(script);
  const sources = parseInstructionStream(stdout, nonce);
  return composeInstructions(sources, maxBytes, options.log);
}
