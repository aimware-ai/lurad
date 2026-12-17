/**
 * The typed events the Lurad Host emits and the window renders.
 *
 * The set of event types is fixed by docs/BLUEPRINT.md ("Agent engine and loop"):
 * turn_start, assistant, reasoning, tool_call, tool_result, approval, compact_boundary, result.
 * Their payloads are `AgentEvent` in `host.ts`. `approval` and `compact_boundary` get payloads
 * when the policy engine (Phase 3) and Lurad's context compression land.
 */
export const LURAD_EVENT_TYPES = [
  'turn_start',
  'assistant',
  'reasoning',
  'tool_call',
  'tool_result',
  'approval',
  'compact_boundary',
  'result',
] as const;

export type LuradEventType = (typeof LURAD_EVENT_TYPES)[number];

const EVENT_TYPE_SET: ReadonlySet<string> = new Set(LURAD_EVENT_TYPES);

/** True when `value` is one of the event type names in {@link LURAD_EVENT_TYPES}. */
export function isLuradEventType(value: unknown): value is LuradEventType {
  return typeof value === 'string' && EVENT_TYPE_SET.has(value);
}
