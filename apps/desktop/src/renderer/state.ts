/**
 * The window's view of the Host, built from the Host's messages by a pure reducer.
 *
 * Agent events stream in: text, reasoning and tool-call input arrive as fragments
 * (`final: false`) to append, then a `final: true` event replaces the block with its complete,
 * logged content (protocol `AgentEvent`). A block is keyed by turn, step and index; tool calls
 * by `callId`.
 */
import type { AgentEvent, HostMessage, HostState } from '@lurad/protocol';

import type { LinkStatus } from '../shared/bridge.js';

export type ToolState = 'writing' | 'running' | 'done' | 'failed' | 'stopped';

export type Entry =
  | { readonly kind: 'student'; readonly key: string; readonly text: string }
  | {
      readonly kind: 'assistant' | 'reasoning';
      readonly key: string;
      readonly text: string;
      readonly streaming: boolean;
    }
  | {
      readonly kind: 'tool';
      readonly key: string;
      readonly name: string;
      /** The call's JSON arguments as far as they have arrived. */
      readonly input: string;
      readonly state: ToolState;
      readonly output?: string;
    }
  | {
      readonly kind: 'result';
      readonly key: string;
      readonly outcome: 'stopped' | 'failed';
      readonly message?: string;
    };

export interface ViewState {
  readonly link: LinkStatus;
  /** The Host's state; undefined until its hello arrives. */
  readonly host?: HostState;
  readonly entries: readonly Entry[];
  /** Grows with every change to the transcript, so the view can follow it. */
  readonly revision: number;
  /** Counts locally added student messages, for their keys. */
  readonly sent: number;
}

export const initialState: ViewState = {
  link: { phase: 'starting' },
  entries: [],
  revision: 0,
  sent: 0,
};

export type Action =
  | { readonly type: 'link'; readonly status: LinkStatus }
  | { readonly type: 'host'; readonly message: HostMessage }
  | { readonly type: 'student'; readonly text: string }
  | { readonly type: 'clear' };

function blockKey(event: { turn: number; step: number; index: number }, kind: string): string {
  return `${kind}:${String(event.turn)}:${String(event.step)}:${String(event.index)}`;
}

function upsert(entries: readonly Entry[], key: string, make: (old: Entry | undefined) => Entry) {
  const at = entries.findIndex((entry) => entry.key === key);
  if (at === -1) return [...entries, make(undefined)];
  const next = entries.slice();
  next[at] = make(entries[at]);
  return next;
}

/** Everything still open when a turn ends is closed: streams stop, unfinished tools stop. */
function closeTurn(entries: readonly Entry[]): Entry[] {
  return entries.map((entry) => {
    if ((entry.kind === 'assistant' || entry.kind === 'reasoning') && entry.streaming) {
      return { ...entry, streaming: false };
    }
    if (entry.kind === 'tool' && (entry.state === 'writing' || entry.state === 'running')) {
      return { ...entry, state: 'stopped' };
    }
    return entry;
  });
}

export function applyAgentEvent(entries: readonly Entry[], event: AgentEvent): readonly Entry[] {
  switch (event.type) {
    case 'turn_start':
      return entries;
    case 'assistant':
    case 'reasoning': {
      const key = blockKey(event, event.type);
      return upsert(entries, key, (old) => {
        const before = old?.kind === event.type ? old.text : '';
        return {
          kind: event.type,
          key,
          text: event.final ? event.text : before + event.text,
          streaming: !event.final,
        };
      });
    }
    case 'tool_call': {
      const key = `tool:${event.callId}`;
      return upsert(entries, key, (old) => {
        const tool = old?.kind === 'tool' ? old : undefined;
        return {
          kind: 'tool',
          key,
          name: event.name ?? tool?.name ?? 'tool',
          input: event.final ? event.arguments : (tool?.input ?? '') + event.arguments,
          state: event.final ? 'running' : 'writing',
          ...(tool?.output !== undefined ? { output: tool.output } : {}),
        };
      });
    }
    case 'tool_result': {
      const key = `tool:${event.callId}`;
      return upsert(entries, key, (old) => ({
        kind: 'tool',
        key,
        name: old?.kind === 'tool' ? old.name : 'tool',
        input: old?.kind === 'tool' ? old.input : '',
        state: event.isError ? 'failed' : 'done',
        output: event.output,
      }));
    }
    case 'result': {
      const closed = closeTurn(entries);
      if (event.outcome === 'completed') return closed;
      return [
        ...closed,
        {
          kind: 'result',
          key: `result:${String(event.turn)}`,
          outcome: event.outcome,
          ...(event.message !== undefined ? { message: event.message } : {}),
        },
      ];
    }
  }
}

function textSize(event: AgentEvent): number {
  switch (event.type) {
    case 'assistant':
    case 'reasoning':
      return event.text.length + 1;
    case 'tool_call':
      return event.arguments.length + 1;
    case 'tool_result':
      return event.output.length + 1;
    default:
      return 1;
  }
}

export function reduce(state: ViewState, action: Action): ViewState {
  switch (action.type) {
    case 'link':
      return { ...state, link: action.status };
    case 'student':
      return {
        ...state,
        sent: state.sent + 1,
        entries: [
          ...state.entries,
          { kind: 'student', key: `student:${String(state.sent)}`, text: action.text },
        ],
        revision: state.revision + action.text.length + 1,
      };
    case 'clear':
      return { ...state, entries: [], revision: 0 };
    case 'host': {
      const message = action.message;
      switch (message.type) {
        case 'hello':
        case 'state':
          return { ...state, host: message.state };
        case 'agent':
          return {
            ...state,
            entries: applyAgentEvent(state.entries, message.event),
            revision: state.revision + textSize(message.event),
          };
        default:
          return state;
      }
    }
  }
}

/** The bash tool's arguments, read leniently: they may be half-streamed JSON. */
export function readToolInput(input: string): { summary?: string; command: string } {
  try {
    const value: unknown = JSON.parse(input);
    if (typeof value === 'object' && value !== null) {
      const record = value as Record<string, unknown>;
      const command = typeof record.command === 'string' ? record.command : input;
      return typeof record.description === 'string'
        ? { summary: record.description, command }
        : { command };
    }
  } catch {
    // Still streaming: show what has arrived.
  }
  return { command: input };
}
