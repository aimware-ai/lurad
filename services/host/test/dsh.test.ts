import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { createLogger } from '@lurad/log';
import { afterAll, describe, expect, it } from 'vitest';

import { checkDshInstall, DshError, DshProcess } from '../src/dsh.js';
import type { DshEvents, DshStartOptions } from '../src/dsh.js';

import { createFakeDsh, fakeOverlay } from './fake-dsh.js';

const dshDir = createFakeDsh();
const work = mkdtempSync(join(tmpdir(), 'lurad-dsh-test-'));
const log = createLogger('test', { level: 'error', write: () => undefined });

afterAll(() => {
  rmSync(dshDir, { recursive: true, force: true });
  rmSync(work, { recursive: true, force: true });
});

function options(
  mode: string,
  events: Partial<DshEvents> = {},
  extra: Partial<DshStartOptions> = {},
): DshStartOptions {
  return {
    dshDir,
    overlayFile: fakeOverlay(work, mode),
    localCwd: work,
    dshHome: work,
    gatewayBaseUrl: 'http://127.0.0.1:1/anthropic',
    gatewayToken: 't'.repeat(40),
    model: 'deepseek-flash',
    effort: 'high',
    expectGuard: { host: 'lab', cwd: '/w' },
    log,
    events,
    startTimeoutMs: 15_000,
    ...extra,
  };
}

describe('checkDshInstall', () => {
  it('says what to run when dsh is not prepared', () => {
    expect(() => {
      checkDshInstall(work);
    }).toThrow(/pnpm dsh:prepare/);
    expect(() => {
      checkDshInstall(dshDir);
    }).not.toThrow();
  });
});

describe('DshProcess', () => {
  it('starts, runs a turn with live fragments, and stops', async () => {
    const seen: string[] = [];
    const statuses: string[] = [];
    let streamed = '';
    const dsh = await DshProcess.start(
      options('ok', {
        sessionEvent: (_id, event) => seen.push(event.type),
        status: (_id, status) => statuses.push(status),
        stream: (message) => {
          if (message.frame.type === 'chunk' && message.frame.chunk.type === 'text-delta')
            streamed += message.frame.chunk.text;
        },
      }),
    );
    expect(dsh.running).toBe(true);
    await dsh.prompt('session-a', 'hello');
    await expect.poll(() => seen).toContain('turn/end');
    expect(seen).toEqual(['turn/start', 'assistant/message', 'turn/end']);
    expect(statuses).toEqual(['running', 'idle']);
    expect(streamed).toBe('Hello');
    await dsh.stop();
    expect(dsh.running).toBe(false);
    await expect(dsh.prompt('session-a', 'again')).rejects.toThrow(DshError);
  });

  it('stops a running turn through the bridge', async () => {
    const ends: unknown[] = [];
    const dsh = await DshProcess.start(
      options('ok', {
        sessionEvent: (_id, event) => {
          if (event.type === 'turn/end') ends.push(event.data);
        },
      }),
    );
    await dsh.prompt('session-b', 'slow please');
    await new Promise((resolve) => setTimeout(resolve, 100));
    expect(await dsh.cancel('session-b')).toBe(true);
    await expect.poll(() => ends).toHaveLength(1);
    expect(ends[0]).toMatchObject({ reason: { kind: 'aborted' } });
    expect(await dsh.cancel('session-b')).toBe(false);
    await dsh.stop();
  });

  it('refuses dsh-initiated approval requests', async () => {
    const replies: unknown[] = [];
    const dsh = await DshProcess.start(
      options('ok', {
        sessionEvent: (_id, event) => {
          if (event.type === 'test/approval-reply') replies.push(event.data);
        },
      }),
    );
    await dsh.prompt('session-c', 'ask-approval');
    await expect.poll(() => replies).toEqual([{ outcome: 'rejected' }]);
    await dsh.stop();
  });

  it.each([
    ['bad-guard', /different host/],
    ['no-activate', /could not load every plugin/],
    ['crash', /exited during start-up/],
  ])('fails start-up in mode %s', async (mode, message) => {
    await expect(DshProcess.start(options(mode))).rejects.toThrow(message);
  });

  it('gives up when dsh never reports in', async () => {
    await expect(DshProcess.start(options('hang', {}, { startTimeoutMs: 500 }))).rejects.toThrow(
      /did not start in time/,
    );
  });

  it('reports an unexpected exit', async () => {
    let exitCode: number | null | undefined;
    const dsh = await DshProcess.start(
      options('ok', {
        exit: (code) => {
          exitCode = code;
        },
      }),
    );
    await dsh.stop();
    expect(exitCode).toBe(0);
  });
});
