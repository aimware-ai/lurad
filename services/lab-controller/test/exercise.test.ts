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

  it('accepts an exercise with no targets (workspace only)', () => {
    expect(parseExercise({ ...valid, targets: [], scope: [] }, 'demo').targets).toEqual([]);
  });

  it('keeps the system flag only when set', () => {
    const parsed = parseExercise(
      { ...valid, targets: [{ name: 'web', image: 'ssh-target', system: true }] },
      'demo',
    );
    expect(parsed.targets).toEqual([{ name: 'web', image: 'ssh-target', system: true }]);
  });

  it.each([
    ['not an object', [], /not an object/],
    ['id differs from folder', { ...valid, id: 'other' }, /folder is "demo"/],
    ['bad id', { ...valid, id: 'Demo' }, /"id"/],
    ['empty title', { ...valid, title: ' ' }, /"title"/],
    ['no attack box', { ...valid, attackBox: undefined }, /"attackBox"/],
    ['image with a slash', { ...valid, attackBox: { image: '../x' } }, /"image"/],
    [
      'too many targets',
      {
        ...valid,
        targets: Array.from({ length: 17 }, (_, i) => ({ name: `t${String(i)}`, image: 'x' })),
        scope: [],
      },
      /"targets"/,
    ],
    [
      'system not true',
      { ...valid, targets: [{ name: 'web', image: 'x', system: false }] },
      /"system"/,
    ],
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

describe('ExerciseCatalog.workspace', () => {
  let root: string | undefined;
  afterEach(() => {
    if (root !== undefined) rmSync(root, { recursive: true, force: true });
    root = undefined;
  });

  function make(): string {
    root = mkdtempSync(join(tmpdir(), 'lurad-ws-'));
    mkdirSync(join(root, 'demo'));
    writeFileSync(join(root, 'demo', 'exercise.json'), JSON.stringify(valid));
    return root;
  }

  it('is empty without a workspace folder or setup.sh', async () => {
    expect(await new ExerciseCatalog(make()).workspace('demo')).toEqual({ files: [] });
  });

  it('reads files in order, marks scripts executable, and reads setup.sh', async () => {
    const at = make();
    mkdirSync(join(at, 'demo', 'workspace', 'tools', 'bin'), { recursive: true });
    writeFileSync(join(at, 'demo', 'workspace', 'b.txt'), 'b');
    writeFileSync(join(at, 'demo', 'workspace', 'a.sh'), 'echo a');
    writeFileSync(join(at, 'demo', 'workspace', 'tools', 'bin', 'go'), 'x');
    writeFileSync(join(at, 'demo', 'setup.sh'), 'git init\n');
    const seed = await new ExerciseCatalog(at).workspace('demo');
    expect(seed.files.map((file) => [file.path, file.executable])).toEqual([
      ['a.sh', true],
      ['b.txt', false],
      ['tools/bin/go', true],
    ]);
    expect(Buffer.from(seed.files[1]?.content ?? []).toString()).toBe('b');
    expect(seed.setup).toBe('git init\n');
  });

  it('refuses a workspace over the size limit and malformed ids', async () => {
    const at = make();
    mkdirSync(join(at, 'demo', 'workspace'));
    writeFileSync(join(at, 'demo', 'workspace', 'huge.bin'), Buffer.alloc(16 * 1024 * 1024 + 1));
    await expect(new ExerciseCatalog(at).workspace('demo')).rejects.toThrow(
      'larger than the limit',
    );
    await expect(new ExerciseCatalog(at).workspace('../demo')).rejects.toThrow('malformed');
  });
});
