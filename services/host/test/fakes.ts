/** Test doubles for the runtime's collaborators: Lab Controller, agent process and terminals. */
import { generateSshKeyPair } from '@lurad/lab-controller';
import type { LabAccess, LabSummary, ScopeEntry } from '@lurad/protocol';

import type { DshEvents, DshStartOptions } from '../src/dsh.js';
import { LabApiError } from '../src/lab-client.js';
import type { LabControllerClient } from '../src/lab-client.js';
import type { AgentProcess, TerminalHandle } from '../src/runtime.js';
import type { TerminalCallbacks, TerminalSize } from '../src/terminal.js';

export function labSummary(
  id: string,
  exercise = 'hello-lab',
  status: LabSummary['status'] = 'running',
  scope: readonly ScopeEntry[] = [],
): LabSummary {
  return {
    id,
    exercise,
    status,
    createdAt: '2026-12-17T00:00:00.000Z',
    workdir: '/home/student/work',
    machines: [{ name: 'box', role: 'attack-box', running: true }],
    scope,
  };
}

export class FakeLabs {
  readonly labsList: LabSummary[] = [];
  readonly calls: string[] = [];
  failCreate: Error | undefined;
  #next = 1;
  readonly #host = generateSshKeyPair('host');
  readonly #client = generateSshKeyPair('client');

  exercises() {
    this.calls.push('exercises');
    return Promise.resolve([{ id: 'hello-lab', title: 'Hello lab', summary: 's' }]);
  }
  labs() {
    this.calls.push('labs');
    return Promise.resolve([...this.labsList]);
  }
  create(exercise: string) {
    this.calls.push(`create:${exercise}`);
    if (this.failCreate !== undefined) return Promise.reject(this.failCreate);
    const lab = labSummary(`lab-${String(this.#next++).padStart(10, '0')}`, exercise);
    this.labsList.push(lab);
    return Promise.resolve(lab);
  }
  delete(labId: string) {
    this.calls.push(`delete:${labId}`);
    const index = this.labsList.findIndex((lab) => lab.id === labId);
    if (index < 0) return Promise.reject(new LabApiError('no lab', 404, 'not_found'));
    this.labsList.splice(index, 1);
    return Promise.resolve();
  }
  access(labId: string): Promise<LabAccess> {
    this.calls.push(`access:${labId}`);
    return Promise.resolve({
      labId,
      user: 'student',
      workdir: '/home/student/work',
      transport: ['docker', 'exec', '-i', `lurad-${labId}-box`, 'lurad-sshd'],
      hostKey: { publicKey: this.#host.publicKey, fingerprint: this.#host.fingerprint },
      clientKey: { publicKey: this.#client.publicKey, privateKey: this.#client.privateKey },
    });
  }
  asClient(): LabControllerClient {
    return this as unknown as LabControllerClient;
  }
}

export class FakeAgent implements AgentProcess {
  running = true;
  readonly prompts: [string, string][] = [];
  readonly cancels: string[] = [];
  stopped = false;
  constructor(readonly options: DshStartOptions) {}
  get events(): Partial<DshEvents> {
    return this.options.events;
  }
  prompt(sessionId: string, text: string) {
    this.prompts.push([sessionId, text]);
    return Promise.resolve();
  }
  cancel(sessionId: string) {
    this.cancels.push(sessionId);
    return Promise.resolve(true);
  }
  stop() {
    this.stopped = true;
    this.running = false;
    return Promise.resolve();
  }
  /** Simulate dsh dying. */
  crash() {
    this.running = false;
    this.events.exit?.(1, null);
  }
}

export class FakeAgents {
  readonly started: FakeAgent[] = [];
  fail: Error | undefined;
  readonly start = (options: DshStartOptions): Promise<AgentProcess> => {
    if (this.fail !== undefined) return Promise.reject(this.fail);
    const agent = new FakeAgent(options);
    this.started.push(agent);
    return Promise.resolve(agent);
  };
  get last(): FakeAgent {
    const agent = this.started.at(-1);
    if (agent === undefined) throw new Error('no agent started');
    return agent;
  }
}

export class FakeTerminal implements TerminalHandle {
  readonly input: string[] = [];
  readonly sizes: TerminalSize[] = [];
  closed = false;
  paused = false;
  constructor(readonly callbacks: TerminalCallbacks) {}
  write(data: string) {
    this.input.push(data);
  }
  resize(size: TerminalSize) {
    this.sizes.push(size);
  }
  pause() {
    this.paused = true;
  }
  resume() {
    this.paused = false;
  }
  close() {
    this.closed = true;
  }
}

export class FakeTerminals {
  readonly opened: FakeTerminal[] = [];
  /** Printed by each terminal as it opens, before `open` resolves (a shell's first prompt). */
  greeting: string | undefined;
  readonly open = (
    _access: LabAccess,
    size: TerminalSize,
    callbacks: TerminalCallbacks,
  ): Promise<TerminalHandle> => {
    const terminal = new FakeTerminal(callbacks);
    terminal.sizes.push(size);
    if (this.greeting !== undefined) callbacks.data(this.greeting);
    this.opened.push(terminal);
    return Promise.resolve(terminal);
  };
}
