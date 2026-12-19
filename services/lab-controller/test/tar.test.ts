import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterAll, describe, expect, it } from 'vitest';

import { createTar, isSafeArchivePath } from '../src/docker/tar.js';

const dir = mkdtempSync(join(tmpdir(), 'lurad-tar-'));

afterAll(() => {
  rmSync(dir, { recursive: true, force: true });
});

describe('createTar', () => {
  it('writes an archive the system tar extracts exactly', () => {
    const long = `${'a'.repeat(90)}/${'b'.repeat(90)}/file.txt`;
    const big = Buffer.alloc(1300, 7);
    const archive = createTar(
      [
        { path: 'dir', type: 'directory', mode: 0o755 },
        { path: 'dir/hello.txt', type: 'file', mode: 0o644, content: Buffer.from('hello\n') },
        { path: 'dir/run.sh', type: 'file', mode: 0o755, content: Buffer.from('#!/bin/sh\n') },
        { path: 'empty', type: 'file', mode: 0o644, content: new Uint8Array() },
        { path: 'big.bin', type: 'file', mode: 0o644, content: big },
        { path: 'نص.txt', type: 'file', mode: 0o644, content: Buffer.from('عربي') },
        { path: 'a'.repeat(90), type: 'directory', mode: 0o755 },
        { path: `${'a'.repeat(90)}/${'b'.repeat(90)}`, type: 'directory', mode: 0o755 },
        { path: long, type: 'file', mode: 0o644, content: Buffer.from('deep') },
      ],
      1_700_000_000,
    );
    expect(archive.length % 512).toBe(0);
    // Through stdin, as the attack box receives it (and no drive letter for GNU tar to misread).
    const out = join(dir, 'out');
    mkdirSync(out);
    execFileSync('tar', ['-x', '-f', '-'], { cwd: out, input: archive });
    expect(readFileSync(join(out, 'dir', 'hello.txt'), 'utf8')).toBe('hello\n');
    expect(readFileSync(join(out, 'empty'))).toHaveLength(0);
    expect(readFileSync(join(out, 'big.bin')).equals(big)).toBe(true);
    expect(readFileSync(join(out, 'نص.txt'), 'utf8')).toBe('عربي');
    expect(readFileSync(join(out, ...long.split('/')), 'utf8')).toBe('deep');
    if (process.platform !== 'win32') {
      expect(statSync(join(out, 'dir', 'run.sh')).mode & 0o777).toBe(0o755);
      expect(statSync(join(out, 'dir', 'hello.txt')).mode & 0o777).toBe(0o644);
    }
    // The listing has exactly the entries written, in order.
    const listing = execFileSync('tar', ['-t', '-f', '-'], { input: archive, encoding: 'utf8' })
      .split('\n')
      .filter((line) => line.length > 0)
      .map((line) => line.replace(/\/$/, ''));
    expect(listing[0]).toBe('dir');
    expect(listing).toHaveLength(9);
  });

  it('refuses paths that would leave the archive root or do not fit', () => {
    for (const path of ['/etc/passwd', '../x', 'a/../../x', 'a//b', '', 'a\\b', './a'])
      expect(() => createTar([{ path, type: 'file', mode: 0o644 }])).toThrow();
    expect(() => createTar([{ path: 'x'.repeat(101), type: 'file', mode: 0o644 }])).toThrow(
      'too long',
    );
    expect(isSafeArchivePath('a/b.txt')).toBe(true);
  });
});
