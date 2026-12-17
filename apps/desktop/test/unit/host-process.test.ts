import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { createLogger } from '@lurad/log';
import { afterAll, describe, expect, it } from 'vitest';

import { hostEnvironment, startHostProcess } from '../../src/main/host-process.js';

const dir = mkdtempSync(join(tmpdir(), 'lurad-host-process-'));
const log = createLogger('test', { write: () => undefined });

afterAll(() => {
  rmSync(dir, { recursive: true, force: true });
});

/** A stand-in Host: a Node script that reads the token and behaves as told. */
function fakeHost(name: string, body: string): string {
  const path = join(dir, `${name}.mjs`);
  writeFileSync(
    path,
    `import { createInterface } from 'node:readline';
const lines = createInterface({ input: process.stdin });
let token;
lines.on('line', (line) => { if (token === undefined) { token = line; onToken(line); } });
lines.on('close', () => { onClose(); });
${body}
`,
  );
  return path;
}

function start(hostMain: string, readyTimeoutMs = 10_000, stopTimeoutMs = 5_000) {
  return startHostProcess({
    node: process.execPath,
    hostMain,
    env: process.env,
    log,
    readyTimeoutMs,
    stopTimeoutMs,
  });
}

describe('hostEnvironment', () => {
  it("drops Electron's switches and keeps the rest", () => {
    expect(
      hostEnvironment({
        PATH: '/bin',
        ELECTRON_RUN_AS_NODE: '1',
        electron_enable_logging: '1',
        LURAD_HOME: '/h',
      }),
    ).toEqual({ PATH: '/bin', LURAD_HOME: '/h' });
  });
});

describe('startHostProcess', () => {
  it('hands the Host a fresh token, reads its URL and stops it by closing stdin', async () => {
    const main = fakeHost(
      'ready',
      `function onToken(token) {
  process.stdout.write(JSON.stringify({ ready: true, url: 'ws://127.0.0.1:41234/v1', echo: token }) + '\\n');
}
function onClose() { process.exit(0); }`,
    );
    const host = await start(main);
    expect(host.url).toBe('ws://127.0.0.1:41234/v1');
    expect(host.token).toMatch(/^[A-Za-z0-9_-]{43}$/);
    const again = await start(main);
    expect(again.token).not.toBe(host.token);
    await Promise.all([host.stop(), again.stop()]);
    await expect(host.exited).resolves.toBe('exit code 0');
  });

  it('refuses a ready line that is not a loopback /v1 URL', async () => {
    for (const url of ['ws://0.0.0.0:41234/v1', 'ws://127.0.0.1:41234/', 'wss://127.0.0.1:1/v1']) {
      const main = fakeHost(
        `bad-${String(url.length)}-${url.startsWith('wss') ? 's' : 'p'}`,
        `function onToken() { process.stdout.write(JSON.stringify({ ready: true, url: ${JSON.stringify(url)} }) + '\\n'); }
function onClose() { process.exit(0); }`,
      );
      await expect(start(main)).rejects.toThrow('something other than its ready line');
    }
  });

  it('reports a Host that dies before it is ready', async () => {
    const main = fakeHost(
      'dies',
      `function onToken() { process.exit(3); }
function onClose() {}`,
    );
    await expect(start(main)).rejects.toThrow('stopped before it was ready (exit code 3)');
  });

  it('gives up on a silent Host and kills it', async () => {
    const main = fakeHost(
      'silent',
      `function onToken() {}
function onClose() {}
setInterval(() => {}, 1000);`,
    );
    await expect(start(main, 500, 500)).rejects.toThrow('did not report ready in time');
  });

  it('kills a Host that ignores stdin closing', async () => {
    const main = fakeHost(
      'stubborn',
      `function onToken() { process.stdout.write(JSON.stringify({ ready: true, url: 'ws://127.0.0.1:41235/v1' }) + '\\n'); }
function onClose() {}
setInterval(() => {}, 1000);`,
    );
    const host = await start(main, 10_000, 300);
    await host.stop();
    await expect(host.exited).resolves.not.toBe('exit code 0');
  });

  it('reports a Node it cannot start', async () => {
    await expect(
      startHostProcess({
        node: join(dir, 'no-such-node'),
        hostMain: 'x',
        env: process.env,
        log,
        readyTimeoutMs: 5_000,
      }),
    ).rejects.toThrow('could not start');
  });
});
