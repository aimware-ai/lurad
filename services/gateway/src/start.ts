/** Start the model gateway in this process, on loopback. */
import type { AddressInfo } from 'node:net';

import type { Logger } from '@lurad/log';

import type { ModelRoute } from './policy.js';
import { createGatewayServer } from './server.js';

export const DEEPSEEK_UPSTREAM = 'https://api.deepseek.com/anthropic';

export interface GatewayConfig {
  readonly token: string;
  readonly upstreamApiKey: string;
  /** Default: DeepSeek's Anthropic-compatible API. */
  readonly upstreamBaseUrl?: string;
  readonly models: ReadonlyMap<string, ModelRoute>;
  /** Default 0: any free port. */
  readonly port?: number;
  readonly log: Logger;
}

export interface RunningGateway {
  /** The base URL the Host gives dsh as `DEEPSEEK_BASE_URL`. */
  readonly baseUrl: string;
  close(): Promise<void>;
}

export async function startGateway(config: GatewayConfig): Promise<RunningGateway> {
  const upstreamBaseUrl = config.upstreamBaseUrl ?? DEEPSEEK_UPSTREAM;
  const server = createGatewayServer({
    token: config.token,
    upstreamBaseUrl,
    upstreamApiKey: config.upstreamApiKey,
    models: config.models,
    log: config.log,
  });
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(config.port ?? 0, '127.0.0.1', () => {
      server.off('error', reject);
      resolve();
    });
  });
  const { port } = server.address() as AddressInfo;
  const baseUrl = `http://127.0.0.1:${String(port)}/anthropic`;
  config.log.info('gateway listening', {
    baseUrl,
    upstream: new URL(upstreamBaseUrl).origin,
    models: [...config.models.keys()],
  });
  return {
    baseUrl,
    close: () =>
      new Promise<void>((resolve, reject) => {
        server.close((error) => {
          if (error) reject(error);
          else resolve();
        });
        server.closeAllConnections();
      }),
  };
}
