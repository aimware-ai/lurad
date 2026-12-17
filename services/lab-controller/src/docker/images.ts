/**
 * Lab images from `labs/images/<name>`, tagged by a hash of their build context.
 *
 * A changed Dockerfile or file gives a new tag, so a lab never starts from a stale image, and
 * an unchanged one is built only once.
 */
import { createHash } from 'node:crypto';
import { readdir, readFile } from 'node:fs/promises';
import { join, relative, sep } from 'node:path';

import { LAB_ID_PATTERN } from '@lurad/protocol';
import type { Logger } from '@lurad/log';

import type { DockerCli } from './cli.js';
import { runChecked } from './cli.js';

export const IMAGE_REPOSITORY_PREFIX = 'lurad-lab';
export const IMAGE_LABEL = 'dev.lurad.image';

async function filesUnder(dir: string): Promise<string[]> {
  const out: string[] = [];
  const entries = await readdir(dir, { withFileTypes: true, recursive: true });
  for (const entry of entries) {
    if (entry.isFile()) out.push(join(entry.parentPath, entry.name));
    else if (!entry.isDirectory()) {
      throw new Error(
        `lab image context ${dir} holds ${entry.name}, which is neither a file nor a folder`,
      );
    }
  }
  return out.sort();
}

/** `sha256` over every file's relative path and bytes, in sorted order. */
export async function contextHash(dir: string): Promise<string> {
  const hash = createHash('sha256');
  const files = await filesUnder(dir);
  if (files.length === 0) throw new Error(`lab image context ${dir} is empty`);
  for (const file of files) {
    const path = relative(dir, file).split(sep).join('/');
    const bytes = await readFile(file);
    hash.update(`${path}\0${String(bytes.length)}\0`);
    hash.update(bytes);
  }
  return hash.digest('hex');
}

export class LabImages {
  readonly #docker: DockerCli;
  readonly #root: string;
  readonly #log: Logger;
  readonly #building = new Map<string, Promise<string>>();

  constructor(docker: DockerCli, imagesDir: string, log: Logger) {
    this.#docker = docker;
    this.#root = imagesDir;
    this.#log = log;
  }

  /** The tag of image `name`, built first if this exact context has not been built. */
  async ensure(name: string): Promise<string> {
    if (!LAB_ID_PATTERN.test(name)) throw new TypeError(`lab image name "${name}" is not allowed`);
    const dir = join(this.#root, name);
    const tag = `${IMAGE_REPOSITORY_PREFIX}/${name}:${(await contextHash(dir)).slice(0, 16)}`;
    const pending = this.#building.get(tag);
    if (pending !== undefined) return pending;
    const work = this.#build(name, dir, tag).finally(() => this.#building.delete(tag));
    this.#building.set(tag, work);
    return work;
  }

  async #build(name: string, dir: string, tag: string): Promise<string> {
    const present = await this.#docker.run(['image', 'inspect', '--format', '{{.Id}}', tag]);
    if (present.code === 0) return tag;
    this.#log.info('building lab image', { image: name, tag });
    const started = Date.now();
    await runChecked(
      this.#docker,
      ['build', '--pull=false', '--label', `${IMAGE_LABEL}=${name}`, '--tag', tag, dir],
      {
        timeoutMs: 20 * 60_000,
      },
    );
    this.#log.info('built lab image', { image: name, tag, ms: Date.now() - started });
    return tag;
  }
}
