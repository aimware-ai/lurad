import { createLogger } from '@lurad/log';
import { describe, expect, it } from 'vitest';

import { DockerLabBackend, LABEL, parseScopeLabel } from '../src/docker/backend.js';
import type { LabImages } from '../src/docker/images.js';
import { LabError } from '../src/errors.js';
import type { Exercise, ExerciseCatalog, WorkspaceSeed } from '../src/exercise.js';
import { fingerprintOf } from '../src/ssh-keys.js';
import { FakeDocker } from './fake-docker.js';

const exercise: Exercise = {
  id: 'hello-lab',
  title: 'Hello lab',
  summary: 'x',
  attackBox: { image: 'attack-box' },
  targets: [
    { name: 'target', image: 'hello-target' },
    { name: 'db', image: 'hello-target' },
  ],
  scope: [{ host: 'target', ports: [8080] }],
};

function setup(seed: WorkspaceSeed = { files: [] }) {
  const docker = new FakeDocker();
  const images = {
    ensure: (name: string) => Promise.resolve(`lurad-lab/${name}:0123456789abcdef`),
  } as unknown as LabImages;
  const exercises = {
    get: (id: string) => Promise.resolve(id === exercise.id ? exercise : undefined),
    workspace: () => Promise.resolve(seed),
  } as unknown as ExerciseCatalog;
  let n = 0;
  const make = () =>
    new DockerLabBackend({
      docker,
      images,
      exercises,
      log: createLogger('test', { write: () => undefined }),
      newLabId: () => `lab-${String((n += 1))}`,
      now: () => new Date('2026-12-17T00:00:00.000Z'),
    });
  return { docker, backend: make(), make };
}

const HARDENING = [
  '--read-only',
  '--cap-drop',
  'ALL',
  '--security-opt',
  'no-new-privileges',
  '--pids-limit',
  '--memory',
  '--cpus',
];

describe('DockerLabBackend.create', () => {
  it('builds an internal network, the targets and a locked-down attack box', async () => {
    const { docker, backend } = setup();
    const lab = await backend.create(exercise);
    expect(lab).toEqual({
      id: 'lab-1',
      exercise: 'hello-lab',
      status: 'running',
      createdAt: '2026-12-17T00:00:00.000Z',
      workdir: '/home/student/work',
      machines: [
        { name: 'box', role: 'attack-box', running: true },
        { name: 'db', role: 'target', running: true },
        { name: 'target', role: 'target', running: true },
      ],
      scope: [{ host: 'target', ports: [8080] }],
    });
    const [network] = [...docker.networks.values()];
    expect(network?.args).toContain('--internal');
    expect(network?.name).toBe('lurad-lab-1');

    expect(docker.runs).toHaveLength(3);
    for (const run of docker.runs) {
      for (const flag of HARDENING) expect(run).toContain(flag);
      expect(run).not.toContain('--privileged');
      expect(run).not.toContain('--publish');
      expect(run).not.toContain('-p');
      expect(run.join(' ')).not.toMatch(/docker\.sock/);
      expect(run[run.indexOf('--network') + 1]).toBe('lurad-lab-1');
    }
    const target = docker.runs.find((run) => run.includes('lurad-lab-1-t-target')) ?? [];
    expect(target[target.indexOf('--network-alias') + 1]).toBe('target');
    const box = docker.runs.find((run) => run.includes('lurad-lab-1-box')) ?? [];
    expect(box).toContain('lurad-lab-1-home:/home/student');
    expect(box.join(' ')).toContain(
      '/etc/lurad/ssh:rw,nosuid,nodev,noexec,uid=1000,gid=1000,mode=0700',
    );
  });

  it('passes key material only on stdin, never in arguments', async () => {
    const { docker, backend } = setup();
    await backend.create(exercise);
    const allArgs = [...docker.runs, ...docker.execs.map((exec) => exec.args)].flat().join(' ');
    expect(allArgs).not.toContain('PRIVATE KEY');
    const writes = docker.execs.filter((exec) => exec.stdin !== undefined && exec.stdin !== '');
    expect(writes.map((exec) => exec.args.at(-1))).toEqual([
      "umask 077 && cat > '/etc/lurad/ssh/host_ed25519'",
      "umask 077 && cat > '/etc/lurad/ssh/authorized_keys'",
    ]);
    for (const write of writes)
      expect(write.args).toEqual(expect.arrayContaining(['--user', 'student']));
    expect(writes[0]?.stdin).toMatch(/^-----BEGIN OPENSSH PRIVATE KEY-----/);
    expect(writes[1]?.stdin).toMatch(/^ssh-ed25519 \S+ lurad-client@lab-1\n$/);
  });

  it('seeds the workspace as the student, then runs setup.sh there', async () => {
    const { docker, backend } = setup({
      files: [
        { path: 'notes.txt', content: Buffer.from('hi\n'), executable: false },
        { path: 'tools/bin/run', content: Buffer.from('#!/bin/sh\n'), executable: true },
      ],
      setup: 'git init -q repo\n',
    });
    await backend.create(exercise);
    const tar = docker.execs.find((exec) => exec.args.includes('tar'));
    expect(tar?.args).toEqual([
      'exec',
      '--interactive',
      '--user',
      'student',
      '--workdir',
      '/home/student/work',
      'lurad-lab-1-box',
      'tar',
      '-x',
      '-f',
      '-',
    ]);
    const archive = Buffer.from(tar?.stdin as Uint8Array);
    // Parent folders first (tools, tools/bin), then the files, each with its mode.
    const names: string[] = [];
    for (let at = 0; at + 512 <= archive.length;) {
      const name = archive
        .subarray(at, at + 100)
        .toString('utf8')
        .replace(/\0.*$/s, '');
      if (name === '') break;
      const mode = archive.subarray(at + 100, at + 107).toString('utf8');
      const size = parseInt(archive.subarray(at + 124, at + 135).toString('utf8'), 8);
      names.push(`${name} ${mode}`);
      at += 512 + Math.ceil(size / 512) * 512;
    }
    expect(names).toEqual([
      'tools 0000755',
      'tools/bin 0000755',
      'notes.txt 0000644',
      'tools/bin/run 0000755',
    ]);
    const script = docker.execs.find((exec) => exec.args.at(-2) === 'bash');
    expect(script?.args).toEqual(
      expect.arrayContaining(['--user', 'student', '--workdir', '/home/student/work']),
    );
    expect(script?.stdin).toBe('git init -q repo\n');
    const tarIndex = tar === undefined ? -1 : docker.execs.indexOf(tar);
    const scriptIndex = script === undefined ? -1 : docker.execs.indexOf(script);
    expect(tarIndex).toBeGreaterThanOrEqual(0);
    expect(scriptIndex).toBeGreaterThan(tarIndex);
  });

  it('gives a system target default capabilities and a writable root, and nothing else', async () => {
    const { docker, backend } = setup();
    await backend.create({
      ...exercise,
      targets: [
        { name: 'target', image: 'hello-target' },
        { name: 'db', image: 'ssh-target', system: true },
      ],
    });
    const run = (name: string) =>
      docker.runs.find((args) => args.includes(`lurad-lab-1-t-${name}`)) ?? [];
    expect(run('db')).not.toContain('--cap-drop');
    expect(run('db')).not.toContain('--read-only');
    expect(run('db')).not.toContain('no-new-privileges');
    expect(run('db')).toEqual(
      expect.arrayContaining(['--network', 'lurad-lab-1', '--pids-limit', '--memory']),
    );
    expect(run('target')).toEqual(expect.arrayContaining(['--cap-drop', 'ALL', '--read-only']));
    const box = docker.runs.find((args) => args.includes('lurad-lab-1-box')) ?? [];
    expect(box).toEqual(
      expect.arrayContaining(['--cap-drop', 'ALL', '--read-only', 'no-new-privileges']),
    );
  });

  it('runs no seeding commands for an exercise without a workspace', async () => {
    const { docker, backend } = setup();
    await backend.create(exercise);
    expect(
      docker.execs.some((exec) => exec.args.includes('tar') || exec.args.includes('bash')),
    ).toBe(false);
  });

  it('removes the lab when setup.sh fails', async () => {
    const { docker, backend } = setup({ files: [], setup: 'exit 3\n' });
    docker.failWhen = (args) => args.at(-2) === 'bash';
    const failure = await backend.create(exercise).catch((error: unknown) => error);
    expect((failure as LabError).code).toBe('backend_failed');
    expect(docker.containers.size + docker.networks.size + docker.volumes.size).toBe(0);
  });

  it('removes everything it made when a step fails', async () => {
    const { docker, backend } = setup();
    docker.failNext = ['exec'];
    const failure = await backend.create(exercise).catch((error: unknown) => error);
    expect(failure).toBeInstanceOf(LabError);
    expect((failure as LabError).code).toBe('backend_failed');
    expect(docker.containers.size + docker.networks.size + docker.volumes.size).toBe(0);
  });
});

describe('DockerLabBackend.access', () => {
  it('returns the transport, the pinned host key and a stable client key', async () => {
    const { docker, backend } = setup();
    await backend.create(exercise);
    const access = await backend.access('lab-1');
    expect(access.transport).toEqual(['docker', 'exec', '-i', 'lurad-lab-1-box', 'lurad-sshd']);
    expect(access.user).toBe('student');
    const box = [...docker.containers.values()].find((c) => c.name === 'lurad-lab-1-box');
    expect(access.hostKey.publicKey).toBe(box?.labels[LABEL.hostKey]);
    expect(access.hostKey.fingerprint).toBe(fingerprintOf(access.hostKey.publicKey));
    const authorized = docker.execs.find((exec) => exec.args.at(-1)?.includes('authorized_keys'));
    expect(authorized?.stdin).toBe(`${access.clientKey.publicKey}\n`);
    expect((await backend.access('lab-1')).clientKey).toEqual(access.clientKey);
  });

  it('issues a new client key after a controller restart', async () => {
    const { docker, backend, make } = setup();
    await backend.create(exercise);
    const before = await backend.access('lab-1');
    const writesBefore = docker.execs.length;
    const after = await make().access('lab-1');
    expect(after.clientKey.publicKey).not.toBe(before.clientKey.publicKey);
    expect(after.hostKey).toEqual(before.hostKey);
    expect(docker.execs.at(-1)?.stdin).toBe(`${after.clientKey.publicKey}\n`);
    expect(docker.execs.length).toBe(writesBefore + 1);
  });

  it('refuses unknown labs and stopped boxes', async () => {
    const { docker, backend } = setup();
    await expect(backend.access('lab-9')).rejects.toMatchObject({ code: 'not_found' });
    await expect(backend.access('../x')).rejects.toMatchObject({ code: 'not_found' });
    await backend.create(exercise);
    for (const container of docker.containers.values())
      if (container.name.endsWith('-box')) container.running = false;
    await expect(backend.access('lab-1')).rejects.toMatchObject({ code: 'not_running' });
    expect((await backend.get('lab-1'))?.status).toBe('degraded');
  });
});

describe('DockerLabBackend lifecycle', () => {
  it('lists, resets under the same id with a new host key, and deletes', async () => {
    const { docker, backend } = setup();
    await backend.create(exercise);
    await backend.create(exercise);
    expect((await backend.list()).map((lab) => lab.id)).toEqual(['lab-1', 'lab-2']);

    const before = await backend.access('lab-1');
    const reset = await backend.reset('lab-1');
    expect(reset.id).toBe('lab-1');
    expect(reset.status).toBe('running');
    expect((await backend.access('lab-1')).hostKey.publicKey).not.toBe(before.hostKey.publicKey);

    expect(await backend.delete('lab-1')).toBe(true);
    expect(await backend.delete('lab-1')).toBe(false);
    expect(await backend.get('lab-1')).toBeUndefined();
    expect((await backend.list()).map((lab) => lab.id)).toEqual(['lab-2']);
    expect([...docker.networks.values()].map((network) => network.name)).toEqual(['lurad-lab-2']);
    expect([...docker.volumes.values()].map((volume) => volume.name)).toEqual(['lurad-lab-2-home']);
    await expect(backend.reset('lab-1')).rejects.toMatchObject({ code: 'not_found' });
  });

  it('refuses a second operation on a lab while one is running', async () => {
    const { backend } = setup();
    await backend.create(exercise);
    const reset = backend.reset('lab-1');
    await expect(backend.delete('lab-1')).rejects.toMatchObject({ code: 'busy' });
    await reset;
    expect(await backend.delete('lab-1')).toBe(true);
  });

  it('stores the exercise scope as a label and round-trips it onto the summary', async () => {
    const { docker, backend } = setup();
    await backend.create(exercise);
    // The scope label is written on every container as one JSON value.
    for (const run of docker.runs) {
      expect(run).toContain('--label');
      expect(run).toContain(`${LABEL.scope}=[{"host":"target","ports":[8080]}]`);
    }
    expect((await backend.get('lab-1'))?.scope).toEqual([{ host: 'target', ports: [8080] }]);
    expect((await backend.list())[0]?.scope).toEqual([{ host: 'target', ports: [8080] }]);
  });
});

describe('parseScopeLabel', () => {
  it('reads a valid scope label', () => {
    expect(parseScopeLabel('[{"host":"web","ports":[8080,9000]}]')).toEqual([
      { host: 'web', ports: [8080, 9000] },
    ]);
  });

  it('falls back to empty scope for a missing or malformed label', () => {
    expect(parseScopeLabel(undefined)).toEqual([]);
    expect(parseScopeLabel('not json')).toEqual([]);
    expect(parseScopeLabel('{}')).toEqual([]);
    expect(parseScopeLabel('[{"host":"web"}]')).toEqual([]);
    expect(parseScopeLabel('[{"host":"web","ports":[0]}]')).toEqual([]);
    expect(parseScopeLabel('[{"host":"","ports":[80]}]')).toEqual([]);
  });

  it('drops only the malformed entries, keeping the rest', () => {
    expect(parseScopeLabel('[{"host":"web","ports":[80]},{"host":"x","ports":[70000]}]')).toEqual([
      { host: 'web', ports: [80] },
    ]);
  });
});
