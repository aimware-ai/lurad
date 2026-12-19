/**
 * The Lurad Host's window protocol: JSON messages over one WebSocket at `ws://127.0.0.1:<port>/v1`.
 *
 * The socket is local and authenticated with a per-launch token that only the Electron main
 * process holds (decision 0006). Every message is one JSON object with a `type`. The window sends
 * {@link ClientMessage}s; requests carry a `requestId` and get exactly one `reply`. The Host sends
 * {@link HostMessage}s: replies, state snapshots, agent events and terminal output.
 */
import type { ExerciseSummary, LabSummary } from './lab.js';

export const HOST_PROTOCOL_VERSION = 1;
export const HOST_SOCKET_PATH = '/v1';

/** Reasoning effort, the only model setting a student sees. */
export const EFFORTS = ['off', 'low', 'high', 'max'] as const;
export type Effort = (typeof EFFORTS)[number];

/**
 * The working-window stops in tokens: 256K, 512K (default) and 768K. The student's slider picks one
 * up to the course ceiling; the harness starts compressing near 80% of the chosen window (decision
 * 0012). The stops rise in steps of 256K, as the blueprint fixes them.
 */
export const CONTEXT_WINDOWS = [262_144, 524_288, 786_432] as const;
export type ContextWindow = (typeof CONTEXT_WINDOWS)[number];
export const DEFAULT_CONTEXT_WINDOW: ContextWindow = 524_288;
/** The largest stop; the default course ceiling when none is set. */
export const MAX_CONTEXT_WINDOW: ContextWindow = 786_432;

/** Whether `value` is one of the fixed working-window stops. */
export function isContextWindow(value: unknown): value is ContextWindow {
  return (CONTEXT_WINDOWS as readonly unknown[]).includes(value);
}

/** Caps the Host enforces on what a client sends. */
export const HOST_LIMITS = {
  /** One chat message, in UTF-16 code units. */
  chatText: 100_000,
  /** One student answer to an `ask_student` question (Learn mode, decision 0013). */
  askAnswer: 100_000,
  /** One chunk of terminal input. */
  terminalInput: 65_536,
  /** One WebSocket message from a client, in bytes. */
  clientMessageBytes: 262_144,
  terminalCols: { min: 2, max: 1000 },
  terminalRows: { min: 2, max: 500 },
} as const;

/**
 * The longest `ask_student` question the Host forwards to the window (Learn mode, decision 0013).
 * The question comes from the model, so the Host caps it before it reaches the window.
 */
export const ASK_QUESTION_MAX = 4_000;

const REQUEST_ID = /^[A-Za-z0-9_-]{1,64}$/;
/** An ask id is a Host-minted token (a UUID); it matches the request-id shape. */
const ASK_ID = REQUEST_ID;
const TERMINAL_ID = /^t[0-9]{1,9}$/;
const EXERCISE_ID = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/;

// ---------------------------------------------------------------------------------------------
// Window to Host

export type ClientRequest =
  | { type: 'exercises.list'; requestId: string }
  | { type: 'lab.start'; requestId: string; exercise: string }
  | { type: 'lab.delete'; requestId: string }
  | { type: 'chat.send'; requestId: string; text: string }
  | { type: 'chat.stop'; requestId: string }
  | { type: 'settings.update'; requestId: string; contextWindow: ContextWindow }
  /** The student's answer to an `ask_student` question, by its ask id (Learn mode, decision 0013). */
  | { type: 'ask.answer'; requestId: string; id: string; answer: string }
  | { type: 'terminal.open'; requestId: string; cols: number; rows: number };

/** Fire-and-forget messages: no reply. */
export type ClientNotice =
  | { type: 'terminal.input'; terminalId: string; data: string }
  | { type: 'terminal.resize'; terminalId: string; cols: number; rows: number }
  | { type: 'terminal.close'; terminalId: string };

export type ClientMessage = ClientRequest | ClientNotice;

// ---------------------------------------------------------------------------------------------
// Host to window

export type LabPhase = 'none' | 'starting' | 'ready' | 'deleting' | 'failed';
export type AgentPhase = 'offline' | 'starting' | 'idle' | 'running' | 'failed';

export interface HostState {
  readonly lab: {
    readonly phase: LabPhase;
    readonly summary?: LabSummary;
    /** Why the last lab operation failed; set only in phase `failed`. */
    readonly error?: string;
  };
  readonly agent: {
    readonly phase: AgentPhase;
    readonly model: string;
    readonly effort: Effort;
    /** The student's chosen working window; compression starts near 80% of it (decision 0012). */
    readonly contextWindow: ContextWindow;
    /** The course ceiling the slider may not exceed. */
    readonly contextWindowCeiling: ContextWindow;
    /** Learn mode: the agent coaches rather than solving, and may use `ask_student` (decision 0013). */
    readonly learnMode: boolean;
    readonly error?: string;
  };
}

/** An `ask_student` question the Host is waiting on, shown in the window (Learn mode, decision 0013). */
export interface AskPrompt {
  /** The ask id the student's answer is sent back with. */
  readonly id: string;
  /** The question the agent is asking the student. */
  readonly question: string;
}

/**
 * What the agent is doing, as the blueprint's typed events. Text, reasoning and tool-call input
 * stream in as `final: false` fragments to append; the `final: true` event for the same block
 * then carries the complete, logged content and replaces what was streamed. A block is
 * identified by `turn`, `step` and `index` (its position in the model's answer); tool calls also
 * by `callId`.
 */
export type AgentEvent =
  | { readonly type: 'turn_start'; readonly turn: number }
  | {
      readonly type: 'assistant' | 'reasoning';
      readonly turn: number;
      readonly step: number;
      readonly index: number;
      readonly text: string;
      readonly final: boolean;
    }
  | {
      readonly type: 'tool_call';
      readonly turn: number;
      readonly step: number;
      readonly index: number;
      readonly callId: string;
      /** Present once known; fragments after the first may omit it. */
      readonly name?: string;
      /** A fragment of the JSON arguments, or all of them when `final`. */
      readonly arguments: string;
      readonly final: boolean;
    }
  | {
      readonly type: 'tool_result';
      readonly turn: number;
      readonly step: number;
      readonly callId: string;
      readonly output: string;
      readonly isError: boolean;
    }
  | {
      readonly type: 'result';
      readonly turn: number;
      readonly outcome: 'completed' | 'stopped' | 'failed';
      readonly message?: string;
    };

export type HostErrorCode =
  | 'bad_request'
  | 'no_lab'
  | 'busy'
  | 'not_found'
  | 'lab_failed'
  | 'agent_failed'
  | 'terminal_failed'
  | 'internal';

export interface HostError {
  readonly code: HostErrorCode;
  readonly message: string;
}

export type HostReply =
  | {
      readonly type: 'reply';
      readonly requestId: string;
      readonly ok: true;
      readonly result?: unknown;
    }
  | {
      readonly type: 'reply';
      readonly requestId: string;
      readonly ok: false;
      readonly error: HostError;
    };

export type HostMessage =
  | {
      readonly type: 'hello';
      readonly version: typeof HOST_PROTOCOL_VERSION;
      readonly state: HostState;
    }
  | HostReply
  | { readonly type: 'state'; readonly state: HostState }
  | { readonly type: 'agent'; readonly event: AgentEvent }
  /** The agent is asking the student a question and waiting for `ask.answer` (decision 0013). */
  | { readonly type: 'ask'; readonly ask: AskPrompt }
  /** Retract a pending ask (the turn was stopped or the lab changed); clears its prompt. */
  | { readonly type: 'ask.cancel'; readonly id: string }
  | { readonly type: 'terminal.data'; readonly terminalId: string; readonly data: string }
  | { readonly type: 'terminal.exit'; readonly terminalId: string; readonly code: number | null };

/** Result of `exercises.list`. */
export interface ExercisesResult {
  readonly exercises: readonly ExerciseSummary[];
}
/** Result of `terminal.open`. */
export interface TerminalOpenResult {
  readonly terminalId: string;
}

// ---------------------------------------------------------------------------------------------
// Parsing what a client sends

/** Thrown for a message that is not a valid {@link ClientMessage}. Never echoes values. */
export class ClientMessageError extends TypeError {
  override readonly name = 'ClientMessageError';
  constructor(
    message: string,
    /** The request's id when it was readable, so the Host can still reply. */
    readonly requestId?: string,
  ) {
    super(message);
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function onlyKeys(
  record: Record<string, unknown>,
  keys: readonly string[],
  requestId?: string,
): void {
  for (const key of Object.keys(record)) {
    if (!keys.includes(key)) throw new ClientMessageError(`unexpected field "${key}"`, requestId);
  }
}

function text(
  record: Record<string, unknown>,
  key: string,
  max: number,
  requestId?: string,
  allowEmpty = false,
): string {
  const value = record[key];
  if (typeof value !== 'string' || (!allowEmpty && value.length === 0) || value.length > max) {
    throw new ClientMessageError(
      `"${key}" must be a string of 1 to ${String(max)} characters`,
      requestId,
    );
  }
  return value;
}

function matching(
  record: Record<string, unknown>,
  key: string,
  pattern: RegExp,
  requestId?: string,
): string {
  const value = record[key];
  if (typeof value !== 'string' || !pattern.test(value)) {
    throw new ClientMessageError(`"${key}" is missing or malformed`, requestId);
  }
  return value;
}

function size(
  record: Record<string, unknown>,
  key: string,
  range: { readonly min: number; readonly max: number },
  requestId?: string,
): number {
  const value = record[key];
  if (
    typeof value !== 'number' ||
    !Number.isInteger(value) ||
    value < range.min ||
    value > range.max
  ) {
    throw new ClientMessageError(
      `"${key}" must be an integer from ${String(range.min)} to ${String(range.max)}`,
      requestId,
    );
  }
  return value;
}

/** Parse one message from a client. Throws {@link ClientMessageError}. */
export function parseClientMessage(raw: string): ClientMessage {
  let value: unknown;
  try {
    value = JSON.parse(raw);
  } catch {
    throw new ClientMessageError('message is not JSON');
  }
  if (!isRecord(value)) throw new ClientMessageError('message is not an object');
  const type = value.type;
  const requestId =
    typeof value.requestId === 'string' && REQUEST_ID.test(value.requestId)
      ? value.requestId
      : undefined;

  const request = (keys: readonly string[]): string => {
    if (requestId === undefined)
      throw new ClientMessageError('"requestId" is missing or malformed');
    onlyKeys(value, ['type', 'requestId', ...keys], requestId);
    return requestId;
  };

  switch (type) {
    case 'exercises.list':
    case 'lab.delete':
    case 'chat.stop':
      return { type, requestId: request([]) };
    case 'lab.start': {
      const id = request(['exercise']);
      return { type, requestId: id, exercise: matching(value, 'exercise', EXERCISE_ID, id) };
    }
    case 'chat.send': {
      const id = request(['text']);
      const message = text(value, 'text', HOST_LIMITS.chatText, id);
      if (message.trim().length === 0) throw new ClientMessageError('"text" is empty', id);
      return { type, requestId: id, text: message };
    }
    case 'settings.update': {
      const id = request(['contextWindow']);
      const window = value.contextWindow;
      if (!isContextWindow(window)) {
        throw new ClientMessageError('"contextWindow" is not one of the allowed stops', id);
      }
      return { type, requestId: id, contextWindow: window };
    }
    case 'ask.answer': {
      const id = request(['id', 'answer']);
      return {
        type,
        requestId: id,
        id: matching(value, 'id', ASK_ID, id),
        answer: text(value, 'answer', HOST_LIMITS.askAnswer, id),
      };
    }
    case 'terminal.open': {
      const id = request(['cols', 'rows']);
      return {
        type,
        requestId: id,
        cols: size(value, 'cols', HOST_LIMITS.terminalCols, id),
        rows: size(value, 'rows', HOST_LIMITS.terminalRows, id),
      };
    }
    case 'terminal.input':
      onlyKeys(value, ['type', 'terminalId', 'data']);
      return {
        type,
        terminalId: matching(value, 'terminalId', TERMINAL_ID),
        data: text(value, 'data', HOST_LIMITS.terminalInput),
      };
    case 'terminal.resize':
      onlyKeys(value, ['type', 'terminalId', 'cols', 'rows']);
      return {
        type,
        terminalId: matching(value, 'terminalId', TERMINAL_ID),
        cols: size(value, 'cols', HOST_LIMITS.terminalCols),
        rows: size(value, 'rows', HOST_LIMITS.terminalRows),
      };
    case 'terminal.close':
      onlyKeys(value, ['type', 'terminalId']);
      return { type, terminalId: matching(value, 'terminalId', TERMINAL_ID) };
    default:
      throw new ClientMessageError('unknown message type', requestId);
  }
}

/** Parse one message from the Host, for clients. Checks the envelope only. */
export function parseHostMessage(raw: string): HostMessage {
  const value: unknown = JSON.parse(raw);
  if (!isRecord(value) || typeof value.type !== 'string') {
    throw new TypeError('host message is not an object with a type');
  }
  switch (value.type) {
    case 'hello':
    case 'reply':
    case 'state':
    case 'agent':
    case 'ask':
    case 'ask.cancel':
    case 'terminal.data':
    case 'terminal.exit':
      return value as unknown as HostMessage;
    default:
      throw new TypeError('unknown host message type');
  }
}
