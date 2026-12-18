/**
 * One DeepSeek Harness runtime in SDK mode, started for one lab.
 *
 * The Host speaks JSON-RPC 2.0 (one object per line) with dsh over stdin and stdout, and reads
 * `lurad-bridge` messages on fd 3 and writes bridge commands on fd 4. Start-up succeeds only
 * when the bridge reports in with the lab guard pinned to the expected host and folder, and
 * `initialize` succeeds; otherwise the process is stopped and start-up fails.
 *
 * dsh runs from its TypeScript source through the `tsx` loader in its own workspace, with an
 * environment that holds the gateway's address and per-launch token, never the provider key.
 */
import { spawn } from 'node:child_process';
import type { ChildProcess } from 'node:child_process';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { createInterface } from 'node:readline';
import type { Readable, Writable } from 'node:stream';
import { pathToFileURL } from 'node:url';

import type { Logger } from '@lurad/log';
import type { BridgeInMessage, BridgeOutMessage, ToolBridgeResult } from '@lurad/plugins/bridge';
import type { Effort } from '@lurad/protocol';

import { childEnv } from './env.js';

/** A persisted dsh session event (`session.event` notification), kept loosely typed. */
export interface DshSessionEvent {
  readonly type: string;
  readonly seq: number;
  readonly data: unknown;
}

export interface DshEvents {
  sessionEvent(sessionId: string, event: DshSessionEvent): void;
  status(sessionId: string, status: 'idle' | 'running'): void;
  stream(message: Extract<BridgeOutMessage, { type: 'stream' }>): void;
  exit(code: number | null, signal: NodeJS.Signals | null): void;
}

export interface DshStartOptions {
  readonly dshDir: string;
  readonly overlayFile: string;
  /** dsh's working folder on this computer; an empty folder, since no tool may use it. */
  readonly localCwd: string;
  readonly dshHome: string;
  readonly gatewayBaseUrl: string;
  readonly gatewayToken: string;
  readonly model: string;
  readonly effort: Effort;
  /** The guard dsh must report: the lab's host handle and workspace. */
  readonly expectGuard: { readonly host: string; readonly cwd: string };
  readonly log: Logger;
  readonly events: Partial<DshEvents>;
  readonly startTimeoutMs?: number;
  /**
   * Answer a `tool.request` from `lurad-tools` (decision 0011). Must always resolve; its result is
   * written back on the bridge. Omitted for a profile with no Lurad tools, which never sends one.
   */
  readonly onToolRequest?: (request: {
    readonly tool: string;
    readonly input: unknown;
  }) => Promise<ToolBridgeResult>;
}

export class DshError extends Error {
  override readonly name = 'DshError';
}

/** Paths inside the vendored dsh checkout that must exist before it can run. */
export function dshPaths(dshDir: string) {
  return {
    bin: join(dshDir, 'apps', 'cli', 'src', 'bin.ts'),
    tsx: join(dshDir, 'node_modules', 'tsx', 'dist', 'esm', 'index.mjs'),
    tsconfig: join(dshDir, 'tsconfig.base.json'),
    execHostDaemon: join(dshDir, 'packages', 'experimental', 'exec-host', 'lib', 'daemon.js'),
  };
}

/** Throws a {@link DshError} saying what to run when the dsh checkout is not ready. */
export function checkDshInstall(dshDir: string): void {
  const paths = dshPaths(dshDir);
  if (!existsSync(paths.tsx)) {
    throw new DshError(`dsh's dependencies are not installed in ${dshDir}; run "pnpm dsh:prepare"`);
  }
  if (!existsSync(paths.execHostDaemon)) {
    throw new DshError(
      `dsh's execution-host daemon is not built in ${dshDir}; run "pnpm dsh:prepare"`,
    );
  }
}

interface Pending {
  resolve(value: unknown): void;
  reject(error: Error): void;
}

const MAX_LOGGED_LINE = 2000;

export class DshProcess {
  readonly #child: ChildProcess;
  readonly #pipes: {
    readonly stdin: Writable;
    readonly stdout: Readable;
    readonly stderr: Readable;
    readonly bridgeOut: Readable;
    readonly bridgeIn: Writable;
  };
  readonly #log: Logger;
  readonly #events: Partial<DshEvents>;
  readonly #onToolRequest: DshStartOptions['onToolRequest'];
  readonly #pending = new Map<number, Pending>();
  readonly #cancels = new Map<string, ((cancelled: boolean) => void)[]>();
  readonly #exited: Promise<void>;
  #nextId = 1;
  #closed = false;
  /** Set when dsh reports a plugin that did not load; start-up then fails. */
  #loadFailure: string | undefined;

  private constructor(child: ChildProcess, options: DshStartOptions) {
    this.#child = child;
    const [stdin, stdout, stderr, bridgeOut, bridgeIn] = child.stdio;
    if (!stdin || !stdout || !stderr || !bridgeOut || !bridgeIn) {
      child.kill('SIGKILL');
      throw new DshError('dsh was started without its pipes');
    }
    this.#pipes = {
      stdin,
      stdout,
      stderr,
      bridgeOut: bridgeOut as Readable,
      bridgeIn: bridgeIn as Writable,
    };
    this.#log = options.log;
    this.#events = options.events;
    this.#onToolRequest = options.onToolRequest;
    this.#exited = new Promise((resolve) => {
      child.once('exit', (code, signal) => {
        this.#closed = true;
        const error = new DshError(`dsh exited (code ${String(code)}, signal ${String(signal)})`);
        for (const pending of this.#pending.values()) pending.reject(error);
        this.#pending.clear();
        for (const waiters of this.#cancels.values()) for (const waiter of waiters) waiter(false);
        this.#cancels.clear();
        this.#events.exit?.(code, signal);
        resolve();
      });
    });
  }

  /** Start dsh, wait for the bridge and the guard, and run `initialize`. */
  static async start(options: DshStartOptions): Promise<DshProcess> {
    checkDshInstall(options.dshDir);
    const paths = dshPaths(options.dshDir);
    const child = spawn(
      process.execPath,
      [
        '--import',
        pathToFileURL(paths.tsx).href,
        paths.bin,
        '--profile',
        'sdk-minimal',
        '--patch',
        options.overlayFile,
      ],
      {
        cwd: options.localCwd,
        stdio: ['pipe', 'pipe', 'pipe', 'pipe', 'pipe'],
        windowsHide: true,
        env: childEnv({
          TSX_TSCONFIG_PATH: paths.tsconfig,
          DSH_HOME: options.dshHome,
          DEEPSEEK_BASE_URL: options.gatewayBaseUrl,
          DEEPSEEK_API_KEY: options.gatewayToken,
        }),
      },
    );
    const dsh = new DshProcess(child, options);
    try {
      const ready = dsh.#wire();
      await withTimeout(ready, options.startTimeoutMs ?? 120_000, 'dsh did not start in time');
      const guard = await ready;
      if (guard.host !== options.expectGuard.host || guard.cwd !== options.expectGuard.cwd) {
        throw new DshError('dsh reported a lab guard for a different host or folder');
      }
      await dsh.#request('initialize', {
        cwd: options.localCwd,
        provider: 'deepseek-official',
        model: options.model,
        reasoningEffort: options.effort,
        approvalRequests: false,
        capabilities: { userQuestions: false },
      });
      if (dsh.#loadFailure !== undefined) {
        throw new DshError(`dsh could not load every plugin: ${dsh.#loadFailure}`);
      }
      options.log.info('dsh ready', { pid: child.pid, guard });
      return dsh;
    } catch (error) {
      await dsh.stop();
      throw error;
    }
  }

  /** Hook up all streams; resolves with the guard from `bridge.ready`. */
  #wire(): Promise<{ host: string; cwd: string }> {
    const child = this.#child;
    let guardResolve!: (guard: { host: string; cwd: string }) => void;
    let guardReject!: (error: Error) => void;
    const guard = new Promise<{ host: string; cwd: string }>((resolve, reject) => {
      guardResolve = resolve;
      guardReject = reject;
    });
    void this.#exited.then(() => {
      guardReject(new DshError('dsh exited during start-up; see its log lines above'));
    });
    child.once('error', (error) => {
      guardReject(new DshError(`dsh could not be started: ${error.message}`));
    });
    const pipes = this.#pipes;
    pipes.stdin.on('error', () => undefined);
    pipes.bridgeIn.on('error', () => undefined);

    // dsh's own diagnostics. A plugin that did not activate is fatal: Lurad's guard may be missing.
    createInterface({ input: pipes.stderr, crlfDelay: Infinity }).on('line', (line) => {
      if (line.trim() === '') return;
      if (line.includes('did not activate')) {
        this.#loadFailure ??= line.slice(0, MAX_LOGGED_LINE);
        guardReject(new DshError(`dsh could not load every plugin: ${this.#loadFailure}`));
      }
      this.#log.warn('dsh', { line: line.slice(0, MAX_LOGGED_LINE) });
    });

    createInterface({ input: pipes.stdout, crlfDelay: Infinity }).on('line', (line) => {
      this.#onRpcLine(line);
    });

    createInterface({ input: pipes.bridgeOut, crlfDelay: Infinity }).on('line', (line) => {
      let message: BridgeOutMessage;
      try {
        message = JSON.parse(line) as BridgeOutMessage;
      } catch {
        this.#log.warn('bridge sent a line that is not JSON');
        return;
      }
      switch (message.type) {
        case 'bridge.ready':
          guardResolve(message.guard);
          break;
        case 'stream':
          this.#events.stream?.(message);
          break;
        case 'cancel.result': {
          const waiters = this.#cancels.get(message.sessionId);
          this.#cancels.delete(message.sessionId);
          for (const waiter of waiters ?? []) waiter(message.cancelled);
          break;
        }
        case 'tool.request':
          this.#onBridgeToolRequest(message);
          break;
      }
    });
    return guard;
  }

  /** Answer a Lurad tool's bridge request, writing a `tool.result` back whatever the outcome. */
  #onBridgeToolRequest(message: Extract<BridgeOutMessage, { type: 'tool.request' }>): void {
    const reply = (result: ToolBridgeResult) => {
      this.#sendBridge({ type: 'tool.result', id: message.id, result });
    };
    const handler = this.#onToolRequest;
    if (handler === undefined) {
      this.#log.warn('a Lurad tool request arrived but no handler is configured', {
        tool: message.tool,
      });
      reply({ ok: false, reason: 'the Host cannot run lab tools for this agent' });
      return;
    }
    handler({ tool: message.tool, input: message.input }).then(reply, (error: unknown) => {
      this.#log.error('a Lurad tool request handler threw', {
        tool: message.tool,
        error: error instanceof Error ? error.message : String(error),
      });
      reply({ ok: false, reason: 'the lab tool failed on the Host' });
    });
  }

  #sendBridge(message: BridgeInMessage): void {
    if (this.#closed) return;
    this.#pipes.bridgeIn.write(`${JSON.stringify(message)}\n`);
  }

  #onRpcLine(line: string): void {
    let message: Record<string, unknown>;
    try {
      message = JSON.parse(line) as Record<string, unknown>;
    } catch {
      this.#log.warn('dsh printed a line that is not JSON-RPC', {
        line: line.slice(0, MAX_LOGGED_LINE),
      });
      return;
    }
    const { id, method, params } = message;
    if (method === undefined && (typeof id === 'number' || typeof id === 'string')) {
      const pending = this.#pending.get(Number(id));
      if (pending === undefined) return;
      this.#pending.delete(Number(id));
      const error = message.error as { message?: unknown } | undefined;
      if (error !== undefined)
        pending.reject(
          new DshError(typeof error.message === 'string' ? error.message : 'dsh request failed'),
        );
      else pending.resolve(message.result);
      return;
    }
    if (typeof method !== 'string') return;
    if (id !== undefined) {
      // A request from dsh. Lurad asks dsh for no approvals or questions; refuse anything else.
      this.#log.warn('dsh asked the Host something it does not answer', { method });
      const result =
        method === 'approval/request'
          ? { result: { outcome: 'rejected' } }
          : method === 'user-question/ask'
            ? { result: { cancelled: true } }
            : { error: { code: -32601, message: 'method not handled by the Lurad Host' } };
      this.#send({ jsonrpc: '2.0', id, ...result });
      return;
    }
    const p = params as Record<string, unknown> | undefined;
    if (p === undefined) return;
    if (method === 'session.event' && typeof p.sessionId === 'string') {
      this.#events.sessionEvent?.(p.sessionId, p.event as DshSessionEvent);
    } else if (method === 'session.status' && typeof p.sessionId === 'string') {
      if (p.status === 'idle' || p.status === 'running')
        this.#events.status?.(p.sessionId, p.status);
    }
  }

  #send(message: unknown): void {
    if (this.#closed) return;
    this.#pipes.stdin.write(`${JSON.stringify(message)}\n`);
  }

  #request(method: string, params: unknown): Promise<unknown> {
    if (this.#closed) return Promise.reject(new DshError('dsh is not running'));
    const id = this.#nextId++;
    return new Promise((resolve, reject) => {
      this.#pending.set(id, { resolve, reject });
      this.#send({ jsonrpc: '2.0', id, method, params });
    });
  }

  get running(): boolean {
    return !this.#closed;
  }

  /** Queue a message for the session; dsh starts a turn, or runs it after the current one. */
  async prompt(sessionId: string, text: string): Promise<void> {
    await this.#request('session/prompt', {
      sessionId,
      contentBlocks: [{ type: 'text', text }],
    });
  }

  /** Stop the session's running turn. Resolves `false` when no agent had that session. */
  cancel(sessionId: string, timeoutMs = 10_000): Promise<boolean> {
    if (this.#closed) return Promise.resolve(false);
    const answer = new Promise<boolean>((resolve) => {
      const waiters = this.#cancels.get(sessionId) ?? [];
      waiters.push(resolve);
      this.#cancels.set(sessionId, waiters);
    });
    this.#sendBridge({ type: 'cancel', sessionId });
    return withTimeout(answer, timeoutMs, 'dsh did not answer the stop request').catch(() => false);
  }

  /** Ask dsh to shut down, then make sure it is gone. */
  async stop(timeoutMs = 10_000): Promise<void> {
    if (this.#closed) return;
    const graceful = this.#request('shutdown', {}).catch(() => undefined);
    await withTimeout(graceful, 3000, 'shutdown').catch(() => undefined);
    this.#pipes.stdin.end();
    const timer = setTimeout(() => {
      this.#log.warn('dsh did not stop in time; killing it');
      this.#child.kill('SIGKILL');
    }, timeoutMs);
    await this.#exited;
    clearTimeout(timer);
  }
}

function withTimeout<T>(promise: Promise<T>, ms: number, message: string): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => {
      reject(new DshError(message));
    }, ms);
    promise.then(
      (value) => {
        clearTimeout(timer);
        resolve(value);
      },
      (error: unknown) => {
        clearTimeout(timer);
        reject(error instanceof Error ? error : new Error(String(error)));
      },
    );
  });
}
