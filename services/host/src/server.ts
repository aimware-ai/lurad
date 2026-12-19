/**
 * The Host's window socket: one WebSocket endpoint at `ws://127.0.0.1:<port>/v1`.
 *
 * Admission (checked on the HTTP upgrade, before any WebSocket exists):
 * - the Host header must name the loopback listener (no DNS-rebinding through another name);
 * - there must be no `Origin` header: browsers always send one, the Electron main process does
 *   not, so no web page (and not the window's own renderer) can connect;
 * - `Authorization: Bearer <token>` must carry the per-launch token, compared in constant time.
 *
 * Every client message is validated by `parseClientMessage`; requests get exactly one reply.
 * Terminal output is paused while a client falls behind instead of buffering without bound.
 */
import { createHash, timingSafeEqual } from 'node:crypto';
import { createServer } from 'node:http';
import type { IncomingMessage, Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import type { Duplex } from 'node:stream';

import type { Logger } from '@lurad/log';
import {
  ClientMessageError,
  HOST_LIMITS,
  HOST_PROTOCOL_VERSION,
  HOST_SOCKET_PATH,
  parseClientMessage,
} from '@lurad/protocol';
import type { ClientMessage, ClientRequest, HostMessage } from '@lurad/protocol';
import { WebSocketServer } from 'ws';
import type { RawData, WebSocket } from 'ws';

import { HostOperationError } from './runtime.js';
import type { HostRuntime } from './runtime.js';

export const MIN_TOKEN_LENGTH = 32;
const MAX_CLIENTS = 4;
/** Pause a client's terminal output above this many queued bytes; resume below the low mark. */
const HIGH_WATER = 4 * 1024 * 1024;
const LOW_WATER = 1024 * 1024;
const HEARTBEAT_MS = 30_000;

export interface HostServer {
  readonly url: string;
  readonly port: number;
  close(): Promise<void>;
}

export interface HostServerOptions {
  readonly token: string;
  readonly runtime: HostRuntime;
  readonly log: Logger;
  readonly port?: number;
}

const digest = (value: string) => createHash('sha256').update(value, 'utf8').digest();

function reject(socket: Duplex, status: number, reason: string, extra = ''): void {
  socket.end(
    `HTTP/1.1 ${String(status)} ${reason}\r\nConnection: close\r\nContent-Length: 0\r\n${extra}\r\n`,
  );
}

export async function startHostServer(options: HostServerOptions): Promise<HostServer> {
  if (options.token.length < MIN_TOKEN_LENGTH) {
    throw new Error(`the Host token must be at least ${String(MIN_TOKEN_LENGTH)} characters`);
  }
  const expected = digest(options.token);
  const { runtime, log } = options;
  const http: Server = createServer((_request, response) => {
    response
      .writeHead(404, { 'content-type': 'text/plain', 'cache-control': 'no-store' })
      .end('not found\n');
  });
  const wss = new WebSocketServer({
    noServer: true,
    maxPayload: HOST_LIMITS.clientMessageBytes,
    perMessageDeflate: false,
    clientTracking: true,
  });

  let port = 0;
  const allowedHosts = () => new Set([`127.0.0.1:${String(port)}`, `localhost:${String(port)}`]);

  const admit = (
    request: IncomingMessage,
  ): { status: number; reason: string; extra?: string } | undefined => {
    const url = request.url ?? '';
    if (url !== HOST_SOCKET_PATH) return { status: 404, reason: 'Not Found' };
    if (!allowedHosts().has((request.headers.host ?? '').toLowerCase()))
      return { status: 421, reason: 'Misdirected Request' };
    if (request.headers.origin !== undefined) return { status: 403, reason: 'Forbidden' };
    const header = request.headers.authorization ?? '';
    const match = /^Bearer (\S+)$/.exec(header);
    if (match?.[1] === undefined || !timingSafeEqual(digest(match[1]), expected)) {
      return { status: 401, reason: 'Unauthorized', extra: 'WWW-Authenticate: Bearer\r\n' };
    }
    if (wss.clients.size >= MAX_CLIENTS) return { status: 503, reason: 'Service Unavailable' };
    return undefined;
  };

  http.on('upgrade', (request, socket, head) => {
    socket.on('error', () => undefined);
    const refusal = admit(request);
    if (refusal !== undefined) {
      log.warn('window connection refused', { status: refusal.status });
      reject(socket, refusal.status, refusal.reason, refusal.extra);
      return;
    }
    wss.handleUpgrade(request, socket, head, (ws) => {
      serve(ws);
    });
  });

  let nextClient = 1;
  const serve = (ws: WebSocket): void => {
    const owner = `c${String(nextClient++)}`;
    const paused = new Set<string>();
    let alive = true;
    log.info('window connected', { client: owner });

    const send = (message: HostMessage): void => {
      if (ws.readyState === ws.OPEN) ws.send(JSON.stringify(message));
    };
    const reply = (requestId: string, result?: unknown) => {
      send({ type: 'reply', requestId, ok: true, ...(result === undefined ? {} : { result }) });
    };
    const fail = (requestId: string | undefined, error: unknown) => {
      const known = error instanceof HostOperationError;
      if (!known) log.error('request failed', { client: owner, error });
      if (requestId === undefined) return;
      send({
        type: 'reply',
        requestId,
        ok: false,
        error: known
          ? { code: error.code, message: error.message }
          : error instanceof ClientMessageError
            ? { code: 'bad_request', message: error.message }
            : { code: 'internal', message: 'the Host could not complete the request' },
      });
    };

    // Flow control for terminal output: pause the shells while this client is behind.
    const drainTimer = setInterval(() => {
      if (paused.size > 0 && ws.bufferedAmount < LOW_WATER) {
        for (const id of paused) runtime.terminal(owner, id)?.resume();
        paused.clear();
      }
    }, 50);

    const unsubscribe = runtime.subscribe(send);
    send({ type: 'hello', version: HOST_PROTOCOL_VERSION, state: runtime.state });

    const handleRequest = async (message: ClientRequest): Promise<void> => {
      switch (message.type) {
        case 'exercises.list':
          reply(message.requestId, { exercises: await runtime.exercises() });
          return;
        case 'lab.start':
          reply(message.requestId, { lab: await runtime.startLab(message.exercise) });
          return;
        case 'lab.delete':
          await runtime.deleteLab();
          reply(message.requestId);
          return;
        case 'chat.send':
          await runtime.send(message.text);
          reply(message.requestId);
          return;
        case 'chat.stop':
          reply(message.requestId, { stopped: await runtime.stop() });
          return;
        case 'settings.update':
          reply(message.requestId, {
            contextWindow: runtime.updateContextWindow(message.contextWindow),
          });
          return;
        case 'ask.answer':
          reply(message.requestId, {
            accepted: runtime.answerAsk(message.id, message.answer),
          });
          return;
        case 'terminal.open': {
          // Output is held until the window has the reply naming the terminal. A shell can
          // print before `openTerminal` returns its id, so held messages are built afterwards.
          let terminalId = '';
          let announced = false;
          const held: ((id: string) => HostMessage)[] = [];
          const deliver = (build: (id: string) => HostMessage) => {
            if (announced) send(build(terminalId));
            else held.push(build);
          };
          terminalId = await runtime.openTerminal(
            owner,
            { cols: message.cols, rows: message.rows },
            {
              data: (data) => {
                deliver((id) => ({ type: 'terminal.data', terminalId: id, data }));
                if (announced && ws.bufferedAmount > HIGH_WATER && !paused.has(terminalId)) {
                  paused.add(terminalId);
                  runtime.terminal(owner, terminalId)?.pause();
                }
              },
              exit: (code) => {
                paused.delete(terminalId);
                deliver((id) => ({ type: 'terminal.exit', terminalId: id, code }));
              },
            },
          );
          reply(message.requestId, { terminalId });
          announced = true;
          for (const build of held.splice(0)) send(build(terminalId));
          return;
        }
      }
    };

    const handleNotice = (message: Exclude<ClientMessage, ClientRequest>): void => {
      const terminal = runtime.terminal(owner, message.terminalId);
      if (terminal === undefined) return;
      switch (message.type) {
        case 'terminal.input':
          terminal.write(message.data);
          return;
        case 'terminal.resize':
          terminal.resize({ cols: message.cols, rows: message.rows });
          return;
        case 'terminal.close':
          runtime.closeTerminal(message.terminalId);
          return;
      }
    };

    ws.on('message', (data: RawData, isBinary: boolean) => {
      if (isBinary) {
        ws.close(1003, 'text messages only');
        return;
      }
      const raw = Array.isArray(data)
        ? Buffer.concat(data).toString('utf8')
        : Buffer.from(data as ArrayBuffer).toString('utf8');
      let message: ClientMessage;
      try {
        message = parseClientMessage(raw);
      } catch (error) {
        fail(error instanceof ClientMessageError ? error.requestId : undefined, error);
        return;
      }
      if ('requestId' in message) {
        handleRequest(message).catch((error: unknown) => {
          fail(message.requestId, error);
        });
      } else {
        handleNotice(message);
      }
    });

    ws.on('pong', () => {
      alive = true;
    });
    const heartbeat = setInterval(() => {
      if (!alive) {
        ws.terminate();
        return;
      }
      alive = false;
      ws.ping();
    }, HEARTBEAT_MS);

    ws.on('error', (error) => {
      log.warn('window connection error', { client: owner, error: error.message });
    });
    ws.on('close', () => {
      clearInterval(heartbeat);
      clearInterval(drainTimer);
      unsubscribe();
      runtime.closeTerminalsOf(owner);
      log.info('window disconnected', { client: owner });
    });
  };

  await new Promise<void>((resolve, rejectListen) => {
    http.once('error', rejectListen);
    http.listen(options.port ?? 0, '127.0.0.1', () => {
      http.off('error', rejectListen);
      resolve();
    });
  });
  port = (http.address() as AddressInfo).port;
  const url = `ws://127.0.0.1:${String(port)}${HOST_SOCKET_PATH}`;
  log.info('window socket listening', { url });

  return {
    url,
    port,
    close: async () => {
      for (const client of wss.clients) client.close(1001, 'the Host is stopping');
      await new Promise<void>((resolve) => {
        wss.close(() => {
          resolve();
        });
      });
      await new Promise<void>((resolve) => {
        http.close(() => {
          resolve();
        });
        http.closeAllConnections();
      });
    },
  };
}
