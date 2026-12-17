import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { afterEach, describe, expect, it } from 'vitest';

import { ExerciseCatalog, parseExercise } from '../src/exercise.js';

const valid = {
  id: 'demo',
  title: 'Demo',
  summary: 'A demo exercise.',
  attackBox: { image: 'attack-box' },
  targets: [{ name: 'web', image: 'hello-target' }],
  scope: [{ host: 'web', ports: [80, 443] }],
};

describe('parseExercise', () => {
  it('accepts a valid definition', () => {
    expect(parseExercise(valid, 'demo')).toEqual(valid);
  });

  it.each([
    ['not an object', [], /not an object/],
    ['id differs from folder', { ...valid, id: 'other' }, /folder is "demo"/],
    ['bad id', { ...valid, id: 'Demo' }, /"id"/],
    ['empty title', { ...valid, title: ' ' }, /"title"/],
    ['no attack box', { ...valid, attackBox: undefined }, /"attackBox"/],
    ['image with a slash', { ...valid, attackBox: { image: '../x' } }, /"image"/],
    ['no targets', { ...valid, targets: [] }, /"targets"/],
    ['target named box', { ...valid, targets: [{ name: 'box', image: 'x' }] }, /attack box/],
    ['duplicate targets', { ...valid, targets: [valid.targets[0], valid.targets[0]] }, /unique/],
    ['scope host not a target', { ...valid, scope: [{ host: 'other', ports: [1] }] }, /not one of/],
    ['port out of range', { ...valid, scope: [{ host: 'web', ports: [70000] }] }, /"ports"/],
    ['fractional port', { ...valid, scope: [{ host: 'web', ports: [80.5] }] }, /"ports"/],
    ['empty ports', { ...valid, scope: [{ host: 'web', ports: [] }] }, /"ports"/],
  ])('rejects %s', (_label, value, message) => {
    expect(() => parseExercise(value, 'demo')).toThrow(message);
  });
});

describe('ExerciseCatalog', () => {
  const dirs: string[] = [];
  afterEach(() => {
    for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
  });

  it('reads the hello-lab exercise from this repo', async () => {
    const catalog = new ExerciseCatalog(
      fileURLToPath(new URL('../../../labs/exercises', import.meta.url)),
    );
    const hello = await catalog.get('hello-lab');
    expect(hello).toMatchObject({
      id: 'hello-lab',
      attackBox: { image: 'attack-box' },
      targets: [{ name: 'target' }],
    });
    expect((await catalog.list()).map((exercise) => exercise.id)).toContain('hello-lab');
  });

  it('returns undefined for a missing or malformed id and throws for a broken file', async () => {
    const root = mkdtempSync(join(tmpdir(), 'lurad-ex-'));
    dirs.push(root);
    mkdirSync(join(root, 'broken'));
    writeFileSync(join(root, 'broken', 'exercise.json'), '{ not json');
    mkdirSync(join(root, 'Not-Valid'));
    const catalog = new ExerciseCatalog(root);
    expect(await catalog.get('missing')).toBeUndefined();
    expect(await catalog.get('../etc')).toBeUndefined();
    await expect(catalog.get('broken')).rejects.toThrow(SyntaxError);
  });
});
