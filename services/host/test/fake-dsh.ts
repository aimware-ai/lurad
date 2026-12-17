/**
 * A stand-in for the vendored dsh checkout: the same file layout `DshProcess` checks, and a
 * `bin.ts` that speaks dsh's SDK JSON-RPC on stdio and `lurad-bridge` on fds 3 and 4.
 *
 * The overlay file passed with `--patch` picks the behaviour: `{"mode": "..."}` with `ok`,
 * `bad-guard` (reports a guard for another host), `no-activate` (a plugin failed to load),
 * `crash` (exits at once) or `hang` (never reports in). In `ok` mode a prompt runs one turn:
 * live fragments, then the final block, then the turn end; a prompt containing "slow" waits
 * until it is cancelled.
 */
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';

const BIN = String.raw`
import { readFileSync } from 'node:fs';
import { Socket } from 'node:net';
import { createInterface } from 'node:readline';

const args = process.argv.slice(2);
const overlay = JSON.parse(readFileSync(args[args.indexOf('--patch') + 1], 'utf8'));
const mode = overlay.mode ?? 'ok';
if (mode === 'crash') process.exit(3);
const out = new Socket({ fd: 3, readable: false, writable: true });
const input = new Socket({ fd: 4, readable: true, writable: false });
const bridge = (message) => out.write(JSON.stringify(message) + '\n');
const rpc = (message) => process.stdout.write(JSON.stringify({ jsonrpc: '2.0', ...message }) + '\n');
const notify = (method, params) => rpc({ method, params });
const event = (sessionId, type, data) => notify('session.event', { sessionId, event: { type, seq: 0, data } });

if (mode === 'no-activate') process.stderr.write('dsh: warning: 1 entry did not activate\n');
if (mode !== 'hang') {
  bridge({ type: 'bridge.ready', version: 1, guard: mode === 'bad-guard' ? { host: 'elsewhere', cwd: '/w' } : { host: 'lab', cwd: overlay.cwd ?? '/w' } });
}

let turn = 0;
let running;
let lastSession;
const endTurn = (sessionId, reason) => {
  event(sessionId, 'turn/end', { turn, reason });
  notify('session.status', { sessionId, status: 'idle' });
  running = undefined;
};

createInterface({ input }).on('line', (line) => {
  const { sessionId } = JSON.parse(line);
  if (running?.sessionId === sessionId) {
    clearTimeout(running.timer);
    endTurn(sessionId, { kind: 'aborted', reason: { kind: 'user' } });
    bridge({ type: 'cancel.result', sessionId, cancelled: true });
  } else {
    bridge({ type: 'cancel.result', sessionId, cancelled: false });
  }
});

createInterface({ input: process.stdin }).on('line', (line) => {
  const message = JSON.parse(line);
  if (message.method === undefined) {
    // The Host's answer to a request this fake sent; report it back as an event.
    if (message.id === 'approval-1') event(lastSession, 'test/approval-reply', message.result ?? message.error);
    return;
  }
  switch (message.method) {
    case 'initialize':
      rpc({ id: message.id, result: { serverInfo: { name: 'fake-dsh', version: '0' } } });
      return;
    case 'shutdown':
      rpc({ id: message.id, result: {} });
      setTimeout(() => process.exit(0), 10);
      return;
    case 'session/prompt': {
      const { sessionId, contentBlocks } = message.params;
      lastSession = sessionId;
      const text = contentBlocks[0].text;
      rpc({ id: message.id, result: { messageId: 'm' + String(turn + 1) } });
      turn += 1;
      notify('session.status', { sessionId, status: 'running' });
      event(sessionId, 'turn/start', { turn });
      const attemptId = sessionId + ':' + String(turn);
      bridge({ type: 'stream', sessionId, attemptId, frame: { type: 'start', turn, step: 1 } });
      for (const piece of ['Hel', 'lo']) {
        bridge({ type: 'stream', sessionId, attemptId, frame: { type: 'chunk', chunk: { type: 'text-delta', index: 0, text: piece } } });
      }
      bridge({ type: 'stream', sessionId, attemptId, frame: { type: 'end' } });
      if (text.includes('ask-approval')) {
        rpc({ id: 'approval-1', method: 'approval/request', params: { sessionId, toolName: 'bash' } });
      }
      // Give the bridge lines a head start so the order is the usual one.
      setTimeout(() => {
        event(sessionId, 'assistant/message', { turn, step: 1, message: { content: [{ type: 'text', text: 'Hello' }] } });
        if (text.includes('slow')) {
          running = { sessionId, timer: setTimeout(() => endTurn(sessionId, { kind: 'completed' }), 30000) };
        } else {
          endTurn(sessionId, { kind: 'completed' });
        }
      }, 20);
      return;
    }
    default:
      rpc({ id: message.id, error: { code: -32601, message: 'unknown method' } });
  }
});
`;

/** Create a fake dsh checkout; returns its directory. */
export function createFakeDsh(): string {
  const dir = mkdtempSync(join(tmpdir(), 'lurad-fake-dsh-'));
  const files: Record<string, string> = {
    'apps/cli/src/bin.ts': BIN,
    'node_modules/tsx/dist/esm/index.mjs': 'export {};\n',
    'tsconfig.base.json': '{}\n',
    'packages/experimental/exec-host/lib/daemon.js': '// fake\n',
  };
  for (const [path, text] of Object.entries(files)) {
    const file = join(dir, path);
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, text);
  }
  return dir;
}

/** Write an overlay file selecting the fake's behaviour. */
export function fakeOverlay(dir: string, mode: string, cwd = '/w'): string {
  const file = join(mkdtempSync(join(dir, 'overlay-')), 'overlay.json');
  writeFileSync(file, JSON.stringify({ mode, cwd }));
  return file;
}
