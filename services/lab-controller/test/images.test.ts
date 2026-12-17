import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { createLogger } from '@lurad/log';
import { afterEach, describe, expect, it } from 'vitest';

import type { DockerCli, DockerResult } from '../src/docker/cli.js';
import { contextHash, LabImages } from '../src/docker/images.js';

const quiet = createLogger('test', { write: () => undefined });
const dirs: string[] = [];

function context(files: Record<string, string>): string {
  const dir = mkdtempSync(join(tmpdir(), 'lurad-img-'));
  dirs.push(dir);
  for (const [path, content] of Object.entries(files)) {
    mkdirSync(join(dir, path, '..'), { recursive: true });
    writeFileSync(join(dir, path), content);
  }
  return dir;
}

afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

describe('contextHash', () => {
  it('is stable and changes with any file name or content', async () => {
    const a = await contextHash(context({ Dockerfile: 'FROM x', 'sub/a.txt': '1' }));
    expect(await contextHash(context({ Dockerfile: 'FROM x', 'sub/a.txt': '1' }))).toBe(a);
    expect(await contextHash(context({ Dockerfile: 'FROM x', 'sub/a.txt': '2' }))).not.toBe(a);
    expect(await contextHash(context({ Dockerfile: 'FROM x', 'sub/b.txt': '1' }))).not.toBe(a);
  });

  it('rejects an empty context', async () => {
    await expect(contextHash(context({}))).rejects.toThrow(/empty/);
  });
});

describe('LabImages', () => {
  function fakeDocker(present: boolean) {
    const calls: string[][] = [];
    const docker: DockerCli = {
      run: (args) => {
        calls.push([...args]);
        const result: DockerResult = {
          code: args[0] === 'image' ? (present ? 0 : 1) : 0,
          stdout: '',
          stderr: '',
        };
        return new Promise((resolve) =>
          setTimeout(() => {
            resolve(result);
          }, 5),
        );
      },
    };
    return { docker, calls };
  }

  it('builds a missing image once, even when asked twice at the same time', async () => {
    const root = context({ 'attack-box/Dockerfile': 'FROM x' });
    const { docker, calls } = fakeDocker(false);
    const images = new LabImages(docker, root, quiet);
    const [a, b] = await Promise.all([images.ensure('attack-box'), images.ensure('attack-box')]);
    expect(a).toBe(b);
    expect(a).toMatch(/^lurad-lab\/attack-box:[0-9a-f]{16}$/);
    expect(calls.filter((call) => call[0] === 'build')).toHaveLength(1);
    const build = calls.find((call) => call[0] === 'build') ?? [];
    expect(build).toEqual([
      'build',
      '--pull=false',
      '--label',
      'dev.lurad.image=attack-box',
      '--tag',
      a,
      join(root, 'attack-box'),
    ]);
  });

  it('does not rebuild an image that exists', async () => {
    const root = context({ 'attack-box/Dockerfile': 'FROM x' });
    const { docker, calls } = fakeDocker(true);
    await new LabImages(docker, root, quiet).ensure('attack-box');
    expect(calls.map((call) => call[0])).toEqual(['image']);
  });

  it('refuses image names that could leave the images folder', async () => {
    const { docker } = fakeDocker(true);
    await expect(
      new LabImages(docker, context({ a: 'x' }), quiet).ensure('../etc'),
    ).rejects.toThrow(TypeError);
  });
});
