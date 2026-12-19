/**
 * The Host's configuration, from environment variables with defaults that work in this repo.
 *
 * - `LURAD_HOME` (default `~/.lurad`): per-user state; the Host keeps its own under `host/`.
 * - `LURAD_ENV_FILE` (default `<repo>/.env`): where `DEEPSEEK_API_KEY` is read from when it is
 *   not already set in the environment.
 * - `LURAD_MODEL` (default `deepseek-flash`) and `LURAD_EFFORT` (`off`, `low`, `high` default, `max`).
 * - `LURAD_CONTEXT_WINDOW` (student's working window, default 524288) and
 *   `LURAD_CONTEXT_WINDOW_CEILING` (course ceiling, default 786432): token counts, each one of the
 *   256K/512K/768K stops; the choice is clamped to the ceiling (decision 0012).
 * - `LURAD_LEARN_MODE` (default off): the course's teaching mode. When on, the agent coaches
 *   instead of solving and gets the `ask_student` tool (decision 0013). A course setting, not a
 *   student toggle.
 * - `LURAD_HOST_PORT` (default 0, any free port).
 * - `LURAD_DSH_DIR` (default `<repo>/vendor/dsh`), `LURAD_LABS_DIR` (default `<repo>/labs`).
 * - `LURAD_DOCKER` (default `docker`), `LURAD_SSH` and `LURAD_SSH_KEYGEN` (default: Windows'
 *   own OpenSSH on Windows when present, else `ssh` and `ssh-keygen` from PATH).
 * - `LURAD_GATEWAY_UPSTREAM_URL`: passed to the gateway (tests point it at a local fake).
 * - `LURAD_AGENT_PROFILE` (default `lurad`): which agent to run. `lurad` is the Host as shipped;
 *   `dsh-baseline` runs plain dsh under the same lab-safety transport, for the Phase 3 eval
 *   baseline (decision 0008). Set only by the eval runner.
 */
import { existsSync } from 'node:fs';
import { homedir } from 'node:os';
import { isAbsolute, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  CONTEXT_WINDOWS,
  DEFAULT_CONTEXT_WINDOW,
  EFFORTS,
  isContextWindow,
  MAX_CONTEXT_WINDOW,
} from '@lurad/protocol';
import type { ContextWindow, Effort } from '@lurad/protocol';

import { readEnvFile } from './env.js';

/**
 * Which agent the Host runs. `lurad` is the Host as shipped (Lurad's own prompts, tools and
 * context handling). `dsh-baseline` runs plain dsh under the same transport and lab-safety
 * overlay, so the Phase 3 gate compares Lurad's additions against stock dsh on equal footing.
 */
export const AGENT_PROFILES = ['lurad', 'dsh-baseline'] as const;
export type AgentProfile = (typeof AGENT_PROFILES)[number];

export interface HostConfig {
  readonly repoRoot: string;
  readonly agentProfile: AgentProfile;
  /** Where the Host keeps lab keys, dsh's home and per-lab working folders. */
  readonly stateDir: string;
  readonly dshDir: string;
  readonly labsDir: string;
  readonly model: string;
  readonly effort: Effort;
  /** The student's chosen working window (clamped to the ceiling); compression starts near 80%. */
  readonly contextWindow: ContextWindow;
  /** The course profile's ceiling the slider may not exceed (decision 0012). */
  readonly contextWindowCeiling: ContextWindow;
  /** The course's Learn mode: the agent coaches rather than solving (decision 0013). */
  readonly learnMode: boolean;
  readonly port: number;
  readonly docker: string;
  readonly ssh: string;
  readonly sshKeygen: string;
  readonly upstreamApiKey: string;
  readonly upstreamBaseUrl?: string;
}

/** `services/host/dist/config.js` is three levels below the repo root. */
export const REPO_ROOT = resolve(fileURLToPath(new URL('../../..', import.meta.url)));

function absolute(value: string, name: string): string {
  if (!isAbsolute(value)) throw new Error(`${name} must be an absolute path`);
  return value;
}

/** Read a working-window env var (token count) as a {@link ContextWindow}, or use `fallback`. */
function windowEnv(
  raw: string | undefined,
  fallback: ContextWindow,
  name: string,
  stops: string,
): ContextWindow {
  if (raw === undefined || raw === '') return fallback;
  const value = Number(raw);
  if (!isContextWindow(value)) throw new Error(`${name} must be one of ${stops}`);
  return value;
}

/** Read a boolean env var: `1`, `true`, `yes`, `on` (any case) are true; anything else is false. */
function boolEnv(raw: string | undefined): boolean {
  return raw !== undefined && ['1', 'true', 'yes', 'on'].includes(raw.trim().toLowerCase());
}

function defaultSsh(tool: 'ssh' | 'ssh-keygen', env: NodeJS.ProcessEnv): string {
  if (process.platform === 'win32') {
    const root = env.SystemRoot ?? 'C:\\Windows';
    const bundled = join(root, 'System32', 'OpenSSH', `${tool}.exe`);
    if (existsSync(bundled)) return bundled;
  }
  return tool;
}

export function loadConfig(env: NodeJS.ProcessEnv = process.env): HostConfig {
  const repoRoot = REPO_ROOT;
  const home =
    env.LURAD_HOME !== undefined && env.LURAD_HOME !== ''
      ? absolute(env.LURAD_HOME, 'LURAD_HOME')
      : join(homedir(), '.lurad');
  const envFile =
    env.LURAD_ENV_FILE !== undefined && env.LURAD_ENV_FILE !== ''
      ? absolute(env.LURAD_ENV_FILE, 'LURAD_ENV_FILE')
      : join(repoRoot, '.env');

  const effort = env.LURAD_EFFORT ?? 'high';
  if (!(EFFORTS as readonly string[]).includes(effort)) {
    throw new Error(`LURAD_EFFORT must be one of ${EFFORTS.join(', ')}`);
  }
  const portText = env.LURAD_HOST_PORT ?? '';
  const port = portText === '' ? 0 : Number(portText);
  if (!Number.isInteger(port) || port < 0 || port > 65535) {
    throw new Error('LURAD_HOST_PORT must be 0 to 65535');
  }

  const stops = CONTEXT_WINDOWS.join(', ');
  const contextWindowCeiling = windowEnv(
    env.LURAD_CONTEXT_WINDOW_CEILING,
    MAX_CONTEXT_WINDOW,
    'LURAD_CONTEXT_WINDOW_CEILING',
    stops,
  );
  // The student's choice is clamped to the course ceiling, so a lower ceiling always wins.
  const chosenWindow = windowEnv(
    env.LURAD_CONTEXT_WINDOW,
    DEFAULT_CONTEXT_WINDOW,
    'LURAD_CONTEXT_WINDOW',
    stops,
  );
  const contextWindow = chosenWindow <= contextWindowCeiling ? chosenWindow : contextWindowCeiling;

  const fromFile =
    env.DEEPSEEK_API_KEY !== undefined && env.DEEPSEEK_API_KEY !== '' ? {} : readEnvFile(envFile);
  const upstreamApiKey = env.DEEPSEEK_API_KEY ?? fromFile.DEEPSEEK_API_KEY ?? '';
  if (upstreamApiKey === '') {
    throw new Error(`DEEPSEEK_API_KEY is not set in the environment or in ${envFile}`);
  }
  const upstreamBaseUrl = env.LURAD_GATEWAY_UPSTREAM_URL;

  const agentProfile = env.LURAD_AGENT_PROFILE ?? 'lurad';
  if (!(AGENT_PROFILES as readonly string[]).includes(agentProfile)) {
    throw new Error(`LURAD_AGENT_PROFILE must be one of ${AGENT_PROFILES.join(', ')}`);
  }

  return {
    repoRoot,
    agentProfile: agentProfile as AgentProfile,
    stateDir: join(home, 'host'),
    dshDir:
      env.LURAD_DSH_DIR !== undefined && env.LURAD_DSH_DIR !== ''
        ? absolute(env.LURAD_DSH_DIR, 'LURAD_DSH_DIR')
        : join(repoRoot, 'vendor', 'dsh'),
    labsDir:
      env.LURAD_LABS_DIR !== undefined && env.LURAD_LABS_DIR !== ''
        ? absolute(env.LURAD_LABS_DIR, 'LURAD_LABS_DIR')
        : join(repoRoot, 'labs'),
    model:
      env.LURAD_MODEL !== undefined && env.LURAD_MODEL !== '' ? env.LURAD_MODEL : 'deepseek-flash',
    effort: effort as Effort,
    contextWindow,
    contextWindowCeiling,
    learnMode: boolEnv(env.LURAD_LEARN_MODE),
    port,
    docker: env.LURAD_DOCKER !== undefined && env.LURAD_DOCKER !== '' ? env.LURAD_DOCKER : 'docker',
    ssh:
      env.LURAD_SSH !== undefined && env.LURAD_SSH !== '' ? env.LURAD_SSH : defaultSsh('ssh', env),
    sshKeygen:
      env.LURAD_SSH_KEYGEN !== undefined && env.LURAD_SSH_KEYGEN !== ''
        ? env.LURAD_SSH_KEYGEN
        : defaultSsh('ssh-keygen', env),
    upstreamApiKey,
    ...(upstreamBaseUrl !== undefined && upstreamBaseUrl !== '' ? { upstreamBaseUrl } : {}),
  };
}
