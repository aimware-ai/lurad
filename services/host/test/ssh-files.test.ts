import { mkdtempSync, readFileSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { generateSshKeyPair } from '@lurad/lab-controller';
import type { LabAccess } from '@lurad/protocol';
import { describe, expect, it } from 'vitest';

import { removeLabSshFiles, sshConfigText, writeLabSshFiles } from '../src/ssh-files.js';

function access(overrides: Partial<LabAccess> = {}): LabAccess {
  const host = generateSshKeyPair('host');
  const client = generateSshKeyPair('client');
  return {
    labId: 'lab-0123456789',
    user: 'student',
    workdir: '/home/student/work',
    transport: ['docker', 'exec', '-i', 'lurad-lab-0123456789-box', 'lurad-sshd'],
    hostKey: { publicKey: host.publicKey, fingerprint: host.fingerprint },
    clientKey: { publicKey: client.publicKey, privateKey: client.privateKey },
    ...overrides,
  };
}

describe('sshConfigText', () => {
  it('pins the host key, uses only the lab key and proxies through the transport', () => {
    const text = sshConfigText(access(), {
      identityFile: 'C:\\Users\\A B\\key',
      knownHostsFile: '/state/known_hosts',
    });
    expect(text).toContain('Host lab\n');
    expect(text).toContain('  IdentityFile "C:/Users/A B/key"\n');
    expect(text).toContain('  UserKnownHostsFile "/state/known_hosts"\n');
    for (const line of [
      'IdentitiesOnly yes',
      'IdentityAgent none',
      'StrictHostKeyChecking yes',
      'BatchMode yes',
      'ForwardAgent no',
      'ClearAllForwardings yes',
      'ProxyCommand docker exec -i lurad-lab-0123456789-box lurad-sshd',
    ]) {
      expect(text).toContain(`  ${line}\n`);
    }
  });

  it('refuses unsafe transport tokens and paths', () => {
    expect(() =>
      sshConfigText(access({ transport: ['docker', 'exec;rm -rf ~'] }), {
        identityFile: '/k',
        knownHostsFile: '/h',
      }),
    ).toThrow(/unsafe token/);
    expect(() => sshConfigText(access(), { identityFile: '/k"x', knownHostsFile: '/h' })).toThrow(
      /quote/,
    );
    expect(() =>
      sshConfigText(access(), { identityFile: '/k', knownHostsFile: '/h\nHost *' }),
    ).toThrow(/line break/);
  });
});

describe('writeLabSshFiles', () => {
  it('writes owner-only files and removes them again', async () => {
    const parent = mkdtempSync(join(tmpdir(), 'lurad-host-ssh-'));
    const lab = access();
    const files = await writeLabSshFiles(parent, lab);
    expect(files.dir).toBe(join(parent, lab.labId));
    expect(readFileSync(files.identityFile, 'utf8')).toBe(lab.clientKey.privateKey);
    expect(readFileSync(files.knownHostsFile, 'utf8')).toBe(`lab ${lab.hostKey.publicKey}\n`);
    expect(readFileSync(files.configFile, 'utf8')).toContain('ProxyCommand docker exec');
    if (process.platform !== 'win32') {
      expect(statSync(files.dir).mode & 0o777).toBe(0o700);
      for (const file of [files.identityFile, files.knownHostsFile, files.configFile]) {
        expect(statSync(file).mode & 0o777).toBe(0o600);
      }
    }
    await removeLabSshFiles(parent, lab.labId);
    expect(() => statSync(files.dir)).toThrow();
  });
});
