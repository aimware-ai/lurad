/**
 * The Host side of Lurad's lab toolset (decision 0011). The `lurad-tools` plugin forwards each tool
 * call to the Host over `lurad-bridge`; this module is where those requests are answered.
 *
 * The Host is the authoritative scope gate: `run_scan` validates the requested target (and any
 * requested ports) against the active lab's own scope and runs nothing when the target is out of
 * scope — it logs the denial and returns a refusal, so no scan can reach an unauthorised host even
 * if the plugin were wrong. An in-scope scan runs `nmap` in the student lab over the one SSH channel
 * the Host owns (as the instruction read does), and its open ports are returned. `submit_flag`
 * records the submission to the structured log (the Phase 3 audit trail) and acknowledges it;
 * authoritative scoring is the CTFd/instructor-api bridge's job, a later phase.
 *
 * Reading the scope and running the scan here (not in a dsh plugin) keeps all lab access on the
 * Host's SSH channel and makes the gate unit-testable without a live harness.
 */
import { spawn } from 'node:child_process';

import type { Logger } from '@lurad/log';
import type { ToolBridgeResult } from '@lurad/plugins/bridge';
import { ASK_STUDENT, READ_SPILL, RUN_SCAN, SUBMIT_FLAG } from '@lurad/plugins/tools';
import type { ScopeEntry } from '@lurad/protocol';

import { childEnv } from './env.js';
import type { SpillStore } from './spill.js';
import { LAB_HOST_ALIAS } from './ssh-files.js';

/** A target name that is safe to place unquoted in the remote nmap command. */
const SAFE_HOST = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/;

export interface LabToolsOptions {
  /** The active lab's authorised scope (the single source of truth for the gate). */
  readonly scope: readonly ScopeEntry[];
  /** The `ssh` executable (no options), as configured for the lab execution host. */
  readonly ssh: string;
  /** The lab's OpenSSH config file; its `lab` host alias is the only one used. */
  readonly configFile: string;
  readonly log: Logger;
  /** The spill store `read_spill` recovers from (decision 0012). Absent for the baseline profile. */
  readonly spill?: SpillStore;
  /**
   * Put an `ask_student` question to the window and resolve with the student's answer (Learn mode,
   * decision 0013). Rejects if the ask is cancelled (the turn stopped or the lab changed). Absent
   * when Learn mode is off, so the tool is refused.
   */
  readonly ask?: (question: string) => Promise<string>;
  /** Timeout for a scan, in milliseconds; defaults to 60s. */
  readonly timeoutMs?: number;
  /**
   * Test seam: run the remote shell `script` on the lab and resolve with its stdout. Defaults to
   * spawning `ssh` against the lab alias.
   */
  readonly run?: (script: string) => Promise<string>;
}

/** A validated scan: the canonical in-scope host and the ports to scan. */
export interface ScanPlan {
  readonly host: string;
  readonly ports: readonly number[];
}

/** Why a scan may not run, for the model and the denial log. */
export interface ScanRefusal {
  readonly reason: string;
}

function portList(ports: readonly number[]): string {
  return ports.map((port) => String(port)).join(', ');
}

/**
 * Decide what a `run_scan` call may scan. Returns the plan when the target is in scope (and every
 * requested port is authorised for it), or a refusal naming what is allowed. Pure, so the gate is
 * testable without a lab.
 */
export function scanPlan(
  scope: readonly ScopeEntry[],
  target: string,
  ports: readonly number[] | undefined,
): ScanPlan | ScanRefusal {
  const entry = scope.find((item) => item.host === target);
  if (entry === undefined) {
    const hosts = scope.map((item) => item.host);
    const allowed = hosts.length === 0 ? 'no hosts are in scope' : `in scope: ${hosts.join(', ')}`;
    return { reason: `"${target}" is not an authorised target (${allowed}).` };
  }
  if (ports === undefined) return { host: entry.host, ports: entry.ports };
  const disallowed = ports.filter((port) => !entry.ports.includes(port));
  if (disallowed.length > 0) {
    return {
      reason:
        `port${disallowed.length > 1 ? 's' : ''} ${portList(disallowed)} ` +
        `${disallowed.length > 1 ? 'are' : 'is'} not authorised on "${entry.host}" ` +
        `(authorised: ${portList(entry.ports)}).`,
    };
  }
  return { host: entry.host, ports };
}

/** The open TCP ports in nmap's greppable (`-oG`) output: entries marked `<port>/open/`. */
export function parseNmapOpenPorts(stdout: string): number[] {
  const open = new Set<number>();
  for (const match of stdout.matchAll(/\b(\d{1,5})\/open\//g)) {
    const port = Number(match[1]);
    if (Number.isInteger(port) && port >= 1 && port <= 65535) open.add(port);
  }
  return [...open].sort((a, b) => a - b);
}

/** Cap on buffered output from a scan, so a chatty or hostile remote cannot flood the Host. */
const STDOUT_LIMIT = 256 * 1024;
const STDERR_LIMIT = 64 * 1024;

/** Spawn `ssh` to run `script` on the lab and resolve with its stdout; both streams are bounded. */
function sshRun(
  ssh: string,
  configFile: string,
  script: string,
  timeoutMs: number,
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
        reject(new Error(`the scan timed out after ${String(timeoutMs)}ms`));
      });
    }, timeoutMs);
    timer.unref();
    child.stdout.setEncoding('utf8');
    child.stdout.on('data', (chunk: string) => {
      out += chunk;
      if (out.length > STDOUT_LIMIT) {
        child.kill('SIGKILL');
        finish(() => {
          reject(new Error(`the scan produced more than ${String(STDOUT_LIMIT)} bytes`));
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
        else reject(new Error(`the scan failed (ssh exit ${String(code)}): ${err.trim()}`));
      });
    });
  });
}

function describe(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/** Read the model's `run_scan` arguments from the bridge; the Host re-validates, never trusting the plugin. */
function readScanInput(input: unknown): { target: string; ports?: number[] } | ScanRefusal {
  if (typeof input !== 'object' || input === null)
    return { reason: 'run_scan needs an object argument' };
  const { target, ports } = input as Record<string, unknown>;
  if (typeof target !== 'string' || target.length === 0) {
    return { reason: 'run_scan needs a "target" host name' };
  }
  if (ports === undefined) return { target };
  if (
    !Array.isArray(ports) ||
    !ports.every(
      (port): port is number =>
        typeof port === 'number' && Number.isInteger(port) && port >= 1 && port <= 65535,
    )
  ) {
    return { reason: '"ports" must be a list of TCP ports from 1 to 65535' };
  }
  return { target, ports: [...ports] };
}

/** Run an in-scope scan, or resolve a refusal; the runner is never called for an out-of-scope target. */
async function runScan(options: LabToolsOptions, input: unknown): Promise<ToolBridgeResult> {
  const parsed = readScanInput(input);
  if ('reason' in parsed) return { ok: false, reason: parsed.reason };
  const plan = scanPlan(options.scope, parsed.target, parsed.ports);
  if ('reason' in plan) {
    options.log.warn('run_scan denied: out of scope', {
      target: parsed.target,
      reason: plan.reason,
    });
    return { ok: false, reason: plan.reason };
  }
  if (!SAFE_HOST.test(plan.host)) {
    // Scope hosts are validated to this shape upstream; refuse rather than build an unsafe command.
    options.log.error('run_scan: in-scope host has an unexpected name', { host: plan.host });
    return { ok: false, reason: 'the target host name is not valid' };
  }
  const script = `nmap -Pn -p ${plan.ports.join(',')} -oG - ${plan.host}`;
  const run =
    options.run ??
    ((command: string) =>
      sshRun(options.ssh, options.configFile, command, options.timeoutMs ?? 60_000));
  try {
    const stdout = await run(script);
    const open = parseNmapOpenPorts(stdout);
    options.log.info('run_scan', { host: plan.host, scanned: plan.ports, open });
    return { ok: true, value: { host: plan.host, scanned: [...plan.ports], open } };
  } catch (error) {
    options.log.warn('run_scan failed', { host: plan.host, error: describe(error) });
    return { ok: false, reason: `the scan could not run: ${describe(error)}` };
  }
}

/** Record a flag submission and acknowledge it (Phase 3 audit trail; scoring is deferred). */
function submitFlag(options: LabToolsOptions, input: unknown): ToolBridgeResult {
  const flag =
    typeof input === 'object' && input !== null
      ? (input as Record<string, unknown>).flag
      : undefined;
  if (typeof flag !== 'string' || flag.trim().length === 0) {
    return { ok: false, reason: 'submit_flag needs a non-empty "flag"' };
  }
  options.log.info('flag submitted', { flag });
  return { ok: true, value: { recorded: true } };
}

/** Return a tool output the harness shortened or dropped, by its tool call id (decision 0012). */
function readSpill(options: LabToolsOptions, input: unknown): ToolBridgeResult {
  const id =
    typeof input === 'object' && input !== null
      ? (input as Record<string, unknown>).id
      : undefined;
  if (typeof id !== 'string' || id === '') {
    return { ok: false, reason: 'read_spill needs the "id" of a tool call' };
  }
  const result = options.spill?.read(id);
  if (result === undefined) {
    return { ok: false, reason: `no recoverable output for tool call "${id}"` };
  }
  options.log.info('read_spill', { id, bytes: result.bytes, truncated: result.truncated });
  return { ok: true, value: result };
}

/** Put a question to the student and wait for their answer (Learn mode, decision 0013). */
async function askStudent(options: LabToolsOptions, input: unknown): Promise<ToolBridgeResult> {
  const question =
    typeof input === 'object' && input !== null
      ? (input as Record<string, unknown>).question
      : undefined;
  if (typeof question !== 'string' || question.trim().length === 0) {
    return { ok: false, reason: 'ask_student needs a non-empty "question"' };
  }
  if (options.ask === undefined) {
    return { ok: false, reason: 'ask_student is only available in Learn mode' };
  }
  try {
    const answer = await options.ask(question);
    options.log.info('ask_student answered', { questionBytes: question.length });
    return { ok: true, value: { answer } };
  } catch (error) {
    // The ask was cancelled (turn stopped, lab changed) or could not be delivered.
    return { ok: false, reason: `the student did not answer: ${describe(error)}` };
  }
}

/**
 * Answer one `tool.request` from `lurad-tools`. Always resolves (never throws), so the bridge can
 * always write a `tool.result`: a refusal is `{ ok: false }`, a success carries the tool's value.
 */
export async function handleToolRequest(
  options: LabToolsOptions,
  tool: string,
  input: unknown,
): Promise<ToolBridgeResult> {
  switch (tool) {
    case RUN_SCAN:
      return runScan(options, input);
    case SUBMIT_FLAG:
      return submitFlag(options, input);
    case READ_SPILL:
      return readSpill(options, input);
    case ASK_STUDENT:
      return askStudent(options, input);
    default:
      options.log.warn('ignored a tool request for an unknown tool', { tool });
      return { ok: false, reason: `unknown lab tool "${tool}"` };
  }
}
