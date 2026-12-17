/** Start a Lab Controller in this process: Docker backend plus the HTTP API on loopback. */
import type { AddressInfo } from 'node:net';

import type { Logger } from '@lurad/log';

import { createDockerCli } from './docker/cli.js';
import { DockerLabBackend } from './docker/backend.js';
import { LabImages } from './docker/images.js';
import { ExerciseCatalog } from './exercise.js';
import { createLabControllerServer } from './server.js';

export interface LabControllerConfig {
  readonly token: string;
  /** Default 0: any free port. */
  readonly port?: number;
  /** Folder holding `exercises/` and `images/`. */
  readonly labsDir: string;
  /** Path to the Docker CLI. Default `docker`. */
  readonly docker?: string;
  readonly log: Logger;
}

export interface RunningLabController {
  readonly url: string;
  close(): Promise<void>;
}

export async function startLabController(
  config: LabControllerConfig,
): Promise<RunningLabController> {
  const docker = createDockerCli(config.docker);
  const version = await docker.run(['version', '--format', '{{.Server.Version}}']);
  if (version.code !== 0) {
    throw new Error(
      `Docker is not reachable: ${version.stderr.trim().slice(0, 300) || `exit code ${String(version.code)}`}`,
    );
  }
  const exercises = new ExerciseCatalog(`${config.labsDir}/exercises`);
  const backend = new DockerLabBackend({
    docker,
    images: new LabImages(docker, `${config.labsDir}/images`, config.log),
    exercises,
    log: config.log,
    ...(config.docker !== undefined ? { transportExecutable: config.docker } : {}),
  });
  const server = createLabControllerServer({
    backend,
    exercises,
    token: config.token,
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
  const url = `http://127.0.0.1:${String(port)}`;
  config.log.info('lab controller listening', { url, docker: version.stdout.trim() });
  return {
    url,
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
