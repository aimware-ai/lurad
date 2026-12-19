/**
 * `lurad-bridge`: a private side channel between the DeepSeek Harness and the Lurad Host.
 *
 * dsh's SDK mode (stdio JSON-RPC) reports each finished step, but not the model's text while it
 * is being written, and it has no way to stop a running turn. This plugin adds both over two
 * extra pipes the Host opens when it starts dsh (file descriptors 3 and 4 by default), one per
 * direction. A single pipe for both directions deadlocks on Windows: Node opens an inherited pipe
 * there as a synchronous handle, and a pending read holds back every write on that handle.
 *
 * - out (fd 3): `{"type":"bridge.ready","version":1,"guard":{"host":...,"cwd":...}}` once, then `{"type":"stream",...}` for every
 *   live text, reasoning and tool-call fragment of every agent's model stream, and
 *   `{"type":"tool.request",...}` when a Lurad tool asks the Host to run a lab operation;
 * - in (fd 4): `{"type":"cancel","sessionId":"..."}` stops that session's running turn, answered
 *   on fd 3 with `{"type":"cancel.result","sessionId":"...","cancelled":true|false}`;
 *   `{"type":"tool.result","id":"...","result":...}` answers a `tool.request`.
 *
 * The bridge injects `luradLabGuard`, the service `lurad-lab` provides once its checks are in
 * place, so `bridge.ready` (which carries that guard's host and directory) means the lab guard is
 * live. It provides `luradBridge`, the request/response side the Lurad toolset forwards its lab
 * tools over (the Host is the authoritative gate; decision 0011). One JSON object per line. The
 * channel carries no secrets. Like `lurad-lab`, this file is loaded by absolute path from the Host's
 * profile overlay and imports only Node's own modules.
 */
import { randomUUID } from 'node:crypto';
import { Socket } from 'node:net';
import { createInterface } from 'node:readline';

/** The stream fragments forwarded to the Host; other chunk types (usage, finish) are dropped. */
export type StreamChunk =
  | { type: 'block-start'; index: number; blockType: string }
  | { type: 'text-delta'; index: number; text: string }
  | { type: 'reasoning-delta'; index: number; text: string }
  | { type: 'tool-call-delta'; index: number; id: string; name?: string; argumentsDelta: string };

/** dsh's `AssistantStreamFrame`, reduced to the fields this plugin reads. */
export type AssistantStreamFrame =
  | { type: 'start'; attemptId: string; turn: number; step: number }
  | { type: 'chunk'; attemptId: string; chunk: { type: string } }
  | { type: 'end'; attemptId: string };

export interface BridgeAgent {
  readonly session: { readonly id: string };
  cancel(cause: { kind: 'user' }): void;
}

/** The outcome of a `luradBridge` request: a lab operation the Host ran, or its refusal. */
export type ToolBridgeResult =
  { readonly ok: true; readonly value: unknown } | { readonly ok: false; readonly reason: string };

/**
 * The service this plugin provides to the Lurad toolset. `request` forwards one lab operation to
 * the Host over the bridge and resolves with the Host's answer. It never rejects: a cancelled turn
 * (`signal`) or a channel that does not answer in time resolves as `{ ok: false }`, so a tool call
 * cannot hang a turn.
 */
export interface LuradBridge {
  request(tool: string, input: unknown, signal?: AbortSignal): Promise<ToolBridgeResult>;
}

export interface BridgePluginContext {
  readonly luradLabGuard: { readonly host: string; readonly cwd: string };
  readonly agents: { get(sessionId: string): BridgeAgent | undefined };
  readonly logger?: { warn(message: string): void };
  provide(name: 'luradBridge', value: LuradBridge): () => void;
  on(
    name: 'agent/assistant-stream',
    listener: (payload: { agent: BridgeAgent; frame: AssistantStreamFrame }) => void,
    options: { global: true },
  ): () => void;
}

/** What the plugin writes to the Host. */
export type BridgeOutMessage =
  | { type: 'bridge.ready'; version: 1; guard: { host: string; cwd: string } }
  | {
      type: 'stream';
      sessionId: string;
      attemptId: string;
      frame:
        | { type: 'start'; turn: number; step: number }
        | { type: 'chunk'; chunk: StreamChunk }
        | { type: 'end' };
    }
  | { type: 'cancel.result'; sessionId: string; cancelled: boolean }
  | { type: 'tool.request'; id: string; tool: string; input: unknown };

/** What the Host may send to the plugin. */
export type BridgeInMessage =
  | { type: 'cancel'; sessionId: string }
  | { type: 'tool.result'; id: string; result: ToolBridgeResult };

export interface BridgeConfig {
  /** File descriptor of the pipe dsh writes to the Host. */
  readonly out: number;
  /** File descriptor of the pipe the Host writes to dsh. */
  readonly in: number;
}

export interface BridgeChannel {
  write(line: string): void;
  onLine(listener: (line: string) => void): void;
}

export const name = 'lurad-bridge';
export const inject = ['agents', 'luradLabGuard'];

const FORWARDED_CHUNKS = new Set([
  'block-start',
  'text-delta',
  'reasoning-delta',
  'tool-call-delta',
]);
/** A Host line longer than this is dropped. Most Host commands are tiny (a cancel, a scan's open
 * ports), but `read_spill` returns a recovered tool output (the Host caps it well under this), so
 * the bound is generous. The inbound pipe is Host-to-dsh and carries no untrusted data. */
const MAX_IN_LINE = 1_048_576;

/** How long a `luradBridge` request waits for the Host before it resolves as a failure. */
const REQUEST_TIMEOUT_MS = 180_000;

export function parseConfig(value: unknown): BridgeConfig {
  const raw = typeof value === 'object' && value !== null ? (value as Record<string, unknown>) : {};
  const fd = (key: 'out' | 'in', fallback: number): number => {
    const given = raw[key];
    if (given === undefined) return fallback;
    if (typeof given !== 'number' || !Number.isInteger(given) || given < 3) {
      throw new TypeError(`lurad-bridge: "${key}" must be a file descriptor of at least 3`);
    }
    return given;
  };
  const config = { out: fd('out', 3), in: fd('in', 4) };
  if (config.out === config.in) {
    throw new TypeError('lurad-bridge: "out" and "in" must be different pipes');
  }
  return config;
}

/** Map one dsh frame to the message the Host receives, or `undefined` to drop it. */
export function streamMessage(
  sessionId: string,
  frame: AssistantStreamFrame,
): BridgeOutMessage | undefined {
  switch (frame.type) {
    case 'start':
      return {
        type: 'stream',
        sessionId,
        attemptId: frame.attemptId,
        frame: { type: 'start', turn: frame.turn, step: frame.step },
      };
    case 'end':
      return { type: 'stream', sessionId, attemptId: frame.attemptId, frame: { type: 'end' } };
    case 'chunk':
      if (!FORWARDED_CHUNKS.has(frame.chunk.type)) return undefined;
      return {
        type: 'stream',
        sessionId,
        attemptId: frame.attemptId,
        frame: { type: 'chunk', chunk: frame.chunk as StreamChunk },
      };
  }
}

/** Parse a `tool.result`'s `result` field; `undefined` when it is not a well-formed outcome. */
function parseToolResult(raw: unknown): ToolBridgeResult | undefined {
  if (typeof raw !== 'object' || raw === null) return undefined;
  const { ok, value, reason } = raw as Record<string, unknown>;
  if (ok === true) return { ok: true, value };
  if (ok === false && typeof reason === 'string') return { ok: false, reason };
  return undefined;
}

/** Parse one line from the Host; `undefined` for anything that is not a known command. */
export function parseInMessage(line: string): BridgeInMessage | undefined {
  if (line.length > MAX_IN_LINE) return undefined;
  let value: unknown;
  try {
    value = JSON.parse(line);
  } catch {
    return undefined;
  }
  if (typeof value !== 'object' || value === null) return undefined;
  const { type, sessionId, id, result } = value as Record<string, unknown>;
  if (type === 'cancel' && typeof sessionId === 'string' && sessionId.length > 0) {
    return { type, sessionId };
  }
  if (type === 'tool.result' && typeof id === 'string' && id.length > 0) {
    const parsed = parseToolResult(result);
    if (parsed !== undefined) return { type, id, result: parsed };
  }
  return undefined;
}

/** The real channel: one socket per inherited pipe. A failure ends forwarding, never dsh. */
export function openChannel(config: BridgeConfig, warn: (message: string) => void): BridgeChannel {
  const out = new Socket({ fd: config.out, readable: false, writable: true });
  const input = new Socket({ fd: config.in, readable: true, writable: false });
  let open = true;
  const fail = (error: Error) => {
    if (open) warn(`lurad-bridge: channel failed: ${error.message}`);
    open = false;
  };
  out.on('error', fail);
  input.on('error', fail);
  out.on('close', () => {
    open = false;
  });
  return {
    write(line) {
      if (open) out.write(line);
    },
    onLine(listener) {
      createInterface({ input, crlfDelay: Infinity }).on('line', listener);
    },
  };
}

export function apply(ctx: BridgePluginContext, rawConfig: unknown, channel?: BridgeChannel): void {
  const config = parseConfig(rawConfig);
  const warn = (message: string) => ctx.logger?.warn(message);
  const bridge = channel ?? openChannel(config, warn);
  const send = (message: BridgeOutMessage) => {
    bridge.write(`${JSON.stringify(message)}\n`);
  };

  // Outstanding `luradBridge` requests, keyed by the id echoed back in a `tool.result`. The stored
  // function settles the request exactly once (whichever of the Host, a timeout or cancellation
  // calls it first) and cleans up its timer and abort listener.
  const pending = new Map<string, (result: ToolBridgeResult) => void>();

  ctx.on(
    'agent/assistant-stream',
    ({ agent, frame }) => {
      const message = streamMessage(agent.session.id, frame);
      if (message !== undefined) send(message);
    },
    { global: true },
  );

  bridge.onLine((line) => {
    const command = parseInMessage(line);
    if (command === undefined) {
      warn('lurad-bridge: ignored a line that is not a known command');
      return;
    }
    if (command.type === 'tool.result') {
      const settle = pending.get(command.id);
      if (settle === undefined) {
        warn('lurad-bridge: ignored a tool.result with no pending request');
        return;
      }
      settle(command.result);
      return;
    }
    const agent = ctx.agents.get(command.sessionId);
    agent?.cancel({ kind: 'user' });
    send({ type: 'cancel.result', sessionId: command.sessionId, cancelled: agent !== undefined });
  });

  ctx.provide('luradBridge', {
    request(tool, input, signal) {
      return new Promise<ToolBridgeResult>((resolve) => {
        if (signal?.aborted === true) {
          resolve({ ok: false, reason: 'the request was cancelled' });
          return;
        }
        const id = randomUUID();
        // The first of the Host's answer, the timeout and cancellation settles the request; the
        // map entry is the once-guard, so the rest are no-ops.
        const finish = (result: ToolBridgeResult): void => {
          if (!pending.delete(id)) return;
          clearTimeout(timer);
          signal?.removeEventListener('abort', onAbort);
          resolve(result);
        };
        function onAbort(): void {
          finish({ ok: false, reason: 'the request was cancelled' });
        }
        pending.set(id, finish);
        signal?.addEventListener('abort', onAbort, { once: true });
        const timer = setTimeout(() => {
          finish({ ok: false, reason: 'the lab did not answer in time' });
        }, REQUEST_TIMEOUT_MS);
        timer.unref();
        send({ type: 'tool.request', id, tool, input });
      });
    },
  });

  const { host, cwd } = ctx.luradLabGuard;
  send({ type: 'bridge.ready', version: 1, guard: { host, cwd } });
}
