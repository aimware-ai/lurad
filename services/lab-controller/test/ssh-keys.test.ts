import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { describe, expect, it } from 'vitest';

import { fingerprintOf, generateSshKeyPair } from '../src/ssh-keys.js';

function hasSshKeygen(): boolean {
  try {
    execFileSync('ssh-keygen', ['-?'], { stdio: 'ignore' });
    return true;
  } catch (error) {
    // ssh-keygen exits non-zero for -? but exists; ENOENT means it is missing.
    return (error as NodeJS.ErrnoException).code !== 'ENOENT';
  }
}

describe('generateSshKeyPair', () => {
  it('produces OpenSSH public and private key text', () => {
    const pair = generateSshKeyPair('lurad test');
    expect(pair.publicKey).toMatch(
      /^ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAI[A-Za-z0-9+/]{43} lurad test$/,
    );
    expect(pair.privateKey).toMatch(
      /^-----BEGIN OPENSSH PRIVATE KEY-----\n[A-Za-z0-9+/=\n]+\n-----END OPENSSH PRIVATE KEY-----\n$/,
    );
    expect(pair.privateKey.split('\n').every((line) => line.length <= 70)).toBe(true);
    expect(pair.fingerprint).toMatch(/^SHA256:[A-Za-z0-9+/]{43}$/);
  });

  it('makes a different key every time', () => {
    const a = generateSshKeyPair('a');
    const b = generateSshKeyPair('a');
    expect(a.publicKey).not.toBe(b.publicKey);
    expect(a.privateKey).not.toBe(b.privateKey);
  });

  it('omits an empty comment and rejects a multi-line one', () => {
    expect(generateSshKeyPair('').publicKey).toMatch(/^ssh-ed25519 \S+$/);
    expect(() => generateSshKeyPair('a\nb')).toThrow(TypeError);
  });

  it.skipIf(!hasSshKeygen())(
    'is read by ssh-keygen, which agrees on the public key and fingerprint',
    () => {
      const dir = mkdtempSync(join(tmpdir(), 'lurad-keys-'));
      try {
        const pair = generateSshKeyPair('lurad test');
        const file = join(dir, 'key');
        writeFileSync(file, pair.privateKey, { mode: 0o600 });
        writeFileSync(`${file}.pub`, `${pair.publicKey}\n`);
        const derived = execFileSync('ssh-keygen', ['-y', '-f', file], { encoding: 'utf8' }).trim();
        expect(derived.split(' ').slice(0, 2)).toEqual(pair.publicKey.split(' ').slice(0, 2));
        const listed = execFileSync('ssh-keygen', ['-l', '-E', 'sha256', '-f', `${file}.pub`], {
          encoding: 'utf8',
        });
        expect(listed).toContain(pair.fingerprint);
      } finally {
        rmSync(dir, { recursive: true, force: true });
      }
    },
  );
});

describe('fingerprintOf', () => {
  it('matches the value ssh-keygen prints for a known key', () => {
    // Fixed public key; fingerprint from `ssh-keygen -lf` (OpenSSH 10.6).
    const line =
      'ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIOU6b0K044aA+Z1WpQrbbMAMyBM2cK+LHfRB4rlTDy5O test';
    expect(fingerprintOf(line)).toBe('SHA256:0M7v3FsL2Oa6N3uBpnueP7Wu21DwaxQrLGVi10i+1wk');
  });

  it('rejects text that is not a public key line', () => {
    expect(() => fingerprintOf('nonsense')).toThrow(TypeError);
    expect(() => fingerprintOf('ssh-ed25519 not*base64')).toThrow(TypeError);
  });
});
