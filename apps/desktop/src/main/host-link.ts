/**
 * Main's one WebSocket to the Host's window socket, authenticated with the per-launch token.
 *
 * Only main holds the token; the renderer reaches the Host through the IPC bridge. Messages from
 * the Host are checked for shape (a JSON object with a string `type`) before they are passed on.
 */
import WebSocket from 'ws';

import type { HostMessage } from '@lurad/protocol';
import { HOST_LIMITS } from '@lurad/protocol';

/** The Host's messages can carry long tool output; this is the most main accepts in one. */
const MAX_HOST_MESSAGE_BYTES = 16 * 1024 * 1024;

export interface HostLinkEvents {
  onMessage(message: HostMessage): void;
  /** The socket closed or failed; the link is finished. */
  onClose(reason: string): void;
}

export interface HostLink {
  /** Send one already validated client message (its JSON text). */
  send(json: string): void;
  close(): void;
}

function parseHostMessage(data: WebSocket.RawData): HostMessage | undefined {
  try {
    const text = Array.isArray(data)
      ? Buffer.concat(data).toString('utf8')
      : Buffer.from(data as ArrayBuffer).toString('utf8');
    const value: unknown = JSON.parse(text);
    if (typeof value !== 'object' || value === null || Array.isArray(value)) return undefined;
    if (typeof (value as { type?: unknown }).type !== 'string') return undefined;
    return value as HostMessage;
  } catch {
    return undefined;
  }
}

export function connectHost(url: string, token: string, events: HostLinkEvents): Promise<HostLink> {
  return new Promise((resolve, reject) => {
    const socket = new WebSocket(url, {
      headers: { authorization: `Bearer ${token}` },
      maxPayload: MAX_HOST_MESSAGE_BYTES,
      perMessageDeflate: false,
    });
    let open = false;
    let closed = false;
    const finish = (reason: string) => {
      if (closed) return;
      closed = true;
      if (open) events.onClose(reason);
      else reject(new Error(reason));
    };

    socket.on('open', () => {
      open = true;
      resolve({
        send(json) {
          if (socket.readyState !== WebSocket.OPEN) return;
          if (Buffer.byteLength(json) > HOST_LIMITS.clientMessageBytes) return;
          socket.send(json);
        },
        close() {
          socket.close(1000, 'window closing');
        },
      });
    });
    socket.on('message', (data, isBinary) => {
      if (isBinary) return;
      const message = parseHostMessage(data);
      if (message !== undefined) events.onMessage(message);
    });
    socket.on('unexpected-response', (_request, response) => {
      finish(`the Host refused the window (HTTP ${String(response.statusCode)})`);
      socket.terminate();
    });
    socket.on('error', (error) => {
      finish(`the link to the Host failed: ${error.message}`);
    });
    socket.on('close', (code) => {
      finish(`the Host closed the link (code ${String(code)})`);
    });
  });
}
