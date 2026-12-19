/**
 * The Host's core: one student lab at a time, one agent runtime (dsh) bound to it, the terminals
 * open in it, and the state and events the window renders.
 *
 * Starting a lab reuses a running lab of the same exercise (the student's work stays), or asks
 * the Lab Controller for a new one; then it writes the lab's SSH files, starts dsh with Lurad's
 * overlay and opens a fresh conversation. Every operation that changes the lab runs one at a time.
 */
import { randomUUID } from 'node:crypto';
import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

import type { Logger } from '@lurad/log';
import { luradPrompt } from '@lurad/prompts';
import { ASK_QUESTION_MAX } from '@lurad/protocol';
import type {
  AgentEvent,
  ContextWindow,
  ExerciseSummary,
  HostErrorCode,
  HostMessage,
  HostState,
  LabAccess,
  LabSummary,
} from '@lurad/protocol';

import { fromSessionEvent, StreamTranslator, toolResultForSpill } from './agent-events.js';
import type { HostConfig } from './config.js';
import { DshProcess } from './dsh.js';
import type { DshStartOptions } from './dsh.js';
import { LabApiError } from './lab-client.js';
import type { LabControllerClient } from './lab-client.js';
import { readLabInstructions } from './instructions.js';
import { handleToolRequest } from './lab-tools.js';
import { buildOverlay } from './overlay.js';
import { renderScope } from './scope.js';
import { SpillStore } from './spill.js';
import { removeLabSshFiles, writeLabSshFiles } from './ssh-files.js';
import type { LabSshFiles } from './ssh-files.js';
import { LabTerminal } from './terminal.js';
import type { TerminalCallbacks, TerminalSize } from './terminal.js';

/** A failure the window is told about, with a code it can act on. */
export class HostOperationError extends Error {
  override readonly name = 'HostOperationError';
  constructor(
    readonly code: HostErrorCode,
    message: string,
  ) {
    super(message);
  }
}

/** What the runtime needs from a dsh process (the real one, or a test double). */
export interface AgentProcess {
  readonly running: boolean;
  prompt(sessionId: string, text: string): Promise<void>;
  cancel(sessionId: string): Promise<boolean>;
  stop(): Promise<void>;
}

export interface TerminalHandle {
  write(data: string): void;
  resize(size: TerminalSize): void;
  pause(): void;
  resume(): void;
  close(): void;
}

export interface HostRuntimeOptions {
  readonly config: Pick<
    HostConfig,
    | 'stateDir'
    | 'dshDir'
    | 'model'
    | 'effort'
    | 'contextWindow'
    | 'contextWindowCeiling'
    | 'learnMode'
    | 'ssh'
    | 'sshKeygen'
    | 'agentProfile'
  >;
  readonly labs: LabControllerClient;
  readonly gateway: { readonly baseUrl: string; readonly token: string };
  /** Absolute paths of the built Lurad plugins the overlay references. */
  readonly plugins: {
    readonly lab: string;
    readonly bridge: string;
    readonly instructions: string;
    readonly prompt: string;
    readonly scope: string;
    readonly tools: string;
  };
  readonly log: Logger;
  readonly startAgent?: (options: DshStartOptions) => Promise<AgentProcess>;
  /** Test seam for reading the lab's instruction files; defaults to {@link readLabInstructions}. */
  readonly readInstructions?: (
    options: Parameters<typeof readLabInstructions>[0],
  ) => Promise<string | undefined>;
  readonly openTerminal?: (
    access: LabAccess,
    size: TerminalSize,
    callbacks: TerminalCallbacks,
    log: Logger,
  ) => Promise<TerminalHandle>;
}

interface ActiveLab {
  readonly summary: LabSummary;
  readonly access: LabAccess;
  readonly ssh: LabSshFiles;
}

const MAX_TERMINALS = 8;

function describe(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

export class HostRuntime {
  readonly #options: HostRuntimeOptions;
  readonly #log: Logger;
  readonly #listeners = new Set<(message: HostMessage) => void>();
  readonly #terminals = new Map<string, { owner: string; handle: TerminalHandle }>();
  readonly #stream = new StreamTranslator();
  /** Large tool outputs, kept for `read_spill` recovery; cleared with each new conversation. */
  readonly #spill = new SpillStore();
  /**
   * Pending `ask_student` questions, keyed by ask id (Learn mode, decision 0013). Each entry's
   * `settle` resolves the tool's promise with the student's answer, or rejects it when cancelled;
   * it runs at most once (the first of an answer, a stop or a shutdown).
   */
  readonly #pendingAsks = new Map<
    string,
    (result: { answer: string } | { error: Error }) => void
  >();
  #askSeq = 0;
  #state: HostState;
  #lab: ActiveLab | undefined;
  #agent: AgentProcess | undefined;
  #sessionId: string | undefined;
  /** The student's chosen working window, applied when the agent next starts (decision 0012). */
  #contextWindow: ContextWindow;
  /** The course's Learn mode (decision 0013); fixed for the Host's run, applied at each lab start. */
  readonly #learnMode: boolean;
  /** The lab change in progress, if any; `close()` waits for it. */
  #queue: Promise<unknown> = Promise.resolve();
  #changing = false;
  #nextTerminal = 1;
  #closed = false;

  constructor(options: HostRuntimeOptions) {
    this.#options = options;
    this.#log = options.log;
    this.#contextWindow = options.config.contextWindow;
    this.#learnMode = options.config.learnMode;
    this.#state = {
      lab: { phase: 'none' },
      agent: {
        phase: 'offline',
        model: options.config.model,
        effort: options.config.effort,
        contextWindow: options.config.contextWindow,
        contextWindowCeiling: options.config.contextWindowCeiling,
        learnMode: options.config.learnMode,
      },
    };
  }

  get state(): HostState {
    return this.#state;
  }

  subscribe(listener: (message: HostMessage) => void): () => void {
    this.#listeners.add(listener);
    return () => this.#listeners.delete(listener);
  }

  #emit(message: HostMessage): void {
    for (const listener of this.#listeners) {
      try {
        listener(message);
      } catch (error) {
        this.#log.error('a listener failed', { error });
      }
    }
  }

  /**
   * Replace the lab state and/or merge into the agent state, then tell every client. An agent
   * update that does not set `error` clears the previous one.
   */
  #setState(
    lab: HostState['lab'] | undefined,
    agent: Partial<HostState['agent']> | undefined,
  ): void {
    let nextAgent: HostState['agent'] = this.#state.agent;
    if (agent !== undefined) {
      const { model, effort, phase, contextWindow, contextWindowCeiling, learnMode } = {
        ...this.#state.agent,
        ...agent,
      };
      const base = { model, effort, phase, contextWindow, contextWindowCeiling, learnMode };
      nextAgent = agent.error === undefined ? base : { ...base, error: agent.error };
    }
    this.#state = { lab: lab ?? this.#state.lab, agent: nextAgent };
    this.#emit({ type: 'state', state: this.#state });
  }

  /** Run lab-changing operations one at a time; a caller arriving mid-operation is refused. */
  #exclusive<T>(operation: () => Promise<T>): Promise<T> {
    // The flag is set before the operation's first await, so a call made in the same tick is
    // refused too (the lab phase only changes once the operation has begun).
    if (this.#changing) {
      return Promise.reject(
        new HostOperationError('busy', 'the lab is being changed; wait for it to finish'),
      );
    }
    this.#changing = true;
    const run = (async () => {
      try {
        return await operation();
      } finally {
        this.#changing = false;
      }
    })();
    this.#queue = run.catch(() => undefined);
    return run;
  }

  async exercises(): Promise<ExerciseSummary[]> {
    try {
      return await this.#options.labs.exercises();
    } catch (error) {
      throw new HostOperationError('lab_failed', describe(error));
    }
  }

  /** Bring up the lab for `exercise` and an agent bound to it. */
  startLab(exercise: string): Promise<LabSummary> {
    return this.#exclusive(async () => {
      if (this.#closed) throw new HostOperationError('internal', 'the Host is shutting down');
      const current = this.#lab;
      if (current !== undefined && current.summary.exercise !== exercise) {
        throw new HostOperationError(
          'busy',
          `the lab for "${current.summary.exercise}" is open; delete it first`,
        );
      }
      if (current !== undefined && this.#agent?.running === true) return current.summary;

      this.#setState({ phase: 'starting' }, { phase: 'starting' });
      try {
        const lab = current ?? (await this.#openLab(exercise));
        this.#lab = lab;
        await this.#startAgent(lab);
        this.#setState({ phase: 'ready', summary: lab.summary }, { phase: 'idle' });
        return lab.summary;
      } catch (error) {
        const message = describe(error);
        this.#log.error('lab start failed', { exercise, error });
        this.#setState(
          this.#lab === undefined
            ? { phase: 'failed', error: message }
            : { phase: 'failed', summary: this.#lab.summary, error: message },
          { phase: 'failed', error: message },
        );
        throw new HostOperationError(
          error instanceof LabApiError ? 'lab_failed' : 'agent_failed',
          message,
        );
      }
    });
  }

  async #openLab(exercise: string): Promise<ActiveLab> {
    const labs = this.#options.labs;
    const existing = (await labs.labs()).find(
      (lab) => lab.exercise === exercise && lab.status === 'running',
    );
    const summary = existing ?? (await labs.create(exercise));
    if (existing !== undefined)
      this.#log.info('reusing running lab', { labId: existing.id, exercise });
    const access = await labs.access(summary.id);
    const ssh = await writeLabSshFiles(join(this.#options.config.stateDir, 'labs'), access);
    return { summary, access, ssh };
  }

  async #startAgent(lab: ActiveLab): Promise<void> {
    const { config } = this.#options;
    const localCwd = join(lab.ssh.dir, 'local');
    const dshHome = join(config.stateDir, 'dsh-home');
    await mkdir(localCwd, { recursive: true, mode: 0o700 });
    await mkdir(dshHome, { recursive: true, mode: 0o700 });
    const overlayFile = join(lab.ssh.dir, 'overlay.json');
    // The Lurad profile reads the lab's instruction files over the lab SSH and injects the merged
    // text; the baseline keeps dsh's own loader (see overlay.ts). A read failure must not block the
    // agent — the student still gets a working lab, just without its instruction files loaded.
    let instructions: string | undefined;
    if (config.agentProfile === 'lurad') {
      const read = this.#options.readInstructions ?? readLabInstructions;
      try {
        instructions = await read({
          ssh: config.ssh,
          configFile: lab.ssh.configFile,
          workdir: lab.access.workdir,
          log: this.#log.child({ component: 'instructions', labId: lab.summary.id }),
        });
      } catch (error) {
        this.#log.warn('could not read the lab instruction files', {
          labId: lab.summary.id,
          error: error instanceof Error ? error.message : String(error),
        });
      }
    }
    // The exercise's authorised scope, stated to the Lurad agent as course policy. Synchronous: it
    // is already on the lab summary (the baseline is told none; buildOverlay ignores it there).
    const scope = renderScope(lab.summary.scope);
    const overlay = buildOverlay({
      profile: config.agentProfile,
      ssh: lab.ssh,
      hostKeyFingerprint: lab.access.hostKey.fingerprint,
      workdir: lab.access.workdir,
      sshCommand: config.ssh,
      sshKeygenCommand: config.sshKeygen,
      labPlugin: this.#options.plugins.lab,
      bridgePlugin: this.#options.plugins.bridge,
      instructionsPlugin: this.#options.plugins.instructions,
      promptPlugin: this.#options.plugins.prompt,
      scopePlugin: this.#options.plugins.scope,
      toolsPlugin: this.#options.plugins.tools,
      // The student's chosen working window; the overlay starts compaction near 80% of it for the
      // lurad profile (decision 0012). The baseline ignores it.
      contextWindow: this.#contextWindow,
      // The course's Learn mode (decision 0013): adds the ask_student tool for the lurad profile.
      learnMode: this.#learnMode,
      // Lurad's own system prompt; the baseline keeps dsh's persona (buildOverlay ignores it there).
      // Learn mode adds the teaching section.
      promptSections: luradPrompt(config.model, { learnMode: this.#learnMode }).sections,
      ...(instructions !== undefined ? { instructions } : {}),
      ...(scope !== undefined ? { scope } : {}),
    });
    await writeFile(overlayFile, `${JSON.stringify(overlay, null, 2)}\n`, { mode: 0o600 });

    const sessionId = `session-${randomUUID().replaceAll('-', '')}`;
    this.#stream.clear();
    this.#spill.clear();
    // A fresh conversation: drop any ask still pending from a previous session.
    this.#cancelPendingAsks('the conversation was restarted');
    const start =
      this.#options.startAgent ?? ((options: DshStartOptions) => DshProcess.start(options));
    // The event handlers ignore a process once it is no longer the current one.
    const self: { agent?: AgentProcess } = {};
    const agent = await start({
      dshDir: config.dshDir,
      overlayFile,
      localCwd,
      dshHome,
      gatewayBaseUrl: this.#options.gateway.baseUrl,
      gatewayToken: this.#options.gateway.token,
      model: config.model,
      effort: config.effort,
      expectGuard: { host: 'lab', cwd: lab.access.workdir },
      log: this.#log.child({ component: 'dsh', labId: lab.summary.id }),
      // Lurad's lab tools (run_scan, submit_flag) forward here over the bridge; the Host is the
      // authoritative scope gate and runs the operation in this lab (decision 0011). The baseline
      // has no such tools and never sends a request, but the handler is harmless to provide.
      onToolRequest: ({ tool, input }) =>
        handleToolRequest(
          {
            scope: lab.summary.scope,
            ssh: config.ssh,
            configFile: lab.ssh.configFile,
            log: this.#log.child({ component: 'lab-tools', labId: lab.summary.id }),
            spill: this.#spill,
            // ask_student rides the same bridge; Learn mode wires it to the window (decision 0013).
            ...(this.#learnMode ? { ask: (question: string) => this.#ask(question) } : {}),
          },
          tool,
          input,
        ),
      events: {
        sessionEvent: (id, event) => {
          if (id !== this.#sessionId) return;
          // Keep each large tool output in full for read_spill before it is capped for display.
          const spilled = toolResultForSpill(event);
          if (spilled !== undefined) this.#spill.record(spilled.callId, spilled.output);
          for (const agentEvent of fromSessionEvent(event)) {
            this.#stream.observe(agentEvent);
            this.#emitAgent(agentEvent);
          }
        },
        status: (id, status) => {
          if (id === this.#sessionId && this.#agent !== undefined && this.#agent === self.agent)
            this.#setState(undefined, { phase: status === 'running' ? 'running' : 'idle' });
        },
        stream: (message) => {
          if (message.sessionId !== this.#sessionId) return;
          const event = this.#stream.translate(message);
          if (event !== undefined) this.#emitAgent(event);
        },
        exit: (code) => {
          if (self.agent === undefined || this.#agent !== self.agent || this.#closed) return;
          this.#agent = undefined;
          this.#log.error('the agent runtime stopped unexpectedly', { code });
          this.#setState(undefined, {
            phase: 'failed',
            error: 'the agent runtime stopped; start the lab again to restart it',
          });
        },
      },
    });
    self.agent = agent;
    this.#agent = agent;
    this.#sessionId = sessionId;
  }

  #emitAgent(event: AgentEvent): void {
    this.#emit({ type: 'agent', event });
  }

  /** Delete the open lab, its agent and its terminals. */
  deleteLab(): Promise<void> {
    return this.#exclusive(async () => {
      const lab = this.#lab;
      if (lab === undefined) throw new HostOperationError('no_lab', 'no lab is open');
      this.#setState({ phase: 'deleting', summary: lab.summary }, undefined);
      await this.#stopAgent();
      for (const id of [...this.#terminals.keys()]) this.closeTerminal(id);
      try {
        await this.#options.labs.delete(lab.summary.id);
      } catch (error) {
        if (!(error instanceof LabApiError && error.code === 'not_found')) {
          const message = describe(error);
          this.#setState({ phase: 'failed', summary: lab.summary, error: message }, undefined);
          throw new HostOperationError('lab_failed', message);
        }
      }
      await removeLabSshFiles(join(this.#options.config.stateDir, 'labs'), lab.summary.id);
      this.#lab = undefined;
      this.#setState({ phase: 'none' }, { phase: 'offline' });
    });
  }

  async #stopAgent(): Promise<void> {
    const agent = this.#agent;
    this.#agent = undefined;
    this.#sessionId = undefined;
    this.#cancelPendingAsks('the agent stopped');
    if (agent !== undefined) await agent.stop();
  }

  #ready(): { lab: ActiveLab; agent: AgentProcess; sessionId: string } {
    const lab = this.#lab;
    const agent = this.#agent;
    const sessionId = this.#sessionId;
    if (this.#state.lab.phase !== 'ready' || lab === undefined)
      throw new HostOperationError('no_lab', 'start a lab first');
    if (agent === undefined || !agent.running || sessionId === undefined) {
      throw new HostOperationError('agent_failed', 'the agent is not running; start the lab again');
    }
    return { lab, agent, sessionId };
  }

  /** Give the agent a message; it starts a turn now or after the current one. */
  async send(text: string): Promise<void> {
    const { agent, sessionId } = this.#ready();
    try {
      await agent.prompt(sessionId, text);
    } catch (error) {
      throw new HostOperationError('agent_failed', describe(error));
    }
  }

  /** Stop the agent's running turn. Resolves whether a turn was stopped. */
  async stop(): Promise<boolean> {
    const { agent, sessionId } = this.#ready();
    // A stopped turn abandons any question it was waiting on, so clear the window's prompt too.
    this.#cancelPendingAsks('you stopped the agent');
    return agent.cancel(sessionId);
  }

  /**
   * Put an `ask_student` question to the window and resolve with the student's answer (Learn mode,
   * decision 0013). The question is capped before it is sent. The promise rejects only if the ask is
   * cancelled (the turn is stopped, the agent restarts, or the Host closes); otherwise it waits for a
   * real answer, within the bridge's own request timeout.
   */
  #ask(question: string): Promise<string> {
    const id = `ask-${String(++this.#askSeq)}`;
    const trimmed =
      question.length > ASK_QUESTION_MAX ? question.slice(0, ASK_QUESTION_MAX) : question;
    return new Promise<string>((resolve, reject) => {
      this.#pendingAsks.set(id, (result) => {
        if ('answer' in result) resolve(result.answer);
        else reject(result.error);
      });
      this.#emit({ type: 'ask', ask: { id, question: trimmed } });
    });
  }

  /**
   * Deliver the student's answer to a pending `ask_student` question (decision 0013). Returns
   * whether an ask with that id was waiting; an answer to an unknown or already-settled ask is a
   * no-op the caller can report.
   */
  answerAsk(id: string, answer: string): boolean {
    const settle = this.#pendingAsks.get(id);
    if (settle === undefined) return false;
    this.#pendingAsks.delete(id);
    settle({ answer });
    return true;
  }

  /** Reject every pending ask and tell the window to clear its prompt. */
  #cancelPendingAsks(reason: string): void {
    if (this.#pendingAsks.size === 0) return;
    const error = new Error(reason);
    for (const [id, settle] of this.#pendingAsks) {
      this.#emit({ type: 'ask.cancel', id });
      settle({ error });
    }
    this.#pendingAsks.clear();
  }

  /**
   * Set the student's working window (decision 0012). It is clamped to the course ceiling and takes
   * effect when the agent next starts; a running agent keeps the window it was launched with.
   * Returns the window actually applied (after clamping).
   */
  updateContextWindow(contextWindow: ContextWindow): ContextWindow {
    const ceiling = this.#state.agent.contextWindowCeiling;
    const applied = contextWindow <= ceiling ? contextWindow : ceiling;
    this.#contextWindow = applied;
    this.#setState(undefined, { contextWindow: applied });
    return applied;
  }

  /** Open a shell in the lab for connection `owner`; returns the terminal's id. */
  async openTerminal(
    owner: string,
    size: TerminalSize,
    callbacks: TerminalCallbacks,
  ): Promise<string> {
    const lab = this.#lab;
    if (this.#state.lab.phase !== 'ready' || lab === undefined)
      throw new HostOperationError('no_lab', 'start a lab first');
    if (this.#terminals.size >= MAX_TERMINALS) {
      throw new HostOperationError(
        'busy',
        `at most ${String(MAX_TERMINALS)} terminals can be open`,
      );
    }
    const id = `t${String(this.#nextTerminal++)}`;
    const open =
      this.#options.openTerminal ??
      ((...args: Parameters<typeof LabTerminal.open>) => LabTerminal.open(...args));
    try {
      const handle = await open(
        lab.access,
        size,
        {
          data: (text) => {
            callbacks.data(text);
          },
          exit: (code) => {
            this.#terminals.delete(id);
            callbacks.exit(code);
          },
        },
        this.#log.child({ component: 'terminal', terminalId: id }),
      );
      this.#terminals.set(id, { owner, handle });
      return id;
    } catch (error) {
      throw new HostOperationError('terminal_failed', describe(error));
    }
  }

  /** The terminal `id` if `owner` opened it. */
  terminal(owner: string, id: string): TerminalHandle | undefined {
    const entry = this.#terminals.get(id);
    return entry?.owner === owner ? entry.handle : undefined;
  }

  closeTerminal(id: string): void {
    const entry = this.#terminals.get(id);
    if (entry === undefined) return;
    this.#terminals.delete(id);
    entry.handle.close();
  }

  closeTerminalsOf(owner: string): void {
    for (const [id, entry] of this.#terminals) if (entry.owner === owner) this.closeTerminal(id);
  }

  /** Stop the agent and close terminals. The lab keeps running, to be reused next time. */
  async close(): Promise<void> {
    if (this.#closed) return;
    this.#closed = true;
    for (const id of [...this.#terminals.keys()]) this.closeTerminal(id);
    await this.#queue;
    await this.#stopAgent();
    this.#listeners.clear();
  }
}
