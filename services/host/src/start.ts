/**
 * Start a whole Lurad Host: the gateway and the Lab Controller as child processes, the runtime,
 * and the window socket.
 *
 * Each child gets a fresh random token, so only this Host can use them. The provider API key goes
 * to the gateway's environment and nowhere else; dsh receives the gateway's token instead.
 */
import { randomBytes } from 'node:crypto';
import { mkdir } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';

import type { Logger } from '@lurad/log';

import { startService } from './children.js';
import type { ServiceProcess } from './children.js';
import type { HostConfig } from './config.js';
import { checkDshInstall } from './dsh.js';
import { childEnv } from './env.js';
import { LabControllerClient } from './lab-client.js';
import { HostRuntime } from './runtime.js';
import type { HostRuntimeOptions } from './runtime.js';
import { startHostServer } from './server.js';

export interface StartHostOptions {
  readonly config: HostConfig;
  /** The window's per-launch token. */
  readonly token: string;
  readonly log: Logger;
  /** Called once if a child service dies while the Host runs; the Host cannot work without it. */
  readonly onFatal?: (reason: string) => void;
  /** Test hooks passed to the runtime. */
  readonly runtime?: Pick<HostRuntimeOptions, 'startAgent' | 'openTerminal'>;
}

export interface RunningHost {
  readonly url: string;
  readonly runtime: HostRuntime;
  close(): Promise<void>;
}

const newToken = () => randomBytes(32).toString('base64url');
const modulePath = (specifier: string) => fileURLToPath(import.meta.resolve(specifier));

function infoString(service: ServiceProcess, key: string): string {
  const value = service.info[key];
  if (typeof value !== 'string' || value === '')
    throw new Error(`${service.name} reported no ${key}`);
  return value;
}

export async function startHost(options: StartHostOptions): Promise<RunningHost> {
  const { config, log } = options;
  checkDshInstall(config.dshDir);
  await mkdir(config.stateDir, { recursive: true, mode: 0o700 });

  const services: ServiceProcess[] = [];
  let closing = false;
  const stopServices = async () => {
    await Promise.all(services.map((service) => service.stop()));
  };

  try {
    const gatewayToken = newToken();
    const gateway = await startService({
      name: 'gateway',
      entry: modulePath('@lurad/gateway/main'),
      env: childEnv({
        LURAD_GATEWAY_TOKEN: gatewayToken,
        DEEPSEEK_API_KEY: config.upstreamApiKey,
        LURAD_GATEWAY_MODELS: config.model,
        LURAD_GATEWAY_UPSTREAM_URL: config.upstreamBaseUrl,
      }),
      log,
    });
    services.push(gateway);

    const labToken = newToken();
    const labController = await startService({
      name: 'lab-controller',
      entry: modulePath('@lurad/lab-controller/main'),
      env: childEnv({
        LURAD_LAB_CONTROLLER_TOKEN: labToken,
        LURAD_LABS_DIR: config.labsDir,
        LURAD_DOCKER: config.docker,
      }),
      log,
      // The first start checks Docker; give a slow Docker Desktop time to answer.
      readyTimeoutMs: 120_000,
    });
    services.push(labController);

    for (const service of services) {
      void service.exited.then((code) => {
        if (closing) return;
        const reason = `${service.name} stopped unexpectedly (code ${String(code)})`;
        log.error(reason);
        options.onFatal?.(reason);
      });
    }

    const runtime = new HostRuntime({
      config,
      labs: new LabControllerClient({ baseUrl: infoString(labController, 'url'), token: labToken }),
      gateway: { baseUrl: infoString(gateway, 'baseUrl'), token: gatewayToken },
      plugins: {
        lab: modulePath('@lurad/plugins/lab'),
        bridge: modulePath('@lurad/plugins/bridge'),
        instructions: modulePath('@lurad/plugins/instructions'),
        prompt: modulePath('@lurad/plugins/prompt'),
        scope: modulePath('@lurad/plugins/scope'),
        tools: modulePath('@lurad/plugins/tools'),
      },
      log,
      ...options.runtime,
    });
    const server = await startHostServer({ token: options.token, runtime, log, port: config.port });

    return {
      url: server.url,
      runtime,
      close: async () => {
        if (closing) return;
        closing = true;
        await server.close();
        await runtime.close();
        await stopServices();
      },
    };
  } catch (error) {
    closing = true;
    await stopServices();
    throw error;
  }
}
