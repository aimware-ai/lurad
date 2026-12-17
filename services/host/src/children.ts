/**
 * Start Lurad's own Node services (gateway, Lab Controller) as child processes.
 *
 * A child prints one JSON line `{"ready":true,...}` to stdout once it is listening and logs JSON
 * lines to stderr, which are passed through to the Host's stderr unchanged. Its stdin is a
 * lifeline (`LURAD_STDIN_LIFELINE=1`): closing it asks the child to stop, so children also go
 * when the Host dies.
 */
import { spawn } from 'node:child_process';
import type { ChildProcess } from 'node:child_process';
import { createInterface } from 'node:readline';

import type { Logger } from '@lurad/log';

export interface ServiceProcess {
  readonly name: string;
  /** The ready line, minus `ready`. */
  readonly info: Readonly<Record<string, unknown>>;
  /** Resolves when the process has exited, with its code (null when killed). */
  readonly exited: Promise<number | null>;
  stop(): Promise<void>;
}

export interface StartServiceOptions {
  readonly name: string;
  /** Absolute path of the service's `main.js`. */
  readonly entry: string;
  readonly env: Readonly<Record<string, string>>;
  readonly log: Logger;
  readonly readyTimeoutMs?: number;
  readonly stopTimeoutMs?: number;
}

const MAX_READY_LINE = 4096;

export async function startService(options: StartServiceOptions): Promise<ServiceProcess> {
  const { name, log } = options;
  const child: ChildProcess = spawn(process.execPath, [options.entry], {
    env: { ...options.env, LURAD_STDIN_LIFELINE: '1' },
    stdio: ['pipe', 'pipe', 'pipe'],
    windowsHide: true,
  });
  const exited = new Promise<number | null>((resolve) => {
    child.once('exit', (code) => {
      resolve(code);
    });
  });
  child.stderr?.on('data', (chunk: Buffer) => {
    process.stderr.write(chunk);
  });
  child.stdin?.on('error', () => {
    // The child went away; `exited` reports it.
  });

  const stop = async (): Promise<void> => {
    if (child.exitCode !== null || child.signalCode !== null) return;
    child.stdin?.end();
    const timer = setTimeout(() => {
      log.warn('service did not stop in time; killing it', { service: name });
      child.kill('SIGKILL');
    }, options.stopTimeoutMs ?? 5000);
    await exited;
    clearTimeout(timer);
  };

  try {
    const info = await new Promise<Record<string, unknown>>((resolve, reject) => {
      const timer = setTimeout(() => {
        reject(new Error(`${name} did not report ready in time`));
      }, options.readyTimeoutMs ?? 30_000);
      const lines = createInterface({ input: child.stdout as NodeJS.ReadableStream });
      lines.once('line', (line) => {
        clearTimeout(timer);
        lines.close();
        let parsed: unknown;
        try {
          parsed = line.length <= MAX_READY_LINE ? JSON.parse(line) : undefined;
        } catch {
          parsed = undefined;
        }
        if (
          typeof parsed !== 'object' ||
          parsed === null ||
          (parsed as { ready?: unknown }).ready !== true
        ) {
          reject(new Error(`${name} printed something other than its ready line`));
          return;
        }
        const rest: Record<string, unknown> = { ...(parsed as Record<string, unknown>) };
        delete rest.ready;
        resolve(rest);
      });
      child.once('error', (error) => {
        clearTimeout(timer);
        reject(error);
      });
      void exited.then((code) => {
        clearTimeout(timer);
        reject(new Error(`${name} exited (code ${String(code)}) before it was ready`));
      });
    });
    child.stdout?.resume();
    log.info('service ready', { service: name, pid: child.pid });
    return { name, info, exited, stop };
  } catch (error) {
    await stop();
    throw error;
  }
}
