/**
 * Requests to the Host from the window, through the preload bridge: each request gets a fresh
 * `requestId` and resolves with the Host's reply (or rejects with its error).
 */
import type { ClientNotice, ClientRequest, HostError, HostMessage } from '@lurad/protocol';

import type { LuradBridge } from '../shared/bridge.js';

/** A request as the caller writes it, without its id. */
export type RequestBody = ClientRequest extends infer R
  ? R extends { requestId: string }
    ? Omit<R, 'requestId'>
    : never
  : never;

export class HostRequestError extends Error {
  override readonly name = 'HostRequestError';
  constructor(
    readonly code: HostError['code'] | 'timeout' | 'disconnected',
    message: string,
  ) {
    super(message);
  }
}

interface Pending {
  resolve(result: unknown): void;
  reject(error: Error): void;
  timer: ReturnType<typeof setTimeout>;
}

export class HostClient {
  readonly #bridge: LuradBridge;
  readonly #pending = new Map<string, Pending>();
  #next = 1;

  constructor(bridge: LuradBridge) {
    this.#bridge = bridge;
  }

  /** Feed every message from the Host through here; replies settle their requests. */
  receive(message: HostMessage): void {
    if (message.type !== 'reply') return;
    const pending = this.#pending.get(message.requestId);
    if (pending === undefined) return;
    this.#pending.delete(message.requestId);
    clearTimeout(pending.timer);
    if (message.ok) pending.resolve(message.result);
    else pending.reject(new HostRequestError(message.error.code, message.error.message));
  }

  /** The link to the Host is gone: every open request fails. */
  disconnect(): void {
    for (const [id, pending] of this.#pending) {
      clearTimeout(pending.timer);
      pending.reject(new HostRequestError('disconnected', 'The window lost its link to the Host.'));
      this.#pending.delete(id);
    }
  }

  request(body: RequestBody, timeoutMs = 120_000): Promise<unknown> {
    const requestId = `w${String(this.#next++)}`;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.#pending.delete(requestId);
        reject(new HostRequestError('timeout', 'The Host did not answer in time.'));
      }, timeoutMs);
      this.#pending.set(requestId, { resolve, reject, timer });
      this.#bridge.send({ ...body, requestId });
    });
  }

  notify(notice: ClientNotice): void {
    this.#bridge.send(notice);
  }
}
