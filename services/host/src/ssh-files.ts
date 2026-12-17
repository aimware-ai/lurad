/**
 * The per-lab OpenSSH files dsh's SSH execution host uses: the lab's client key, a known-hosts
 * file that pins the lab's host key, and a config whose `ProxyCommand` is the lab's transport.
 *
 * Files are written owner-only (0600 in a 0700 folder; on Windows the folder sits under the
 * user's profile, whose ACL already limits it to that user and the system, as OpenSSH requires).
 * Every value written into the config comes from `parseLabAccess`, which only lets through
 * tokens that are safe unquoted; paths are quoted.
 */
import { chmod, mkdir, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

import { TRANSPORT_TOKEN_PATTERN } from '@lurad/protocol';
import type { LabAccess } from '@lurad/protocol';

/** The SSH host alias Lurad uses for the student's lab, and dsh's execution-host handle. */
export const LAB_HOST_ALIAS = 'lab';

export interface LabSshFiles {
  readonly dir: string;
  readonly configFile: string;
  readonly identityFile: string;
  readonly knownHostsFile: string;
  /** A known-hosts file dsh owns; it records the pinned key there after verifying it. */
  readonly dshKnownHostsFile: string;
}

/** OpenSSH config paths use forward slashes on every platform and are double-quoted. */
function configPath(path: string): string {
  const forward = path.replaceAll('\\', '/');
  if (forward.includes('"') || /[\r\n]/.test(forward)) {
    throw new Error('a path for the SSH config contains a quote or a line break');
  }
  return `"${forward}"`;
}

export function sshConfigText(
  access: LabAccess,
  files: Pick<LabSshFiles, 'identityFile' | 'knownHostsFile'>,
): string {
  for (const token of access.transport) {
    if (!TRANSPORT_TOKEN_PATTERN.test(token))
      throw new Error('the lab transport has an unsafe token');
  }
  return [
    `Host ${LAB_HOST_ALIAS}`,
    `  HostName ${LAB_HOST_ALIAS}`,
    `  User ${access.user}`,
    `  IdentityFile ${configPath(files.identityFile)}`,
    '  IdentitiesOnly yes',
    '  IdentityAgent none',
    `  UserKnownHostsFile ${configPath(files.knownHostsFile)}`,
    '  GlobalKnownHostsFile none',
    '  StrictHostKeyChecking yes',
    '  CheckHostIP no',
    '  BatchMode yes',
    '  ForwardAgent no',
    '  ForwardX11 no',
    '  ClearAllForwardings yes',
    `  ProxyCommand ${access.transport.join(' ')}`,
    '',
  ].join('\n');
}

/** Write (or overwrite) the lab's SSH files under `parent/<labId>`. */
export async function writeLabSshFiles(parent: string, access: LabAccess): Promise<LabSshFiles> {
  const dir = join(parent, access.labId);
  await mkdir(dir, { recursive: true, mode: 0o700 });
  await chmod(dir, 0o700);
  const files: LabSshFiles = {
    dir,
    configFile: join(dir, 'config'),
    identityFile: join(dir, 'client_ed25519'),
    knownHostsFile: join(dir, 'known_hosts'),
    dshKnownHostsFile: join(dir, 'known_hosts_dsh'),
  };
  const write = async (path: string, text: string) => {
    await writeFile(path, text, { mode: 0o600 });
    await chmod(path, 0o600);
  };
  await write(files.identityFile, access.clientKey.privateKey);
  await write(files.knownHostsFile, `${LAB_HOST_ALIAS} ${access.hostKey.publicKey}\n`);
  // dsh records the host key it verified here; a reset lab has a new key, so start empty.
  await rm(files.dshKnownHostsFile, { force: true });
  await write(files.configFile, sshConfigText(access, files));
  return files;
}

export async function removeLabSshFiles(parent: string, labId: string): Promise<void> {
  await rm(join(parent, labId), { recursive: true, force: true });
}
