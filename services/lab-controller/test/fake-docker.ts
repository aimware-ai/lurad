/** An in-memory stand-in for the Docker CLI commands the lab backend runs. */
import type { DockerCli, DockerResult } from '../src/docker/cli.js';

interface Resource {
  readonly id: string;
  readonly name: string;
  readonly labels: Record<string, string>;
  running: boolean;
  readonly args: readonly string[];
}

export interface ExecCall {
  readonly args: readonly string[];
  readonly stdin: string | Uint8Array | undefined;
}

function labelsOf(args: readonly string[]): Record<string, string> {
  const labels: Record<string, string> = {};
  args.forEach((arg, index) => {
    if (arg !== '--label') return;
    const value = args[index + 1] ?? '';
    const at = value.indexOf('=');
    labels[value.slice(0, at)] = value.slice(at + 1);
  });
  return labels;
}

function optionValue(args: readonly string[], option: string): string | undefined {
  const index = args.indexOf(option);
  return index === -1 ? undefined : args[index + 1];
}

function matches(resource: Resource, filter: string | undefined): boolean {
  if (filter === undefined) return true;
  const [key, value] = filter.replace(/^label=/, '').split(/=(.*)/s);
  if (key === undefined || !(key in resource.labels)) return false;
  return value === undefined || resource.labels[key] === value;
}

export class FakeDocker implements DockerCli {
  readonly containers = new Map<string, Resource>();
  readonly networks = new Map<string, Resource>();
  readonly volumes = new Map<string, Resource>();
  readonly execs: ExecCall[] = [];
  readonly runs: (readonly string[])[] = [];
  /** Make the next command whose args start with this prefix fail. */
  failNext: readonly string[] | undefined;
  /** Make every command this matches fail. */
  failWhen: ((args: readonly string[]) => boolean) | undefined;
  #next = 0;

  run(args: readonly string[], options?: { stdin?: string | Uint8Array }): Promise<DockerResult> {
    return Promise.resolve(this.#handle(args, options?.stdin));
  }

  #id(): string {
    this.#next += 1;
    return `id${String(this.#next).padStart(4, '0')}`;
  }

  #ok(stdout = ''): DockerResult {
    return { code: 0, stdout, stderr: '' };
  }

  #handle(args: readonly string[], stdin: string | Uint8Array | undefined): DockerResult {
    const fail = this.failNext;
    if (fail?.every((part, index) => args[index] === part) === true) {
      this.failNext = undefined;
      return { code: 125, stdout: '', stderr: 'simulated failure' };
    }
    if (this.failWhen?.(args) === true) return { code: 3, stdout: '', stderr: 'simulated failure' };
    const [a, b] = args;
    const store = (map: Map<string, Resource>, name: string, running: boolean) => {
      const resource: Resource = { id: this.#id(), name, labels: labelsOf(args), running, args };
      map.set(resource.id, resource);
      return this.#ok(`${resource.id}\n`);
    };
    const list = (map: Map<string, Resource>) =>
      this.#ok(
        [...map.values()]
          .filter((resource) => matches(resource, optionValue(args, '--filter')))
          .map((resource) => `${resource.id}\n`)
          .join(''),
      );
    const remove = (map: Map<string, Resource>, ids: readonly string[]) => {
      for (const id of ids) map.delete(id);
      return this.#ok();
    };

    if (a === 'version') return this.#ok('29.0.0\n');
    if (a === 'image' && b === 'inspect') return this.#ok('sha256:x\n');
    if (a === 'network' && b === 'create') return store(this.networks, args.at(-1) ?? '', false);
    if (a === 'volume' && b === 'create') return store(this.volumes, args.at(-1) ?? '', false);
    if (a === 'run') {
      this.runs.push(args);
      return store(this.containers, optionValue(args, '--name') ?? '', true);
    }
    if (a === 'exec') {
      this.execs.push({ args, stdin });
      return this.#ok();
    }
    if (a === 'container' && b === 'ls') return list(this.containers);
    if (a === 'network' && b === 'ls') return list(this.networks);
    if (a === 'volume' && b === 'ls') return list(this.volumes);
    if (a === 'container' && b === 'inspect') {
      const found = args.slice(2).flatMap((id) => {
        const resource = this.containers.get(id);
        return resource === undefined
          ? []
          : [
              {
                Id: resource.id,
                Name: `/${resource.name}`,
                Config: { Labels: resource.labels },
                State: { Running: resource.running },
              },
            ];
      });
      return this.#ok(JSON.stringify(found));
    }
    if (a === 'container' && b === 'rm')
      return remove(
        this.containers,
        args.filter((arg) => arg.startsWith('id')),
      );
    if (a === 'network' && b === 'rm') return remove(this.networks, args.slice(2));
    if (a === 'volume' && b === 'rm')
      return remove(
        this.volumes,
        args.filter((arg) => arg.startsWith('id')),
      );
    return { code: 1, stdout: '', stderr: `fake docker: unhandled ${args.join(' ')}` };
  }
}
