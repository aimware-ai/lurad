/**
 * `lurad-tools`: Lurad's own lab tools for the DeepSeek Harness. Phase 3 ships two — `run_scan`
 * (scope-checked recon) and `submit_flag` — with more to follow (decision 0011).
 *
 * A path-loaded plugin cannot execute in the lab itself (that needs dsh's exec-host machinery, which
 * is import-only, and `ctx.shell` is the local executor `lurad-lab` forbids). So each tool is
 * `host: 'independent'` and its body forwards one request to the Lurad Host over `lurad-bridge`
 * (the `luradBridge` service): the Host is the authoritative scope gate, runs the operation in the
 * student's lab over the one SSH channel it owns, and answers. A refusal from the Host is thrown as
 * a tool error, so the model sees the reason.
 *
 * Because the plugin is loaded by absolute path from outside dsh's workspace it has no runtime
 * imports: the dsh tool-definition shapes it builds are declared below (raw JSON-Schema for the
 * model-facing parameters and the canonical output, validated by dsh at registration and on every
 * result) and are covered by the Host's integration test against the real harness. `lurad-lab` must
 * list these names in `independentTools`, or its guard denies them.
 */
import type { LuradBridge, ToolBridgeResult } from './bridge.js';

/** A model/Native content block; only the text form is produced here. */
interface TextContentBlock {
  readonly type: 'text';
  readonly text: string;
}

/** A raw JSON-Schema node, narrowed to the subset dsh's tool registry accepts. */
interface JsonSchema {
  readonly type: 'object' | 'array' | 'string' | 'number' | 'integer' | 'boolean' | 'null';
  readonly properties?: Readonly<Record<string, JsonSchema>>;
  readonly required?: readonly string[];
  readonly items?: JsonSchema;
  readonly description?: string;
}

/**
 * The subset of dsh's `ToolDefinition` this plugin builds by hand. `output.render` turns the
 * canonical value into model-facing content; `execute` returns a value matching `output.schema`.
 */
interface ToolDefinition {
  readonly name: string;
  readonly description: string;
  readonly parameters: JsonSchema;
  readonly output: {
    readonly schema: JsonSchema;
    render(args: unknown, value: unknown): TextContentBlock[];
  };
  readonly host: 'independent';
  execute(args: unknown, exec: ToolRunContextLike): Promise<unknown>;
}

/** The part of dsh's tool-run context this plugin reads: the call's cancellation signal. */
interface ToolRunContextLike {
  readonly signal: AbortSignal;
}

/** dsh's `tools` service, narrowed to the one method this plugin calls. */
export interface ToolsLike {
  register(tool: ToolDefinition): () => void;
}

export interface ToolsPluginContext {
  readonly tools: ToolsLike;
  readonly luradBridge: LuradBridge;
}

export const name = 'lurad-tools';
export const inject = ['tools', 'luradBridge'];

/** The scope-checked recon tool. */
export const RUN_SCAN = 'run_scan';
/** The flag-submission tool. */
export const SUBMIT_FLAG = 'submit_flag';
/** Recover a tool output the harness shortened or dropped during compression (decision 0012). */
export const READ_SPILL = 'read_spill';
/** Every tool this plugin registers; `lurad-lab` lists these as `independentTools`. */
export const LURAD_TOOL_NAMES = [RUN_SCAN, SUBMIT_FLAG, READ_SPILL] as const;

/** A tool-argument fault the model can correct; thrown from `execute` before any request. */
export class ToolInputError extends Error {
  override readonly name = 'ToolInputError';
}

/** A fault the Host reported for an otherwise well-formed request (an out-of-scope target, say). */
export class ToolRequestError extends Error {
  override readonly name = 'ToolRequestError';
}

function asRecord(value: unknown): Record<string, unknown> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    throw new ToolInputError('arguments must be an object');
  }
  return value as Record<string, unknown>;
}

/** Narrow the model's `ports` argument to a list of TCP port integers, or `undefined` when absent. */
function readPorts(raw: unknown): number[] | undefined {
  if (raw === undefined) return undefined;
  if (
    !Array.isArray(raw) ||
    !raw.every(
      (port): port is number =>
        typeof port === 'number' && Number.isInteger(port) && port >= 1 && port <= 65535,
    )
  ) {
    throw new ToolInputError('"ports" must be a list of TCP ports from 1 to 65535');
  }
  return [...raw];
}

/** Unwrap the Host's answer: the value on success, or a thrown {@link ToolRequestError} on refusal. */
function unwrap(result: ToolBridgeResult): unknown {
  if (result.ok) return result.value;
  throw new ToolRequestError(result.reason);
}

/** Read a string field (`host`/number arrays) from the Host's `run_scan` value for rendering. */
function scanField(value: unknown, key: 'host'): string;
function scanField(value: unknown, key: 'scanned' | 'open'): number[];
function scanField(value: unknown, key: string): string | number[] {
  const record =
    typeof value === 'object' && value !== null ? (value as Record<string, unknown>) : {};
  const field = record[key];
  if (key === 'host') return typeof field === 'string' ? field : '';
  return Array.isArray(field)
    ? field.filter((port): port is number => typeof port === 'number')
    : [];
}

const PORT_INTEGERS: JsonSchema = { type: 'array', items: { type: 'integer' } };

/** Build `run_scan`, whose body forwards a scope-checked scan to the Host. */
function runScanTool(bridge: LuradBridge): ToolDefinition {
  return {
    name: RUN_SCAN,
    description:
      'Scan an authorised lab target with nmap. The Lurad Host checks the target and ports against ' +
      'the exercise scope and runs the scan in the student lab; a target or port outside the scope ' +
      'is refused and nothing is scanned. Returns the open TCP ports found.',
    parameters: {
      type: 'object',
      properties: {
        target: {
          type: 'string',
          description:
            'Name of the lab host to scan (for example "web"). Must be a host listed in the ' +
            'exercise scope; any other host is refused.',
        },
        ports: {
          ...PORT_INTEGERS,
          description:
            'Optional TCP ports to scan. Each must be an authorised port for the target; omit to ' +
            'scan all authorised ports for that host.',
        },
      },
      required: ['target'],
    },
    output: {
      schema: {
        type: 'object',
        properties: { host: { type: 'string' }, scanned: PORT_INTEGERS, open: PORT_INTEGERS },
        required: ['host', 'scanned', 'open'],
      },
      render(_args, value) {
        const host = scanField(value, 'host');
        const scanned = scanField(value, 'scanned');
        const open = scanField(value, 'open');
        const openText = open.length === 0 ? 'no open ports' : `open ports: ${open.join(', ')}`;
        return [
          {
            type: 'text',
            text: `Scanned ${host} (ports ${scanned.join(', ') || 'none'}): ${openText}.`,
          },
        ];
      },
    },
    host: 'independent',
    async execute(args, exec) {
      const record = asRecord(args);
      const target = record.target;
      if (typeof target !== 'string' || target.length === 0) {
        throw new ToolInputError('"target" must name a lab host');
      }
      const ports = readPorts(record.ports);
      const input = ports === undefined ? { target } : { target, ports };
      return unwrap(await bridge.request(RUN_SCAN, input, exec.signal));
    },
  };
}

/** Build `submit_flag`, whose body forwards the flag to the Host for recording. */
function submitFlagTool(bridge: LuradBridge): ToolDefinition {
  return {
    name: SUBMIT_FLAG,
    description:
      'Submit a flag you captured in the lab. The Lurad Host records the submission for the ' +
      'instructor and acknowledges it.',
    parameters: {
      type: 'object',
      properties: {
        flag: { type: 'string', description: 'The flag you captured, exactly as found.' },
      },
      required: ['flag'],
    },
    output: {
      schema: {
        type: 'object',
        properties: { recorded: { type: 'boolean' } },
        required: ['recorded'],
      },
      render() {
        return [{ type: 'text', text: 'Flag submitted and recorded.' }];
      },
    },
    host: 'independent',
    async execute(args, exec) {
      const record = asRecord(args);
      const flag = record.flag;
      if (typeof flag !== 'string' || flag.trim().length === 0) {
        throw new ToolInputError('"flag" must be a non-empty string');
      }
      return unwrap(await bridge.request(SUBMIT_FLAG, { flag }, exec.signal));
    },
  };
}

/** Read a field from the Host's `read_spill` value for rendering. */
function spillField(value: unknown, key: 'text' | 'sha256'): string;
function spillField(value: unknown, key: 'bytes'): number;
function spillField(value: unknown, key: 'truncated'): boolean;
function spillField(value: unknown, key: string): string | number | boolean {
  const record =
    typeof value === 'object' && value !== null ? (value as Record<string, unknown>) : {};
  const field = record[key];
  if (key === 'bytes') return typeof field === 'number' ? field : 0;
  if (key === 'truncated') return field === true;
  return typeof field === 'string' ? field : '';
}

/** Build `read_spill`, which asks the Host to return a shortened or dropped tool output in full. */
function readSpillTool(bridge: LuradBridge): ToolDefinition {
  return {
    name: READ_SPILL,
    description:
      'Bring back a tool output that the harness shortened or dropped to keep the session within ' +
      'its working window. Pass the id of the tool call whose output you want in full. Returns the ' +
      'recovered text; very large outputs come back capped, and the complete copy stays in the ' +
      'session record.',
    parameters: {
      type: 'object',
      properties: {
        id: {
          type: 'string',
          description: 'The id of the tool call whose output was shortened or dropped.',
        },
      },
      required: ['id'],
    },
    output: {
      schema: {
        type: 'object',
        properties: {
          text: { type: 'string' },
          bytes: { type: 'integer' },
          sha256: { type: 'string' },
          truncated: { type: 'boolean' },
        },
        required: ['text', 'bytes', 'sha256', 'truncated'],
      },
      render(_args, value) {
        const text = spillField(value, 'text');
        const bytes = spillField(value, 'bytes');
        const note = spillField(value, 'truncated')
          ? `\n[recovered output capped; full size ${String(bytes)} bytes]`
          : '';
        return [{ type: 'text', text: `${text}${note}` }];
      },
    },
    host: 'independent',
    async execute(args, exec) {
      const record = asRecord(args);
      const id = record.id;
      if (typeof id !== 'string' || id.length === 0) {
        throw new ToolInputError('"id" must be the id of a tool call');
      }
      return unwrap(await bridge.request(READ_SPILL, { id }, exec.signal));
    },
  };
}

export function apply(ctx: ToolsPluginContext): void {
  ctx.tools.register(runScanTool(ctx.luradBridge));
  ctx.tools.register(submitFlagTool(ctx.luradBridge));
  ctx.tools.register(readSpillTool(ctx.luradBridge));
}
