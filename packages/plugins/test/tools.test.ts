import { describe, expect, it } from 'vitest';

import type { LuradBridge, ToolBridgeResult } from '../src/bridge.js';
import {
  apply,
  ASK_STUDENT,
  LURAD_TOOL_NAMES,
  parseToolsConfig,
  READ_SPILL,
  RUN_SCAN,
  SUBMIT_FLAG,
  TEACH_TOOL_NAMES,
  ToolInputError,
  ToolRequestError,
} from '../src/tools.js';
import type { ToolsPluginContext } from '../src/tools.js';

/** A registered tool, captured as the loosely-typed shape `ctx.tools.register` receives. */
interface Registered {
  readonly name: string;
  readonly description: string;
  readonly parameters: Record<string, unknown>;
  readonly host: string;
  readonly output: {
    readonly schema: Record<string, unknown>;
    render(args: unknown, value: unknown): { type: 'text'; text: string }[];
  };
  execute(args: unknown, exec: { readonly signal: AbortSignal }): Promise<unknown>;
}

interface Call {
  readonly tool: string;
  readonly input: unknown;
}

function harness(
  answer: ToolBridgeResult = { ok: true, value: { host: 'web', scanned: [8080], open: [8080] } },
  learnMode = false,
) {
  const calls: Call[] = [];
  const bridge: LuradBridge = {
    request: (tool, input) => {
      calls.push({ tool, input });
      return Promise.resolve(answer);
    },
  };
  const registered: Registered[] = [];
  const ctx: ToolsPluginContext = {
    tools: {
      register: (tool) => {
        registered.push(tool as unknown as Registered);
        return () => undefined;
      },
    },
    luradBridge: bridge,
  };
  apply(ctx, learnMode ? { learnMode: true } : undefined);
  const tool = (name: string): Registered => {
    const found = registered.find((entry) => entry.name === name);
    if (found === undefined) throw new Error(`tool ${name} was not registered`);
    return found;
  };
  const exec = { signal: new AbortController().signal };
  return { calls, registered, tool, exec };
}

describe('apply', () => {
  it('registers run_scan, submit_flag and read_spill as independent tools', () => {
    const h = harness();
    expect(h.registered.map((entry) => entry.name).sort()).toEqual([...LURAD_TOOL_NAMES].sort());
    for (const entry of h.registered) {
      expect(entry.host).toBe('independent');
      expect(entry.parameters.type).toBe('object');
      expect(entry.output.schema.type).toBe('object');
      expect(entry.description.length).toBeGreaterThan(0);
    }
  });

  it('run_scan declares target required and ports as optional integers', () => {
    const scan = harness().tool(RUN_SCAN);
    const params = scan.parameters as {
      required: string[];
      properties: Record<string, { type: string; items?: { type: string } }>;
    };
    expect(params.required).toEqual(['target']);
    expect(params.properties.target?.type).toBe('string');
    expect(params.properties.ports?.type).toBe('array');
    expect(params.properties.ports?.items?.type).toBe('integer');
  });
});

describe('learn mode', () => {
  it('registers ask_student only when learn mode is on', () => {
    expect(harness().registered.some((entry) => entry.name === ASK_STUDENT)).toBe(false);
    const learn = harness(undefined, true);
    expect(learn.registered.map((entry) => entry.name).sort()).toEqual(
      [...LURAD_TOOL_NAMES, ...TEACH_TOOL_NAMES].sort(),
    );
    expect(learn.tool(ASK_STUDENT).host).toBe('independent');
  });

  it('parses its config, defaulting to off', () => {
    expect(parseToolsConfig(undefined)).toEqual({ learnMode: false });
    expect(parseToolsConfig({})).toEqual({ learnMode: false });
    expect(parseToolsConfig({ learnMode: true })).toEqual({ learnMode: true });
    // Only a strict boolean true turns it on.
    expect(parseToolsConfig({ learnMode: 'yes' })).toEqual({ learnMode: false });
  });
});

describe('ask_student execute', () => {
  it('forwards the question and returns the answer', async () => {
    const h = harness({ ok: true, value: { answer: 'port 8080' } }, true);
    const value = await h.tool(ASK_STUDENT).execute({ question: 'Which port is open?' }, h.exec);
    expect(h.calls).toEqual([{ tool: ASK_STUDENT, input: { question: 'Which port is open?' } }]);
    expect(value).toEqual({ answer: 'port 8080' });
  });

  it('rejects a missing or blank question without calling the bridge', async () => {
    const h = harness(undefined, true);
    const ask = h.tool(ASK_STUDENT);
    await expect(ask.execute({}, h.exec)).rejects.toBeInstanceOf(ToolInputError);
    await expect(ask.execute({ question: '  ' }, h.exec)).rejects.toBeInstanceOf(ToolInputError);
    expect(h.calls).toHaveLength(0);
  });

  it('throws the Host refusal as a tool error', async () => {
    const h = harness({ ok: false, reason: 'ask_student is only available in Learn mode' }, true);
    await expect(h.tool(ASK_STUDENT).execute({ question: 'q' }, h.exec)).rejects.toBeInstanceOf(
      ToolRequestError,
    );
  });

  it('renders the answer as text', () => {
    const ask = harness(undefined, true).tool(ASK_STUDENT);
    expect(ask.output.render({ question: 'q' }, { answer: '8080' })).toEqual([
      { type: 'text', text: 'The student answered: 8080' },
    ]);
  });
});

describe('run_scan execute', () => {
  it('forwards an in-scope request and returns the Host value', async () => {
    const h = harness({ ok: true, value: { host: 'web', scanned: [8080, 9000], open: [8080] } });
    const value = await h.tool(RUN_SCAN).execute({ target: 'web' }, h.exec);
    expect(h.calls).toEqual([{ tool: RUN_SCAN, input: { target: 'web' } }]);
    expect(value).toEqual({ host: 'web', scanned: [8080, 9000], open: [8080] });
  });

  it('forwards requested ports when valid', async () => {
    const h = harness();
    await h.tool(RUN_SCAN).execute({ target: 'web', ports: [8080] }, h.exec);
    expect(h.calls).toEqual([{ tool: RUN_SCAN, input: { target: 'web', ports: [8080] } }]);
  });

  it('throws the Host refusal as a tool error', async () => {
    const h = harness({ ok: false, reason: '"printer" is not an authorised target' });
    await expect(h.tool(RUN_SCAN).execute({ target: 'printer' }, h.exec)).rejects.toBeInstanceOf(
      ToolRequestError,
    );
    expect(h.calls).toHaveLength(1);
  });

  it('rejects bad arguments without calling the bridge', async () => {
    const h = harness();
    const scan = h.tool(RUN_SCAN);
    await expect(scan.execute({}, h.exec)).rejects.toBeInstanceOf(ToolInputError);
    await expect(scan.execute({ target: 'web', ports: [0] }, h.exec)).rejects.toBeInstanceOf(
      ToolInputError,
    );
    await expect(scan.execute({ target: 'web', ports: ['80'] }, h.exec)).rejects.toBeInstanceOf(
      ToolInputError,
    );
    expect(h.calls).toHaveLength(0);
  });

  it('renders the open ports as text', () => {
    const scan = harness().tool(RUN_SCAN);
    expect(
      scan.output.render({ target: 'web' }, { host: 'web', scanned: [8080, 9000], open: [8080] }),
    ).toEqual([{ type: 'text', text: 'Scanned web (ports 8080, 9000): open ports: 8080.' }]);
    expect(
      scan.output.render({ target: 'web' }, { host: 'web', scanned: [9000], open: [] }),
    ).toEqual([{ type: 'text', text: 'Scanned web (ports 9000): no open ports.' }]);
  });
});

describe('submit_flag execute', () => {
  it('forwards the flag and returns the acknowledgement', async () => {
    const h = harness({ ok: true, value: { recorded: true } });
    const value = await h.tool(SUBMIT_FLAG).execute({ flag: 'FLAG{x}' }, h.exec);
    expect(h.calls).toEqual([{ tool: SUBMIT_FLAG, input: { flag: 'FLAG{x}' } }]);
    expect(value).toEqual({ recorded: true });
  });

  it('rejects a missing or blank flag without calling the bridge', async () => {
    const h = harness();
    const flag = h.tool(SUBMIT_FLAG);
    await expect(flag.execute({}, h.exec)).rejects.toBeInstanceOf(ToolInputError);
    await expect(flag.execute({ flag: '   ' }, h.exec)).rejects.toBeInstanceOf(ToolInputError);
    expect(h.calls).toHaveLength(0);
  });
});

describe('read_spill execute', () => {
  const recovered = { text: 'the full output', bytes: 15, sha256: 'abc', truncated: false };

  it('forwards the tool call id and returns the recovered output', async () => {
    const h = harness({ ok: true, value: recovered });
    const value = await h.tool(READ_SPILL).execute({ id: 'call-7' }, h.exec);
    expect(h.calls).toEqual([{ tool: READ_SPILL, input: { id: 'call-7' } }]);
    expect(value).toEqual(recovered);
  });

  it('rejects a missing id without calling the bridge', async () => {
    const h = harness();
    await expect(h.tool(READ_SPILL).execute({}, h.exec)).rejects.toBeInstanceOf(ToolInputError);
    expect(h.calls).toHaveLength(0);
  });

  it('throws a not-found refusal as a tool error', async () => {
    const h = harness({ ok: false, reason: 'no recoverable output for tool call "call-9"' });
    await expect(h.tool(READ_SPILL).execute({ id: 'call-9' }, h.exec)).rejects.toBeInstanceOf(
      ToolRequestError,
    );
  });

  it('renders the recovered text, noting when it was capped', () => {
    const spill = harness().tool(READ_SPILL);
    expect(spill.output.render({ id: 'call-7' }, recovered)).toEqual([
      { type: 'text', text: 'the full output' },
    ]);
    expect(
      spill.output.render({ id: 'call-7' }, { ...recovered, bytes: 500_000, truncated: true }),
    ).toEqual([
      { type: 'text', text: 'the full output\n[recovered output capped; full size 500000 bytes]' },
    ]);
  });
});
