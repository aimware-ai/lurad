import { execFileSync } from 'node:child_process';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { generateSshKeyPair } from '@lurad/lab-controller';
import { describe, expect, it } from 'vitest';

import { sshFingerprint } from '../src/terminal.js';

const blobOf = (publicKey: string) => Buffer.from(publicKey.split(' ')[1] ?? '', 'base64');

describe('sshFingerprint', () => {
  it('matches the fingerprint the Lab Controller pins', () => {
    const pair = generateSshKeyPair('t');
    expect(sshFingerprint(blobOf(pair.publicKey))).toBe(pair.fingerprint);
  });

  it('matches ssh-keygen', (context) => {
    const pair = generateSshKeyPair('t');
    const file = join(mkdtempSync(join(tmpdir(), 'lurad-fp-')), 'key.pub');
    writeFileSync(file, `${pair.publicKey}\n`);
    let output: string;
    try {
      output = execFileSync('ssh-keygen', ['-l', '-E', 'sha256', '-f', file], { encoding: 'utf8' });
    } catch {
      context.skip();
      return;
    }
    expect(output.split(' ')[1]).toBe(sshFingerprint(blobOf(pair.publicKey)));
  });
});
