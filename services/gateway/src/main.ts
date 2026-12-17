#!/usr/bin/env node
/**
 * `lurad-gateway`: run the model gateway as its own process.
 *
 * Environment:
 * - `LURAD_GATEWAY_TOKEN` (required, 32+ characters): what the Host sends as its API key.
 * - `DEEPSEEK_API_KEY` (required): the real key, used only for upstream calls.
 * - `LURAD_GATEWAY_UPSTREAM_URL` (default `https://api.deepseek.com/anthropic`).
 * - `LURAD_GATEWAY_MODELS` (default `deepseek-flash`): `id` or `id=upstreamId`, comma-separated.
 * - `LURAD_GATEWAY_PORT` (default 0, any free port).
 * - `LURAD_STDIN_LIFELINE=1`: stop when stdin closes.
 *
 * When listening it writes `{"ready":true,"baseUrl":"..."}` to stdout. Logs go to stderr.
 */
import { createLogger } from '@lurad/log';

import { parseModelRoutes } from './policy.js';
import { startGateway } from './start.js';

const log = createLogger('gateway');

function required(name: string): string {
  const value = process.env[name];
  if (value === undefined || value === '') throw new Error(`${name} is not set`);
  return value;
}

async function main(): Promise<void> {
  const portText = process.env.LURAD_GATEWAY_PORT ?? '';
  const port = portText === '' ? 0 : Number(portText);
  if (!Number.isInteger(port) || port < 0 || port > 65535)
    throw new Error('LURAD_GATEWAY_PORT must be 0 to 65535');
  const upstreamBaseUrl = process.env.LURAD_GATEWAY_UPSTREAM_URL;
  const gateway = await startGateway({
    token: required('LURAD_GATEWAY_TOKEN'),
    upstreamApiKey: required('DEEPSEEK_API_KEY'),
    ...(upstreamBaseUrl !== undefined && upstreamBaseUrl !== '' ? { upstreamBaseUrl } : {}),
    models: parseModelRoutes(process.env.LURAD_GATEWAY_MODELS ?? 'deepseek-flash'),
    port,
    log,
  });
  process.stdout.write(`${JSON.stringify({ ready: true, baseUrl: gateway.baseUrl })}\n`);

  let stopping = false;
  const stop = (reason: string) => {
    if (stopping) return;
    stopping = true;
    log.info('stopping', { reason });
    gateway.close().then(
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
  log.error('gateway failed to start', { error });
  process.exit(1);
});
