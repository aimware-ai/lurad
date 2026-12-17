#!/usr/bin/env node
/**
 * `lurad-host`: run the Lurad Host as its own process.
 *
 * The process that starts it (the Electron main process) writes the per-launch window token as
 * the first line of stdin, the way dsh's Desktop passes its Host credential, and keeps stdin open:
 * when stdin closes, the Host stops. Configuration is read from the environment (see
 * `config.ts`). Once the window socket listens it writes `{"ready":true,"url":"ws://..."}` to
 * stdout. Logs go to stderr.
 */
import { createInterface } from 'node:readline';

import { createLogger } from '@lurad/log';

import { loadConfig } from './config.js';
import { MIN_TOKEN_LENGTH } from './server.js';
import { startHost } from './start.js';
import type { RunningHost } from './start.js';

const log = createLogger('host');

function readToken(timeoutMs: number): Promise<string> {
  return new Promise((resolve, reject) => {
    const lines = createInterface({ input: process.stdin, crlfDelay: Infinity });
    // Settle first, then close: closing emits 'close' synchronously, which would reject.
    const timer = setTimeout(() => {
      reject(new Error('no window token arrived on stdin'));
      lines.close();
    }, timeoutMs);
    lines.once('line', (line) => {
      clearTimeout(timer);
      const token = line.trim();
      if (token.length < MIN_TOKEN_LENGTH || /\s/.test(token)) {
        reject(
          new Error(
            `the window token must be at least ${String(MIN_TOKEN_LENGTH)} characters, without spaces`,
          ),
        );
      } else {
        resolve(token);
      }
      lines.close();
    });
    lines.once('close', () => {
      clearTimeout(timer);
      reject(new Error('stdin closed before the window token arrived'));
    });
  });
}

async function main(): Promise<void> {
  const token = await readToken(30_000);
  const config = loadConfig();
  const running: { host?: RunningHost } = {};
  let stopping = false;
  const stop = (reason: string, code: number) => {
    if (stopping) return;
    stopping = true;
    log.info('stopping', { reason });
    const done = running.host === undefined ? Promise.resolve() : running.host.close();
    done.then(
      () => process.exit(code),
      (error: unknown) => {
        log.error('clean stop failed', { error });
        process.exit(1);
      },
    );
  };

  const host = await startHost({
    config,
    token,
    log,
    onFatal: (reason) => {
      stop(reason, 1);
    },
  });
  running.host = host;
  process.stdout.write(`${JSON.stringify({ ready: true, url: host.url })}\n`);

  process.on('SIGTERM', () => {
    stop('SIGTERM', 0);
  });
  process.on('SIGINT', () => {
    stop('SIGINT', 0);
  });
  process.stdin.on('end', () => {
    stop('stdin closed', 0);
  });
  process.stdin.resume();
}

main().catch((error: unknown) => {
  log.error('the Host failed to start', { error });
  process.exit(1);
});
