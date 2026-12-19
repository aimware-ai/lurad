/**
 * The Docker lab backend (decision 0005).
 *
 * One lab is: an `internal` Docker network (no route out, none to the host), the exercise's
 * targets on it, and the attack box, all locked down (read-only root, every capability
 * dropped, no-new-privileges, fixed CPU, memory and process limits). The student's workspace
 * is a volume mounted at the box's home. The box has no listening port: SSH reaches it through
 * `docker exec -i <box> sshd -i`.
 *
 * State lives only in Docker labels, so the controller can restart at any time. The client
 * key is the exception: it is held in memory and re-issued after a restart.
 */
import { randomBytes } from 'node:crypto';

import type { Logger } from '@lurad/log';
import { LAB_ID_PATTERN } from '@lurad/protocol';
import type { LabAccess, LabMachine, LabStatus, LabSummary, ScopeEntry } from '@lurad/protocol';

import type { LabBackend } from '../backend.js';
import { LabError } from '../errors.js';
import type { Exercise, ExerciseCatalog } from '../exercise.js';
import { ATTACK_BOX_NAME } from '../exercise.js';
import { fingerprintOf, generateSshKeyPair } from '../ssh-keys.js';
import type { SshKeyPair } from '../ssh-keys.js';
import type { DockerCli } from './cli.js';
import { DockerCommandError, runChecked } from './cli.js';
import type { LabImages } from './images.js';
import { createTar } from './tar.js';
import type { TarEntry } from './tar.js';

export const LABEL = {
  lab: 'dev.lurad.lab',
  exercise: 'dev.lurad.exercise',
  role: 'dev.lurad.role',
  machine: 'dev.lurad.machine',
  created: 'dev.lurad.created',
  hostKey: 'dev.lurad.hostkey',
  scope: 'dev.lurad.scope',
} as const;

/** The student account in the attack-box image (`labs/images/attack-box`). */
export const STUDENT = { user: 'student', uid: 1000, gid: 1000, home: '/home/student' } as const;
export const WORKDIR = `${STUDENT.home}/work`;
/** On the box's PATH (labs/images/attack-box/lurad-sshd): `sshd -i` with Lurad's config. */
const SSHD_LAUNCHER = 'lurad-sshd';
const SSH_DIR = '/etc/lurad/ssh';

/** Fixed per-machine limits (blueprint: fixed CPU, memory and disk per student). */
export interface LabLimits {
  readonly box: {
    readonly cpus: string;
    readonly memory: string;
    readonly pids: number;
    readonly tmp: string;
  };
  readonly target: {
    readonly cpus: string;
    readonly memory: string;
    readonly pids: number;
    readonly tmp: string;
  };
}

export const DEFAULT_LIMITS: LabLimits = {
  box: { cpus: '2', memory: '2g', pids: 512, tmp: '512m' },
  target: { cpus: '1', memory: '512m', pids: 256, tmp: '64m' },
};

export interface DockerLabBackendOptions {
  readonly docker: DockerCli;
  readonly images: LabImages;
  readonly exercises: ExerciseCatalog;
  readonly log: Logger;
  /** The executable the SSH transport runs; it must be on the client's PATH. Default `docker`. */
  readonly transportExecutable?: string;
  readonly limits?: LabLimits;
  /** Lab ids, for tests. */
  readonly newLabId?: () => string;
  readonly now?: () => Date;
}

interface InspectedContainer {
  readonly Id: string;
  readonly Name: string;
  readonly Config: { readonly Labels: Readonly<Record<string, string>> | null };
  readonly State: { readonly Running: boolean };
}

const names = {
  network: (labId: string) => `lurad-${labId}`,
  volume: (labId: string) => `lurad-${labId}-home`,
  box: (labId: string) => `lurad-${labId}-box`,
  target: (labId: string, target: string) => `lurad-${labId}-t-${target}`,
};

function labLabels(
  labId: string,
  exerciseId: string,
  created: string,
  scope: readonly ScopeEntry[],
): string[] {
  return [
    '--label',
    `${LABEL.lab}=${labId}`,
    '--label',
    `${LABEL.exercise}=${exerciseId}`,
    '--label',
    `${LABEL.created}=${created}`,
    // The exercise's scope, carried on the lab so every summary can state the boundary. A single
    // JSON value; it stays on the box and targets alike, so any member yields it on inspect.
    '--label',
    `${LABEL.scope}=${JSON.stringify(scope)}`,
  ];
}

/**
 * Read a scope label back into {@link ScopeEntry}s. The value is written from an already-validated
 * exercise, so this only guards against a missing or hand-edited label: anything malformed yields
 * an empty scope rather than throwing, so a lab still summarises.
 */
export function parseScopeLabel(raw: string | undefined): ScopeEntry[] {
  if (raw === undefined) return [];
  let value: unknown;
  try {
    value = JSON.parse(raw);
  } catch {
    return [];
  }
  if (!Array.isArray(value)) return [];
  const entries: ScopeEntry[] = [];
  for (const item of value) {
    if (typeof item !== 'object' || item === null) continue;
    const { host, ports } = item as Record<string, unknown>;
    if (typeof host !== 'string' || host.length === 0) continue;
    if (
      !Array.isArray(ports) ||
      !ports.every(
        (port): port is number =>
          Number.isInteger(port) && (port as number) >= 1 && (port as number) <= 65535,
      )
    ) {
      continue;
    }
    entries.push({ host, ports: [...ports] });
  }
  return entries;
}

/**
 * A system target (an SSH daemon, sudo) keeps Docker's default capabilities, may gain
 * privileges through setuid and has a writable root; everything else about it stays fixed.
 */
function systemTarget(tmpSize: string): string[] {
  return ['--tmpfs', `/tmp:rw,nosuid,nodev,size=${tmpSize}`, '--restart', 'no'];
}

function hardening(tmpSize: string): string[] {
  return [
    '--read-only',
    '--tmpfs',
    `/tmp:rw,nosuid,nodev,size=${tmpSize}`,
    '--cap-drop',
    'ALL',
    '--security-opt',
    'no-new-privileges',
    '--restart',
    'no',
  ];
}

/** A single-quoted POSIX shell word. Only constants of this module pass through it. */
function shellQuote(value: string): string {
  return `'${value.replace(/'/g, `'\\''`)}'`;
}

export class DockerLabBackend implements LabBackend {
  readonly #docker: DockerCli;
  readonly #images: LabImages;
  readonly #exercises: ExerciseCatalog;
  readonly #log: Logger;
  readonly #transportExecutable: string;
  readonly #limits: LabLimits;
  readonly #newLabId: () => string;
  readonly #now: () => Date;
  readonly #clientKeys = new Map<string, SshKeyPair>();
  readonly #locks = new Map<string, Promise<unknown>>();

  constructor(options: DockerLabBackendOptions) {
    this.#docker = options.docker;
    this.#images = options.images;
    this.#exercises = options.exercises;
    this.#log = options.log;
    this.#transportExecutable = options.transportExecutable ?? 'docker';
    this.#limits = options.limits ?? DEFAULT_LIMITS;
    this.#newLabId = options.newLabId ?? (() => `lab-${randomBytes(5).toString('hex')}`);
    this.#now = options.now ?? (() => new Date());
  }

  async create(exercise: Exercise): Promise<LabSummary> {
    const labId = this.#newLabId();
    if (!LAB_ID_PATTERN.test(labId)) throw new Error(`generated lab id "${labId}" is malformed`);
    return this.#exclusive(labId, () => this.#build(labId, exercise));
  }

  async list(): Promise<LabSummary[]> {
    const containers = await this.#inspect(['--filter', `label=${LABEL.lab}`]);
    const byLab = new Map<string, InspectedContainer[]>();
    for (const container of containers) {
      const labId = container.Config.Labels?.[LABEL.lab];
      if (labId === undefined || !LAB_ID_PATTERN.test(labId)) continue;
      byLab.set(labId, [...(byLab.get(labId) ?? []), container]);
    }
    return [...byLab.entries()]
      .map(([labId, members]) => summarize(labId, members))
      .sort((a, b) => a.createdAt.localeCompare(b.createdAt) || a.id.localeCompare(b.id));
  }

  async get(labId: string): Promise<LabSummary | undefined> {
    if (!LAB_ID_PATTERN.test(labId)) return undefined;
    const members = await this.#members(labId);
    return members.length === 0 ? undefined : summarize(labId, members);
  }

  async reset(labId: string): Promise<LabSummary> {
    return this.#exclusive(labId, async () => {
      const members = await this.#members(labId);
      const exerciseId = members[0]?.Config.Labels?.[LABEL.exercise];
      if (members.length === 0 || exerciseId === undefined)
        throw new LabError('not_found', `no lab "${labId}"`);
      const exercise = await this.#exercises.get(exerciseId);
      if (exercise === undefined) {
        throw new LabError(
          'unknown_exercise',
          `lab "${labId}" was built from exercise "${exerciseId}", which no longer exists`,
        );
      }
      await this.#remove(labId);
      this.#log.info('lab reset', { labId, exercise: exerciseId });
      return this.#build(labId, exercise);
    });
  }

  async delete(labId: string): Promise<boolean> {
    if (!LAB_ID_PATTERN.test(labId)) return false;
    return this.#exclusive(labId, async () => {
      const removed = await this.#remove(labId);
      if (removed) this.#log.info('lab deleted', { labId });
      return removed;
    });
  }

  async access(labId: string): Promise<LabAccess> {
    if (!LAB_ID_PATTERN.test(labId)) throw new LabError('not_found', `no lab "${labId}"`);
    return this.#exclusive(labId, async () => {
      const members = await this.#members(labId);
      if (members.length === 0) throw new LabError('not_found', `no lab "${labId}"`);
      const box = members.find((member) => member.Config.Labels?.[LABEL.role] === 'attack-box');
      if (box?.State.Running !== true)
        throw new LabError('not_running', `the attack box of lab "${labId}" is not running`);
      const hostPublicKey = box.Config.Labels?.[LABEL.hostKey];
      if (hostPublicKey === undefined)
        throw new LabError('backend_failed', `lab "${labId}" has no recorded host key`);

      let clientKey = this.#clientKeys.get(labId);
      if (clientKey === undefined) {
        // First access since this controller started: issue a key, replacing any earlier one.
        clientKey = generateSshKeyPair(`lurad-client@${labId}`);
        await this.#writeSecret(names.box(labId), 'authorized_keys', `${clientKey.publicKey}\n`);
        this.#clientKeys.set(labId, clientKey);
        this.#log.info('lab client key issued', { labId, fingerprint: clientKey.fingerprint });
      }
      return {
        labId,
        user: STUDENT.user,
        workdir: WORKDIR,
        transport: [this.#transportExecutable, 'exec', '-i', names.box(labId), SSHD_LAUNCHER],
        hostKey: { publicKey: hostPublicKey, fingerprint: fingerprintOf(hostPublicKey) },
        clientKey: { publicKey: clientKey.publicKey, privateKey: clientKey.privateKey },
      };
    });
  }

  async #build(labId: string, exercise: Exercise): Promise<LabSummary> {
    const started = Date.now();
    const boxImage = await this.#images.ensure(exercise.attackBox.image);
    const targetImages = new Map<string, string>();
    for (const target of exercise.targets)
      targetImages.set(target.name, await this.#images.ensure(target.image));

    const created = this.#now().toISOString();
    const labels = labLabels(labId, exercise.id, created, exercise.scope);
    const hostKey = generateSshKeyPair(`lurad-lab@${labId}`);
    const clientKey = generateSshKeyPair(`lurad-client@${labId}`);
    const network = names.network(labId);
    try {
      await runChecked(this.#docker, [
        'network',
        'create',
        '--driver',
        'bridge',
        '--internal',
        ...labels,
        network,
      ]);
      await runChecked(this.#docker, ['volume', 'create', ...labels, names.volume(labId)]);

      for (const target of exercise.targets) {
        const limits = this.#limits.target;
        await runChecked(this.#docker, [
          'run',
          '--detach',
          '--name',
          names.target(labId, target.name),
          '--hostname',
          target.name,
          '--network',
          network,
          '--network-alias',
          target.name,
          ...(target.system === true ? systemTarget(limits.tmp) : hardening(limits.tmp)),
          '--cpus',
          limits.cpus,
          '--memory',
          limits.memory,
          '--memory-swap',
          limits.memory,
          '--pids-limit',
          String(limits.pids),
          ...labels,
          '--label',
          `${LABEL.role}=target`,
          '--label',
          `${LABEL.machine}=${target.name}`,
          targetImages.get(target.name) ?? '',
        ]);
      }

      const limits = this.#limits.box;
      await runChecked(this.#docker, [
        'run',
        '--detach',
        '--name',
        names.box(labId),
        '--hostname',
        ATTACK_BOX_NAME,
        '--network',
        network,
        ...hardening(limits.tmp),
        '--tmpfs',
        `${SSH_DIR}:rw,nosuid,nodev,noexec,uid=${String(STUDENT.uid)},gid=${String(STUDENT.gid)},mode=0700,size=1m`,
        '--volume',
        `${names.volume(labId)}:${STUDENT.home}`,
        '--cpus',
        limits.cpus,
        '--memory',
        limits.memory,
        '--memory-swap',
        limits.memory,
        '--pids-limit',
        String(limits.pids),
        ...labels,
        '--label',
        `${LABEL.role}=attack-box`,
        '--label',
        `${LABEL.machine}=${ATTACK_BOX_NAME}`,
        '--label',
        `${LABEL.hostKey}=${hostKey.publicKey}`,
        boxImage,
      ]);

      await this.#writeSecret(names.box(labId), 'host_ed25519', hostKey.privateKey);
      await this.#writeSecret(names.box(labId), 'authorized_keys', `${clientKey.publicKey}\n`);
      await runChecked(this.#docker, [
        'exec',
        '--user',
        STUDENT.user,
        names.box(labId),
        'mkdir',
        '-p',
        WORKDIR,
      ]);
      await this.#seed(names.box(labId), exercise.id);
    } catch (error) {
      this.#log.error('lab creation failed; removing what was made', {
        labId,
        exercise: exercise.id,
        error,
      });
      try {
        await this.#remove(labId);
      } catch (cleanupError) {
        this.#log.error('lab cleanup failed', { labId, error: cleanupError });
      }
      throw new LabError('backend_failed', `could not create a lab for "${exercise.id}"`, {
        cause: error,
      });
    }

    this.#clientKeys.set(labId, clientKey);
    this.#log.info('lab created', {
      labId,
      exercise: exercise.id,
      ms: Date.now() - started,
      hostKey: hostKey.fingerprint,
    });
    const summary = await this.get(labId);
    if (summary === undefined)
      throw new LabError('backend_failed', `lab "${labId}" vanished right after creation`);
    return summary;
  }

  /**
   * Copy the exercise's workspace into the box as the student (a tar stream into `tar -x`, so
   * the student owns every file), then run its `setup.sh` there once.
   */
  async #seed(box: string, exerciseId: string): Promise<void> {
    const seed = await this.#exercises.workspace(exerciseId);
    if (seed.files.length > 0) {
      const dirs = new Set<string>();
      for (const file of seed.files) {
        const parts = file.path.split('/');
        for (let depth = 1; depth < parts.length; depth++)
          dirs.add(parts.slice(0, depth).join('/'));
      }
      const entries: TarEntry[] = [
        ...[...dirs].sort().map((path): TarEntry => ({ path, type: 'directory', mode: 0o755 })),
        ...seed.files.map((file): TarEntry => ({
          path: file.path,
          type: 'file',
          mode: file.executable ? 0o755 : 0o644,
          content: file.content,
        })),
      ];
      await runChecked(
        this.#docker,
        [
          'exec',
          '--interactive',
          '--user',
          STUDENT.user,
          '--workdir',
          WORKDIR,
          box,
          'tar',
          '-x',
          '-f',
          '-',
        ],
        { stdin: createTar(entries, Math.floor(this.#now().getTime() / 1000)) },
      );
    }
    if (seed.setup !== undefined) {
      await runChecked(
        this.#docker,
        ['exec', '--interactive', '--user', STUDENT.user, '--workdir', WORKDIR, box, 'bash', '-s'],
        { stdin: seed.setup, timeoutMs: 300_000 },
      );
    }
  }

  /** Write a file into the box's key folder through stdin, as the student, mode 0600. */
  async #writeSecret(box: string, file: string, content: string): Promise<void> {
    const path = `${SSH_DIR}/${file}`;
    await runChecked(
      this.#docker,
      [
        'exec',
        '--interactive',
        '--user',
        STUDENT.user,
        box,
        'sh',
        '-c',
        `umask 077 && cat > ${shellQuote(path)}`,
      ],
      { stdin: content },
    );
  }

  async #remove(labId: string): Promise<boolean> {
    this.#clientKeys.delete(labId);
    const filter = ['--filter', `label=${LABEL.lab}=${labId}`];
    const containers = await this.#ids(['container', 'ls', '--all', '--quiet', ...filter]);
    const networks = await this.#ids(['network', 'ls', '--quiet', ...filter]);
    const volumes = await this.#ids(['volume', 'ls', '--quiet', ...filter]);
    if (containers.length > 0)
      await runChecked(this.#docker, ['container', 'rm', '--force', '--volumes', ...containers]);
    if (networks.length > 0) await runChecked(this.#docker, ['network', 'rm', ...networks]);
    if (volumes.length > 0) await runChecked(this.#docker, ['volume', 'rm', '--force', ...volumes]);
    return containers.length + networks.length + volumes.length > 0;
  }

  async #ids(args: readonly string[]): Promise<string[]> {
    const out = await runChecked(this.#docker, args);
    return out
      .split(/\r?\n/)
      .map((line) => line.trim())
      .filter((line) => line.length > 0);
  }

  async #members(labId: string): Promise<InspectedContainer[]> {
    return this.#inspect(['--filter', `label=${LABEL.lab}=${labId}`]);
  }

  async #inspect(filter: readonly string[]): Promise<InspectedContainer[]> {
    const ids = await this.#ids(['container', 'ls', '--all', '--quiet', ...filter]);
    if (ids.length === 0) return [];
    const result = await this.#docker.run(['container', 'inspect', ...ids]);
    // A container removed between `ls` and `inspect` makes inspect fail; read what it returned.
    if (result.code !== 0 && result.stdout.trim().length === 0) {
      throw new DockerCommandError(['container', 'inspect'], result.code, result.stderr);
    }
    return JSON.parse(
      result.stdout.trim().length === 0 ? '[]' : result.stdout,
    ) as InspectedContainer[];
  }

  /** Run `work` with no other operation on the same lab in flight. */
  async #exclusive<T>(labId: string, work: () => Promise<T>): Promise<T> {
    if (this.#locks.has(labId))
      throw new LabError('busy', `lab "${labId}" is busy with another operation`);
    const running = work();
    this.#locks.set(labId, running);
    try {
      return await running;
    } finally {
      this.#locks.delete(labId);
    }
  }
}

function summarize(labId: string, members: readonly InspectedContainer[]): LabSummary {
  const labels = (member: InspectedContainer) => member.Config.Labels ?? {};
  const machines: LabMachine[] = members
    .map((member): LabMachine => ({
      name: labels(member)[LABEL.machine] ?? member.Name.replace(/^\//, ''),
      role: labels(member)[LABEL.role] === 'attack-box' ? 'attack-box' : 'target',
      running: member.State.Running,
    }))
    .sort((a, b) =>
      a.role === b.role ? a.name.localeCompare(b.name) : a.role === 'attack-box' ? -1 : 1,
    );
  const running = machines.filter((machine) => machine.running).length;
  const hasBox = machines.some((machine) => machine.role === 'attack-box');
  const status: LabStatus =
    running === 0 ? 'stopped' : running === machines.length && hasBox ? 'running' : 'degraded';
  const first = members[0];
  return {
    id: labId,
    exercise: first === undefined ? '' : (labels(first)[LABEL.exercise] ?? ''),
    status,
    createdAt: first === undefined ? '' : (labels(first)[LABEL.created] ?? ''),
    workdir: WORKDIR,
    machines,
    scope: first === undefined ? [] : parseScopeLabel(labels(first)[LABEL.scope]),
  };
}
