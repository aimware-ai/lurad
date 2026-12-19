/**
 * Translate what dsh reports into Lurad's typed agent events (`AgentEvent`, the blueprint's
 * turn_start, assistant, reasoning, tool_call, tool_result and result).
 *
 * Two sources feed it: dsh's persisted session events (complete blocks, tool results, turn ends)
 * and `lurad-bridge`'s live stream frames (fragments while the model writes). Live fragments are
 * `final: false`; the persisted block for the same turn, step and index is `final: true` and
 * replaces them. Everything else dsh logs (headers, titles, inbox bookkeeping) is not shown.
 */
import type { BridgeOutMessage } from '@lurad/plugins/bridge';
import type { AgentEvent } from '@lurad/protocol';

import type { DshSessionEvent } from './dsh.js';

/** Tool output shown in the window is capped; the model still gets dsh's own (capped) output. */
export const MAX_TOOL_OUTPUT = 200_000;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function num(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isInteger(value) ? value : undefined;
}

function cap(text: string): string {
  return text.length <= MAX_TOOL_OUTPUT
    ? text
    : `${text.slice(0, MAX_TOOL_OUTPUT)}\n[output shortened for display]`;
}

function toolOutput(content: unknown): string {
  if (!Array.isArray(content)) return '';
  const parts: string[] = [];
  for (const block of content) {
    if (!isRecord(block)) continue;
    if (block.type === 'text' && typeof block.text === 'string') parts.push(block.text);
    else if (block.type === 'image') parts.push('[image]');
  }
  return parts.join('\n');
}

function endOutcome(reason: unknown): {
  outcome: 'completed' | 'stopped' | 'failed';
  message?: string;
} {
  const kind = isRecord(reason) ? reason.kind : undefined;
  switch (kind) {
    case 'completed':
      return { outcome: 'completed' };
    case 'aborted':
    case 'interrupted':
      return { outcome: 'stopped' };
    case 'error': {
      const error = isRecord(reason) && isRecord(reason.error) ? reason.error : undefined;
      const message =
        typeof error?.message === 'string' ? error.message : 'the model request failed';
      return { outcome: 'failed', message };
    }
    case 'max-tokens':
      return { outcome: 'failed', message: 'the answer reached the output token limit' };
    case 'blocked':
      return { outcome: 'failed', message: 'the turn was blocked' };
    default:
      return {
        outcome: 'failed',
        message: `the turn ended (${typeof kind === 'string' ? kind : 'unknown reason'})`,
      };
  }
}

/**
 * The full, uncapped output and call id of a `tool/result` event, for the spill store (decision
 * 0012); `undefined` for any other event. Unlike {@link fromSessionEvent}, this does not cap, so the
 * Host can recover the complete output later with `read_spill`.
 */
export function toolResultForSpill(
  event: DshSessionEvent,
): { callId: string; output: string } | undefined {
  if (event.type !== 'tool/result') return undefined;
  const data = isRecord(event.data) ? event.data : {};
  const message = isRecord(data.message) ? data.message : undefined;
  if (typeof message?.toolCallId !== 'string') return undefined;
  let output = toolOutput(message.content);
  const error = isRecord(data.error) ? data.error : undefined;
  if (typeof error?.reason === 'string' && error.reason !== '' && !output.includes(error.reason)) {
    output = output === '' ? error.reason : `${output}\n${error.reason}`;
  }
  return { callId: message.toolCallId, output };
}

/** The agent events for one persisted dsh session event (often none). */
export function fromSessionEvent(event: DshSessionEvent): AgentEvent[] {
  const data = isRecord(event.data) ? event.data : {};
  const turn = num(data.turn);
  switch (event.type) {
    case 'turn/start':
      return turn === undefined ? [] : [{ type: 'turn_start', turn }];
    case 'turn/end':
      return turn === undefined ? [] : [{ type: 'result', turn, ...endOutcome(data.reason) }];
    case 'assistant/message': {
      const step = num(data.step);
      const message = isRecord(data.message) ? data.message : undefined;
      if (turn === undefined || step === undefined || !Array.isArray(message?.content)) return [];
      const events: AgentEvent[] = [];
      message.content.forEach((block: unknown, index) => {
        if (!isRecord(block)) return;
        if (
          (block.type === 'text' || block.type === 'reasoning') &&
          typeof block.text === 'string'
        ) {
          events.push({
            type: block.type === 'text' ? 'assistant' : 'reasoning',
            turn,
            step,
            index,
            text: block.text,
            final: true,
          });
        } else if (
          block.type === 'tool-call' &&
          typeof block.id === 'string' &&
          typeof block.name === 'string'
        ) {
          events.push({
            type: 'tool_call',
            turn,
            step,
            index,
            callId: block.id,
            name: block.name,
            arguments:
              typeof block.arguments === 'string'
                ? block.arguments
                : JSON.stringify(block.arguments ?? {}),
            final: true,
          });
        }
      });
      return events;
    }
    case 'tool/result': {
      const step = num(data.step);
      const message = isRecord(data.message) ? data.message : undefined;
      if (turn === undefined || step === undefined || typeof message?.toolCallId !== 'string')
        return [];
      let output = toolOutput(message.content);
      const error = isRecord(data.error) ? data.error : undefined;
      if (
        typeof error?.reason === 'string' &&
        error.reason !== '' &&
        !output.includes(error.reason)
      ) {
        output = output === '' ? error.reason : `${output}\n${error.reason}`;
      }
      return [
        {
          type: 'tool_result',
          turn,
          step,
          callId: message.toolCallId,
          output: cap(output),
          isError: message.isError === true,
        },
      ];
    }
    default:
      return [];
  }
}

/**
 * Turns bridge stream frames into live `final: false` events, tracking each attempt's place.
 *
 * Fragments travel on the bridge pipe and final blocks on dsh's stdout, so a fragment can arrive
 * after its block's final event. Such late fragments are dropped ({@link observe} records what
 * is final), so a client never appends stale text after the logged version.
 */
export class StreamTranslator {
  readonly #attempts = new Map<string, { turn: number; step: number }>();
  readonly #finalBlocks = new Set<string>();
  /** The highest turn that has ended; fragments of it and earlier turns are late. */
  #endedTurn = 0;

  /** Record what a session event made final. Call for every event before it is sent. */
  observe(event: AgentEvent): void {
    if (event.type === 'result') {
      this.#endedTurn = Math.max(this.#endedTurn, event.turn);
      this.#finalBlocks.clear();
    } else if (
      (event.type === 'assistant' || event.type === 'reasoning' || event.type === 'tool_call') &&
      event.final
    ) {
      this.#finalBlocks.add(`${String(event.turn)}/${String(event.step)}/${String(event.index)}`);
    }
  }

  translate(message: Extract<BridgeOutMessage, { type: 'stream' }>): AgentEvent | undefined {
    const { attemptId, frame } = message;
    if (frame.type === 'start') {
      this.#attempts.set(attemptId, { turn: frame.turn, step: frame.step });
      return undefined;
    }
    if (frame.type === 'end') {
      this.#attempts.delete(attemptId);
      return undefined;
    }
    const place = this.#attempts.get(attemptId);
    if (place === undefined || place.turn <= this.#endedTurn) return undefined;
    const { chunk } = frame;
    if (chunk.type === 'block-start') return undefined;
    const key = `${String(place.turn)}/${String(place.step)}/${String(chunk.index)}`;
    if (this.#finalBlocks.has(key)) return undefined;
    switch (chunk.type) {
      case 'text-delta':
      case 'reasoning-delta':
        return {
          type: chunk.type === 'text-delta' ? 'assistant' : 'reasoning',
          ...place,
          index: chunk.index,
          text: chunk.text,
          final: false,
        };
      case 'tool-call-delta':
        return {
          type: 'tool_call',
          ...place,
          index: chunk.index,
          callId: chunk.id,
          ...(chunk.name !== undefined ? { name: chunk.name } : {}),
          arguments: chunk.argumentsDelta,
          final: false,
        };
    }
  }

  /** Forget everything (a new dsh process and conversation). */
  clear(): void {
    this.#attempts.clear();
    this.#finalBlocks.clear();
    this.#endedTurn = 0;
  }
}
