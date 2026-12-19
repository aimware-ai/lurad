import { createLogger } from '@lurad/log';
import type { ToolBridgeResult } from '@lurad/plugins/bridge';
import { ASK_STUDENT, READ_SPILL, RUN_SCAN, SUBMIT_FLAG } from '@lurad/plugins/tools';
import type { ScopeEntry } from '@lurad/protocol';
import { describe, expect, it } from 'vitest';

import { handleToolRequest, parseNmapOpenPorts, scanPlan } from '../src/lab-tools.js';
import type { LabToolsOptions } from '../src/lab-tools.js';
import { SPILL_THRESHOLD, SpillStore } from '../src/spill.js';

/** The refusal reason of a failed result; throws if the result was a success. */
function refusal(result: ToolBridgeResult): string {
  if (result.ok) throw new Error('expected a refusal, got a success');
  return result.reason;
}

const log = createLogger('test', { level: 'error', write: () => undefined });

const SCOPE: ScopeEntry[] = [{ host: 'web', ports: [8080, 9000] }];

/** Greppable nmap output for `web` with 8080 open and 9000 closed. */
const NMAP_WEB = [
  '# Nmap 7.94 scan initiated',
  'Host: 172.18.0.3 (web)\tStatus: Up',
  'Host: 172.18.0.3 (web)\tPorts: 8080/open/tcp//http-proxy///, 9000/closed/tcp//cslistener///\tIgnored State: none',
  '# Nmap done',
].join('\n');

function options(overrides: Partial<LabToolsOptions> = {}): LabToolsOptions {
  return {
    scope: SCOPE,
    ssh: 'ssh',
    configFile: '/state/labs/lab-1/config',
    log,
    ...overrides,
  };
}

/** A typed `run` seam that records the scripts it is asked to run; `outcome` is its reply. */
function spyRun(outcome: string | Error) {
  const scripts: string[] = [];
  const run = (script: string): Promise<string> => {
    scripts.push(script);
    return outcome instanceof Error ? Promise.reject(outcome) : Promise.resolve(outcome);
  };
  return { run, scripts };
}

describe('scanPlan', () => {
  it('scans the authorised ports when none are requested', () => {
    expect(scanPlan(SCOPE, 'web', undefined)).toEqual({ host: 'web', ports: [8080, 9000] });
  });

  it('scans the requested subset when every port is authorised', () => {
    expect(scanPlan(SCOPE, 'web', [8080])).toEqual({ host: 'web', ports: [8080] });
  });

  it('refuses a target that is not in scope', () => {
    const plan = scanPlan(SCOPE, 'printer', undefined);
    expect(plan).toHaveProperty('reason');
    expect('reason' in plan && plan.reason).toContain('printer');
  });

  it('refuses a requested port that is not authorised for the host', () => {
    const plan = scanPlan(SCOPE, 'web', [8080, 22]);
    expect(plan).toHaveProperty('reason');
    expect('reason' in plan && plan.reason).toContain('22');
  });

  it('refuses everything when the scope is empty', () => {
    expect(scanPlan([], 'web', undefined)).toHaveProperty('reason');
  });
});

describe('parseNmapOpenPorts', () => {
  it('returns only the open ports, sorted and deduplicated', () => {
    expect(parseNmapOpenPorts(NMAP_WEB)).toEqual([8080]);
    expect(parseNmapOpenPorts('Ports: 9000/open/tcp///, 22/open/tcp///, 9000/open/tcp///')).toEqual(
      [22, 9000],
    );
  });

  it('returns nothing when no port is open', () => {
    expect(parseNmapOpenPorts('Ports: 8080/closed/tcp///, 9000/filtered/tcp///')).toEqual([]);
  });
});

describe('handleToolRequest run_scan', () => {
  it('runs nmap on the authorised ports and returns the open ports', async () => {
    const spy = spyRun(NMAP_WEB);
    const result = await handleToolRequest(options({ run: spy.run }), RUN_SCAN, { target: 'web' });
    expect(spy.scripts).toEqual(['nmap -Pn -p 8080,9000 -oG - web']);
    expect(result).toEqual({
      ok: true,
      value: { host: 'web', scanned: [8080, 9000], open: [8080] },
    });
  });

  it('scans only the requested in-scope port', async () => {
    const spy = spyRun('Ports: 8080/open/tcp///');
    await handleToolRequest(options({ run: spy.run }), RUN_SCAN, { target: 'web', ports: [8080] });
    expect(spy.scripts).toEqual(['nmap -Pn -p 8080 -oG - web']);
  });

  it('refuses an out-of-scope target and never runs a scan', async () => {
    const spy = spyRun('');
    const result = await handleToolRequest(options({ run: spy.run }), RUN_SCAN, {
      target: 'printer',
    });
    expect(spy.scripts).toEqual([]);
    expect(refusal(result)).toContain('printer');
  });

  it('refuses an unauthorised port and never runs a scan', async () => {
    const spy = spyRun('');
    const result = await handleToolRequest(options({ run: spy.run }), RUN_SCAN, {
      target: 'web',
      ports: [22],
    });
    expect(spy.scripts).toEqual([]);
    expect(refusal(result)).toContain('22');
  });

  it('refuses malformed arguments and never runs a scan', async () => {
    const spy = spyRun('');
    const opts = options({ run: spy.run });
    expect(await handleToolRequest(opts, RUN_SCAN, {})).toHaveProperty('ok', false);
    expect(
      await handleToolRequest(opts, RUN_SCAN, { target: 'web', ports: ['80'] }),
    ).toHaveProperty('ok', false);
    expect(spy.scripts).toEqual([]);
  });

  it('reports a failure when the scan itself fails', async () => {
    const spy = spyRun(new Error('ssh exited with code 255'));
    const result = await handleToolRequest(options({ run: spy.run }), RUN_SCAN, { target: 'web' });
    expect(refusal(result)).toContain('255');
  });
});

describe('handleToolRequest submit_flag', () => {
  it('records a flag and acknowledges it', async () => {
    const result = await handleToolRequest(options(), SUBMIT_FLAG, { flag: 'FLAG{found}' });
    expect(result).toEqual({ ok: true, value: { recorded: true } });
  });

  it('refuses a missing or blank flag', async () => {
    expect(await handleToolRequest(options(), SUBMIT_FLAG, {})).toHaveProperty('ok', false);
    expect(await handleToolRequest(options(), SUBMIT_FLAG, { flag: '  ' })).toHaveProperty(
      'ok',
      false,
    );
  });
});

describe('handleToolRequest read_spill', () => {
  function withSpill(): LabToolsOptions {
    const spill = new SpillStore();
    spill.record('call-7', 'X'.repeat(SPILL_THRESHOLD));
    return options({ spill });
  }

  it('recovers a spilled output by its tool call id', async () => {
    const result = await handleToolRequest(withSpill(), READ_SPILL, { id: 'call-7' });
    expect(result.ok).toBe(true);
    if (!result.ok) throw new Error('expected a success');
    expect(result.value).toMatchObject({ bytes: SPILL_THRESHOLD, truncated: false });
  });

  it('refuses when nothing was spilled for that id', async () => {
    const result = await handleToolRequest(withSpill(), READ_SPILL, { id: 'call-none' });
    expect(refusal(result)).toContain('call-none');
  });

  it('refuses a missing id', async () => {
    expect(await handleToolRequest(withSpill(), READ_SPILL, {})).toHaveProperty('ok', false);
  });

  it('refuses when no spill store is configured (the baseline)', async () => {
    const result = await handleToolRequest(options(), READ_SPILL, { id: 'call-7' });
    expect(result).toHaveProperty('ok', false);
  });
});

describe('handleToolRequest ask_student', () => {
  it('asks the student and returns their answer', async () => {
    const asked: string[] = [];
    const ask = (question: string): Promise<string> => {
      asked.push(question);
      return Promise.resolve('port 8080');
    };
    const result = await handleToolRequest(options({ ask }), ASK_STUDENT, {
      question: 'Which port is open?',
    });
    expect(asked).toEqual(['Which port is open?']);
    expect(result).toEqual({ ok: true, value: { answer: 'port 8080' } });
  });

  it('refuses a missing or blank question', async () => {
    const ask = () => Promise.resolve('x');
    expect(await handleToolRequest(options({ ask }), ASK_STUDENT, {})).toHaveProperty('ok', false);
    expect(
      await handleToolRequest(options({ ask }), ASK_STUDENT, { question: '  ' }),
    ).toHaveProperty('ok', false);
  });

  it('refuses when Learn mode is off (no ask handler)', async () => {
    const result = await handleToolRequest(options(), ASK_STUDENT, { question: 'q' });
    expect(refusal(result)).toContain('Learn mode');
  });

  it('reports a refusal when the ask is cancelled', async () => {
    const ask = () => Promise.reject(new Error('you stopped the agent'));
    const result = await handleToolRequest(options({ ask }), ASK_STUDENT, { question: 'q' });
    expect(refusal(result)).toContain('you stopped the agent');
  });
});

describe('handleToolRequest', () => {
  it('refuses an unknown tool', async () => {
    const result = await handleToolRequest(options(), 'exfiltrate', {});
    expect(refusal(result)).toContain('exfiltrate');
  });
});
