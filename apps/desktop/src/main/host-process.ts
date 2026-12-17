/**
 * Start the Lurad Host as its own Node.js process, the way decision 0006 describes: a fresh
 * per-launch token goes in as the first line of the Host's stdin, which stays open (the Host
 * stops when it closes); the Host answers with one `{"ready":true,"url":"ws://..."}` line on
 * stdout. Its logs (JSON lines on stderr) pass through to this process's stderr.
 *
 * The Host runs on a separate Node.js (`LURAD_NODE`, default `node` from PATH), not on
 * Electron's: Electron's run-as-node fuse is to be switched off (blueprint, hardening).
 */
import { spawn } from 'node:child_process';
import type { ChildProcess } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { createInterface } from 'node:readline';

import type { Logger } from '@lurad/log';

/** The Host's window socket is on loopback, at /v1. */
const READY_URL = /^ws:\/\/127\.0\.0\.1:[1-9][0-9]{0,4}\/v1$/;
const MAX_STDOUT_LINE = 4096;

export interface HostProcessOptions {
  readonly node: string;
  /** Absolute path of the Host's `main.js`. */
  readonly hostMain: string;
  readonly env: NodeJS.ProcessEnv;
  readonly log: Logger;
  readonly readyTimeoutMs?: number;
  readonly stopTimeoutMs?: number;
}

export interface HostProcess {
  readonly url: string;
  readonly token: string;
  /** Resolves when the Host process has exited, with why. */
  readonly exited: Promise<string>;
  stop(): Promise<void>;
}

/** The environment the Host gets: this process's, without Electron's own switches. */
export function hostEnvironment(env: NodeJS.ProcessEnv): NodeJS.ProcessEnv {
  return Object.fromEntries(
    Object.entries(env).filter(([key]) => !key.toUpperCase().startsWith('ELECTRON_')),
  );
}

function describeExit(code: number | null, signal: NodeJS.Signals | null): string {
  return signal !== null ? `signal ${signal}` : `exit code ${String(code)}`;
}

export function startHostProcess(options: HostProcessOptions): Promise<HostProcess> {
  const { log } = options;
  const token = randomBytes(32).toString('base64url');
  const child: ChildProcess = spawn(options.node, [options.hostMain], {
    env: options.env,
    stdio: ['pipe', 'pipe', 'pipe'],
    windowsHide: true,
  });
  const { stdin, stdout, stderr } = child;
  if (!stdin || !stdout || !stderr) {
    child.kill();
    return Promise.reject(new Error('the Host process has no stdio pipes'));
  }
  stdin.on('error', () => undefined);
  stderr.on('data', (chunk: Buffer) => {
    process.stderr.write(chunk);
  });

  const exited = new Promise<string>((resolve) => {
    child.once('exit', (code, signal) => {
      resolve(describeExit(code, signal));
    });
    child.once('error', (error) => {
      resolve(`could not start: ${error.message}`);
    });
  });

  const stop = async () => {
    if (child.exitCode !== null || child.signalCode !== null) return;
    stdin.end();
    const timeout = options.stopTimeoutMs ?? 15_000;
    let timer: NodeJS.Timeout | undefined;
    const late = new Promise<'late'>((resolve) => {
      timer = setTimeout(() => {
        resolve('late');
      }, timeout);
    });
    const outcome = await Promise.race([exited, late]);
    clearTimeout(timer);
    if (outcome === 'late') {
      log.warn('the Host did not stop in time; killing it');
      child.kill('SIGKILL');
      await exited;
    }
  };

  return new Promise<HostProcess>((resolve, reject) => {
    let settled = false;
    const fail = (reason: string) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      void stop().finally(() => {
        reject(new Error(reason));
      });
    };
    const timer = setTimeout(() => {
      fail('the Host did not report ready in time');
    }, options.readyTimeoutMs ?? 60_000);

    void exited.then((why) => {
      fail(`the Host stopped before it was ready (${why})`);
    });

    const lines = createInterface({ input: stdout, crlfDelay: Infinity });
    lines.on('line', (line) => {
      if (settled) return;
      let ready: unknown;
      try {
        ready = line.length <= MAX_STDOUT_LINE ? JSON.parse(line) : undefined;
      } catch {
        ready = undefined;
      }
      const url =
        typeof ready === 'object' && ready !== null && 'url' in ready ? ready.url : undefined;
      if (typeof url !== 'string' || !READY_URL.test(url)) {
        fail('the Host wrote something other than its ready line');
        return;
      }
      settled = true;
      clearTimeout(timer);
      resolve({ url, token, exited, stop });
    });

    stdin.write(`${token}\n`);
  });
}
