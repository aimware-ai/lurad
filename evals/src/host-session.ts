/**
 * Drives one Lurad Host over its window socket for the eval runner: start it, run a lab, send a
 * prompt, collect the agent's final answer, and tear the lab down. One session reuses a single
 * Host process across many tasks; each task gets a fresh lab.
 *
 * The Host is the real `lurad-host` binary, so a run exercises the whole stack (gateway, Lab
 * Controller, dsh, the lab). The runner points it at the real model through the gateway.
 */
import { spawn } from 'node:child_process';
import type { ChildProcessWithoutNullStreams } from 'node:child_process';
import { once } from 'node:events';
import { createInterface } from 'node:readline';

import type { AgentEvent, HostMessage, HostState, LabSummary } from '@lurad/protocol';
import { WebSocket } from 'ws';

export interface HostSessionOptions {
  /** Absolute path to the built `lurad-host` entry (`services/host/dist/main.js`). */
  readonly hostEntry: string;
  /** Environment for the Host (model, effort, LURAD_HOME, LURAD_ENV_FILE, profile, …). */
  readonly env: NodeJS.ProcessEnv;
  /** Per-launch window token (at least 32 characters, no spaces). */
  readonly token: string;
  /** Where to send the Host's stderr log lines; defaults to discarding them. */
  readonly onLog?: (line: string) => void;
  readonly startTimeoutMs?: number;
}

/** The outcome of one prompt: the agent's final answer and how the run ended. */
export interface RunResult {
  readonly outcome: 'completed' | 'stopped' | 'failed' | 'timeout';
  /** The concatenated text of the agent's final assistant messages. */
  readonly answer: string;
  /** Number of tool calls the agent made (final tool_call events). */
  readonly toolCalls: number;
  readonly message?: string;
}

interface Pending {
  resolve: (result: unknown) => void;
  reject: (error: Error) => void;
}

const DEFAULT_START_TIMEOUT = 180_000;

/** Join the Host's ready URL and the socket path, keeping any trailing path the Host gave. */
function socketUrl(ready: string): string {
  return ready;
}

export class HostSession {
  readonly #child: ChildProcessWithoutNullStreams;
  readonly #ws: WebSocket;
  #state: HostState;
  readonly #pending = new Map<string, Pending>();
  #seq = 0;
  /** Set while a prompt runs: collects the agent's events. */
  #collector: AgentCollector | undefined;
  readonly #stateWaiters = new Set<() => void>();

  private constructor(child: ChildProcessWithoutNullStreams, ws: WebSocket, initial: HostState) {
    this.#child = child;
    this.#ws = ws;
    this.#state = initial;
    ws.on('message', (data: Buffer) => {
      this.#onMessage(data.toString('utf8'));
    });
  }

  /** Spawn the Host, wait for its socket, connect, and return a ready session. */
  static async start(options: HostSessionOptions): Promise<HostSession> {
    const child = spawn(process.execPath, [options.hostEntry], {
      env: options.env,
      stdio: ['pipe', 'pipe', 'pipe'],
      windowsHide: true,
    });
    const stderr = createInterface({ input: child.stderr });
    stderr.on('line', (line) => options.onLog?.(line));

    child.stdin.write(`${options.token}\n`);

    const ready = await readReady(child, options.startTimeoutMs ?? DEFAULT_START_TIMEOUT);
    const ws = new WebSocket(socketUrl(ready.url), {
      headers: { Authorization: `Bearer ${options.token}` },
    });
    const hello = await firstHello(ws);
    return new HostSession(child, ws, hello.state);
  }

  get state(): HostState {
    return this.#state;
  }

  #onMessage(raw: string): void {
    let message: HostMessage;
    try {
      message = JSON.parse(raw) as HostMessage;
    } catch {
      return;
    }
    switch (message.type) {
      case 'reply': {
        const pending = this.#pending.get(message.requestId);
        if (pending === undefined) return;
        this.#pending.delete(message.requestId);
        if (message.ok) pending.resolve(message.result);
        else pending.reject(new Error(`${message.error.code}: ${message.error.message}`));
        return;
      }
      case 'state':
      case 'hello':
        this.#state = message.state;
        for (const waiter of [...this.#stateWaiters]) waiter();
        return;
      case 'agent':
        this.#collector?.add(message.event);
        return;
      default:
        return;
    }
  }

  #request<T>(type: string, extra: Record<string, unknown> = {}): Promise<T> {
    const requestId = `r${String(++this.#seq)}`;
    const payload = JSON.stringify({ type, requestId, ...extra });
    return new Promise<T>((resolve, reject) => {
      this.#pending.set(requestId, { resolve: resolve as (v: unknown) => void, reject });
      this.#ws.send(payload, (error) => {
        if (error) {
          this.#pending.delete(requestId);
          reject(error);
        }
      });
    });
  }

  /** Wait until `predicate(state)` holds, or reject after `timeoutMs`. */
  #waitForState(
    predicate: (state: HostState) => boolean,
    timeoutMs: number,
    what: string,
  ): Promise<void> {
    if (predicate(this.#state)) return Promise.resolve();
    return new Promise<void>((resolve, reject) => {
      const timer = setTimeout(() => {
        this.#stateWaiters.delete(check);
        reject(new Error(`timed out waiting for ${what}`));
      }, timeoutMs);
      const check = () => {
        if (!predicate(this.#state)) return;
        clearTimeout(timer);
        this.#stateWaiters.delete(check);
        resolve();
      };
      this.#stateWaiters.add(check);
    });
  }

  /** Start a lab for `exercise` and return its summary once it is ready. */
  async startLab(exercise: string, timeoutMs = 300_000): Promise<LabSummary> {
    await this.#request('lab.start', { exercise });
    await this.#waitForState(
      (state) => state.lab.phase === 'ready' || state.lab.phase === 'failed',
      timeoutMs,
      'the lab to be ready',
    );
    if (this.#state.lab.phase !== 'ready' || this.#state.lab.summary === undefined) {
      throw new Error(`lab failed to start: ${this.#state.lab.error ?? 'unknown error'}`);
    }
    // The agent comes up after the lab; wait until it is idle before prompting.
    await this.#waitForState(
      (state) => state.agent.phase === 'idle' || state.agent.phase === 'failed',
      timeoutMs,
      'the agent to be ready',
    );
    if (this.#state.agent.phase === 'failed') {
      throw new Error(`agent failed to start: ${this.#state.agent.error ?? 'unknown error'}`);
    }
    return this.#state.lab.summary;
  }

  /** Send one prompt and collect the agent's answer, stopping it if it runs past `timeoutMs`. */
  async runPrompt(text: string, timeoutMs: number): Promise<RunResult> {
    const collector = new AgentCollector();
    this.#collector = collector;
    try {
      await this.#request('chat.send', { text });
      const timedOut = await collector.done(timeoutMs);
      if (timedOut) {
        await this.#request('chat.stop').catch(() => undefined);
        await collector.done(30_000);
        return { outcome: 'timeout', answer: collector.answer(), toolCalls: collector.toolCalls };
      }
      const result = collector.result;
      return {
        outcome: result?.outcome ?? 'failed',
        answer: collector.answer(),
        toolCalls: collector.toolCalls,
        ...(result?.message !== undefined ? { message: result.message } : {}),
      };
    } finally {
      this.#collector = undefined;
    }
  }

  async deleteLab(timeoutMs = 120_000): Promise<void> {
    await this.#request('lab.delete').catch(() => undefined);
    await this.#waitForState(
      (state) => state.lab.phase === 'none' || state.lab.phase === 'failed',
      timeoutMs,
      'the lab to be removed',
    ).catch(() => undefined);
  }

  async close(): Promise<void> {
    try {
      this.#ws.close();
    } catch {
      // ignore
    }
    this.#child.stdin.end();
    const exited = once(this.#child, 'exit');
    const timer = setTimeout(() => this.#child.kill('SIGKILL'), 10_000);
    try {
      await exited;
    } finally {
      clearTimeout(timer);
    }
  }
}

/** Accumulates a single prompt's agent events into a final answer and outcome. */
class AgentCollector {
  /** Final assistant text by `turn:step:index`, in arrival order. */
  readonly #answers = new Map<string, string>();
  readonly #seenCalls = new Set<string>();
  result: { outcome: 'completed' | 'stopped' | 'failed'; message?: string } | undefined;
  #resolve: (() => void) | undefined;

  add(event: AgentEvent): void {
    if (event.type === 'assistant' && event.final) {
      this.#answers.set(
        `${String(event.turn)}:${String(event.step)}:${String(event.index)}`,
        event.text,
      );
    } else if (event.type === 'tool_call' && event.final) {
      this.#seenCalls.add(event.callId);
    } else if (event.type === 'result') {
      this.result = {
        outcome: event.outcome,
        ...(event.message !== undefined ? { message: event.message } : {}),
      };
      this.#resolve?.();
    }
  }

  get toolCalls(): number {
    return this.#seenCalls.size;
  }

  answer(): string {
    return [...this.#answers.values()].join('\n').trim();
  }

  /** Resolve `true` if `timeoutMs` elapses before a `result` event, else `false`. */
  done(timeoutMs: number): Promise<boolean> {
    if (this.result !== undefined) return Promise.resolve(false);
    return new Promise<boolean>((resolve) => {
      const timer = setTimeout(() => {
        this.#resolve = undefined;
        resolve(true);
      }, timeoutMs);
      this.#resolve = () => {
        clearTimeout(timer);
        resolve(false);
      };
    });
  }
}

/** Read the Host's `{ready,url}` line from stdout, or reject if it dies or is too slow. */
function readReady(
  child: ChildProcessWithoutNullStreams,
  timeoutMs: number,
): Promise<{ url: string }> {
  return new Promise((resolve, reject) => {
    const lines = createInterface({ input: child.stdout });
    const timer = setTimeout(() => {
      cleanup();
      reject(new Error('the Host did not report ready in time'));
    }, timeoutMs);
    const onExit = (code: number | null) => {
      cleanup();
      reject(new Error(`the Host exited before reporting ready (code ${String(code)})`));
    };
    const cleanup = () => {
      clearTimeout(timer);
      lines.close();
      child.off('exit', onExit);
    };
    lines.on('line', (line) => {
      let parsed: unknown;
      try {
        parsed = JSON.parse(line);
      } catch {
        return;
      }
      if (
        typeof parsed === 'object' &&
        parsed !== null &&
        (parsed as { ready?: unknown }).ready === true &&
        typeof (parsed as { url?: unknown }).url === 'string'
      ) {
        cleanup();
        resolve({ url: (parsed as { url: string }).url });
      }
    });
    child.on('exit', onExit);
  });
}

/** Wait for the Host's first `hello` message after the socket opens. */
function firstHello(ws: WebSocket): Promise<{ state: HostState }> {
  return new Promise((resolve, reject) => {
    const onError = (error: Error) => {
      cleanup();
      reject(error);
    };
    const onMessage = (data: Buffer) => {
      let message: HostMessage;
      try {
        message = JSON.parse(data.toString('utf8')) as HostMessage;
      } catch {
        return;
      }
      if (message.type === 'hello') {
        cleanup();
        resolve({ state: message.state });
      }
    };
    const onClose = () => {
      cleanup();
      reject(new Error('the Host socket closed before hello'));
    };
    const cleanup = () => {
      ws.off('error', onError);
      ws.off('message', onMessage);
      ws.off('close', onClose);
    };
    ws.on('error', onError);
    ws.on('message', onMessage);
    ws.on('close', onClose);
  });
}
