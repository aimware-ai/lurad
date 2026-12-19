/**
 * The Docker CLI, run with argument arrays and never through a shell.
 *
 * Secrets (lab keys) only ever travel on stdin, which is not kept in errors or logs.
 */
import { spawn } from 'node:child_process';

export interface DockerRunOptions {
  /** Written to the command's stdin, then closed. */
  readonly stdin?: string | Uint8Array;
  /** Kill the command after this long. Default 120 s. */
  readonly timeoutMs?: number;
}

export interface DockerResult {
  readonly code: number;
  readonly stdout: string;
  readonly stderr: string;
}

export interface DockerCli {
  /** Run `docker <args>`. Resolves with the exit code; rejects only if it could not run. */
  run(args: readonly string[], options?: DockerRunOptions): Promise<DockerResult>;
}

export class DockerCommandError extends Error {
  override readonly name = 'DockerCommandError';

  constructor(
    readonly args: readonly string[],
    readonly code: number,
    readonly stderr: string,
  ) {
    super(
      `docker ${args.slice(0, 2).join(' ')} failed with exit code ${String(code)}: ${stderr.trim().slice(0, 500)}`,
    );
  }
}

const MAX_OUTPUT_BYTES = 16 * 1024 * 1024;
const DEFAULT_TIMEOUT_MS = 120_000;

/** A `DockerCli` over the `docker` executable (or another path to it). */
export function createDockerCli(executable = 'docker'): DockerCli {
  return {
    run(args, options = {}) {
      return new Promise((resolve, reject) => {
        const child = spawn(executable, [...args], {
          shell: false,
          windowsHide: true,
          stdio: ['pipe', 'pipe', 'pipe'],
        });
        const stdout: Buffer[] = [];
        const stderr: Buffer[] = [];
        let size = 0;
        let overflow = false;
        const collect = (into: Buffer[]) => (chunk: Buffer) => {
          size += chunk.length;
          if (size > MAX_OUTPUT_BYTES) {
            if (!overflow) {
              overflow = true;
              child.kill('SIGKILL');
            }
            return;
          }
          into.push(chunk);
        };
        child.stdout.on('data', collect(stdout));
        child.stderr.on('data', collect(stderr));

        let timedOut = false;
        const timer = setTimeout(() => {
          timedOut = true;
          child.kill('SIGKILL');
        }, options.timeoutMs ?? DEFAULT_TIMEOUT_MS);

        child.on('error', (error) => {
          clearTimeout(timer);
          reject(new Error(`could not run ${executable}: ${error.message}`, { cause: error }));
        });
        child.on('close', (code, signal) => {
          clearTimeout(timer);
          if (timedOut) {
            reject(new Error(`docker ${args.slice(0, 2).join(' ')} timed out`));
            return;
          }
          if (overflow) {
            reject(
              new Error(
                `docker ${args.slice(0, 2).join(' ')} wrote more than ${String(MAX_OUTPUT_BYTES)} bytes`,
              ),
            );
            return;
          }
          resolve({
            code: code ?? (signal !== null ? 128 : 1),
            stdout: Buffer.concat(stdout).toString('utf8'),
            stderr: Buffer.concat(stderr).toString('utf8'),
          });
        });

        // A command that exits before reading stdin closes the pipe; that is not our failure.
        child.stdin.on('error', () => undefined);
        child.stdin.end(options.stdin ?? '');
      });
    },
  };
}

/** Run and require exit code 0. */
export async function runChecked(
  docker: DockerCli,
  args: readonly string[],
  options?: DockerRunOptions,
): Promise<string> {
  const result = await docker.run(args, options);
  if (result.code !== 0) throw new DockerCommandError(args, result.code, result.stderr);
  return result.stdout;
}
