/**
 * Environments for the Host's child processes, and reading the git-ignored `.env` file.
 *
 * A child never inherits the Host's environment wholesale: it gets the operating-system
 * variables processes need to run (an allowlist), plus what the Host passes on purpose. That
 * keeps the provider API key, which only the gateway needs, out of dsh and every lab command.
 */
import { readFileSync } from 'node:fs';
import { parseEnv } from 'node:util';

/**
 * Variables a child may inherit. Windows needs more than PATH: `SystemRoot` for its DLLs,
 * `ProgramData` for OpenSSH's system configuration (without it `ssh.exe` exits 255 silently),
 * profile folders for per-user state. Docker variables let the `docker` CLI find its engine.
 */
const INHERITED = [
  'PATH',
  'PATHEXT',
  'SystemRoot',
  'SystemDrive',
  'windir',
  'ComSpec',
  'ProgramData',
  'ProgramFiles',
  'ProgramFiles(x86)',
  'ProgramW6432',
  'CommonProgramFiles',
  'TEMP',
  'TMP',
  'TMPDIR',
  'HOME',
  'USERPROFILE',
  'HOMEDRIVE',
  'HOMEPATH',
  'APPDATA',
  'LOCALAPPDATA',
  'USER',
  'USERNAME',
  'LOGNAME',
  'LANG',
  'LC_ALL',
  'LC_CTYPE',
  'TZ',
  'XDG_RUNTIME_DIR',
  'DOCKER_HOST',
  'DOCKER_CONTEXT',
  'DOCKER_CONFIG',
  'DOCKER_CERT_PATH',
  'DOCKER_TLS_VERIFY',
  'LURAD_LOG_LEVEL',
] as const;

/**
 * The allowlisted part of `source` (on Windows, `process.env` looks names up case-insensitively,
 * so `SystemRoot` finds `SYSTEMROOT`), with `extra` on top. An `undefined` in `extra` removes.
 */
export function childEnv(
  extra: Readonly<Record<string, string | undefined>> = {},
  source: NodeJS.ProcessEnv = process.env,
): Record<string, string> {
  const env: Record<string, string> = {};
  for (const name of INHERITED) {
    const value = source[name];
    if (value !== undefined && value !== '') env[name] = value;
  }
  for (const [name, value] of Object.entries(extra)) {
    if (value === undefined) Reflect.deleteProperty(env, name);
    else env[name] = value;
  }
  return env;
}

/**
 * Read a `.env` file without touching `process.env`. A missing file reads as empty; any other
 * failure is thrown. Values are never logged.
 */
export function readEnvFile(path: string): Record<string, string> {
  let text: string;
  try {
    text = readFileSync(path, 'utf8');
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return {};
    throw error;
  }
  const parsed = parseEnv(text);
  const values: Record<string, string> = {};
  for (const [name, value] of Object.entries(parsed)) {
    if (typeof value === 'string') values[name] = value;
  }
  return values;
}
