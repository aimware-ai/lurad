#!/usr/bin/env node
/**
 * `lurad-lab-controller`: run the Lab Controller as its own process.
 *
 * Environment:
 * - `LURAD_LAB_CONTROLLER_TOKEN` (required, 32+ characters): the bearer token clients send.
 * - `LURAD_LAB_CONTROLLER_PORT` (default 0, any free port).
 * - `LURAD_LABS_DIR` (default: this repo's `labs/`).
 * - `LURAD_DOCKER` (default `docker`).
 * - `LURAD_STDIN_LIFELINE=1`: stop when stdin closes, for a parent process that wants its
 *   children gone when it goes.
 *
 * When it is listening it writes one line to stdout, `{"ready":true,"url":"..."}`, for the
 * process that started it. Logs go to stderr.
 */
import { fileURLToPath } from 'node:url';

import { createLogger } from '@lurad/log';

import { startLabController } from './start.js';

const log = createLogger('lab-controller');

function parsePort(value: string | undefined): number {
  if (value === undefined || value === '') return 0;
  const port = Number(value);
  if (!Number.isInteger(port) || port < 0 || port > 65535)
    throw new Error('LURAD_LAB_CONTROLLER_PORT must be 0 to 65535');
  return port;
}

async function main(): Promise<void> {
  const token = process.env.LURAD_LAB_CONTROLLER_TOKEN;
  if (token === undefined) throw new Error('LURAD_LAB_CONTROLLER_TOKEN is not set');
  const docker = process.env.LURAD_DOCKER;
  const controller = await startLabController({
    token,
    port: parsePort(process.env.LURAD_LAB_CONTROLLER_PORT),
    labsDir: process.env.LURAD_LABS_DIR ?? fileURLToPath(new URL('../../../labs', import.meta.url)),
    ...(docker !== undefined && docker !== '' ? { docker } : {}),
    log,
  });
  process.stdout.write(`${JSON.stringify({ ready: true, url: controller.url })}\n`);

  let stopping = false;
  const stop = (signal: string) => {
    if (stopping) return;
    stopping = true;
    log.info('stopping; labs keep running', { signal });
    controller.close().then(
      () => process.exit(0),
      (error: unknown) => {
        log.error('clean stop failed', { error });
        process.exit(1);
      },
    );
  };
  process.on('SIGTERM', () => {
    stop('SIGTERM');
  });
  process.on('SIGINT', () => {
    stop('SIGINT');
  });
  if (process.env.LURAD_STDIN_LIFELINE === '1') {
    process.stdin.on('end', () => {
      stop('stdin closed');
    });
    process.stdin.resume();
  }
}

main().catch((error: unknown) => {
  log.error('lab controller failed to start', { error });
  process.exit(1);
});
