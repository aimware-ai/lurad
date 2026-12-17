/**
 * The terminal pane: an interactive shell in the student's attack box.
 *
 * It uses the same path as the agent (decision 0005): the lab's transport command carries one
 * SSH connection to the box's sshd, the client key is the lab's own, and the host key must match
 * the pinned fingerprint. The shell gets a pseudo-terminal (`xterm-256color`) that follows the
 * pane's size. Nothing here runs on this computer except the transport command itself.
 */
import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { Duplex } from 'node:stream';
import { StringDecoder } from 'node:string_decoder';

import type { Logger } from '@lurad/log';
import type { LabAccess } from '@lurad/protocol';
import { Client } from 'ssh2';
import type { ClientChannel } from 'ssh2';

import { childEnv } from './env.js';

export interface TerminalSize {
  readonly cols: number;
  readonly rows: number;
}

export interface TerminalCallbacks {
  /** Output, decoded as UTF-8 without splitting characters across calls. */
  data(text: string): void;
  /** The shell ended (exit code, or null when the connection dropped). Called once. */
  exit(code: number | null): void;
}

/** `SHA256:<base64 without padding>` of an SSH public-key blob, as OpenSSH prints it. */
export function sshFingerprint(keyBlob: Buffer): string {
  return `SHA256:${createHash('sha256').update(keyBlob).digest('base64').replace(/=+$/, '')}`;
}

export class LabTerminal {
  readonly #client: Client;
  readonly #channel: ClientChannel;
  readonly #stopTransport: () => void;
  #closed = false;

  private constructor(client: Client, channel: ClientChannel, stopTransport: () => void) {
    this.#client = client;
    this.#channel = channel;
    this.#stopTransport = stopTransport;
  }

  static open(
    access: LabAccess,
    size: TerminalSize,
    callbacks: TerminalCallbacks,
    log: Logger,
    timeoutMs = 30_000,
  ): Promise<LabTerminal> {
    const [command, ...args] = access.transport;
    if (command === undefined) return Promise.reject(new Error('the lab has no transport command'));
    const transport = spawn(command, args, {
      stdio: ['pipe', 'pipe', 'pipe'],
      windowsHide: true,
      env: childEnv(),
    });
    const stopTransport = () => {
      if (transport.exitCode === null && transport.signalCode === null) transport.kill();
    };
    let transportError = '';
    transport.stderr.on('data', (chunk: Buffer) => {
      if (transportError.length < 2000) transportError += chunk.toString('utf8');
    });
    transport.stdin.on('error', () => undefined);
    const sock = Duplex.from({ readable: transport.stdout, writable: transport.stdin });
    sock.on('error', () => undefined);

    const client = new Client();
    let exited = false;
    const finish = (code: number | null) => {
      if (exited) return;
      exited = true;
      callbacks.exit(code);
    };

    return new Promise<LabTerminal>((resolve, reject) => {
      let settled = false;
      const fail = (error: Error) => {
        if (settled) return;
        settled = true;
        client.end();
        stopTransport();
        const detail = transportError.trim();
        reject(
          new Error(detail === '' ? error.message : `${error.message} (${detail.slice(0, 500)})`),
        );
      };
      transport.once('error', fail);
      transport.once('exit', () => {
        if (!settled) fail(new Error('the lab transport ended before the shell opened'));
        else finish(null);
      });
      client.on('error', (error) => {
        if (!settled) fail(error);
        else {
          log.warn('terminal connection failed', { error: error.message });
          finish(null);
        }
      });
      client.once('ready', () => {
        client.shell(
          { term: 'xterm-256color', cols: size.cols, rows: size.rows },
          (error, channel) => {
            if (error !== undefined) {
              fail(error);
              return;
            }
            settled = true;
            const decoder = new StringDecoder('utf8');
            const forward = (chunk: Buffer) => {
              const text = decoder.write(chunk);
              if (text !== '') callbacks.data(text);
            };
            channel.on('data', forward);
            channel.stderr.on('data', forward);
            let code: number | null = null;
            channel.once('exit', (exitCode: unknown) => {
              code = typeof exitCode === 'number' ? exitCode : null;
            });
            channel.once('close', () => {
              const rest = decoder.end();
              if (rest !== '') callbacks.data(rest);
              finish(code);
              client.end();
              stopTransport();
            });
            resolve(new LabTerminal(client, channel, stopTransport));
          },
        );
      });
      client.connect({
        sock,
        username: access.user,
        privateKey: access.clientKey.privateKey,
        hostVerifier: (key: Buffer) => sshFingerprint(key) === access.hostKey.fingerprint,
        readyTimeout: timeoutMs,
        keepaliveInterval: 0,
      });
    });
  }

  write(data: string): void {
    if (!this.#closed) this.#channel.write(data);
  }

  resize(size: TerminalSize): void {
    if (!this.#closed) this.#channel.setWindow(size.rows, size.cols, 0, 0);
  }

  /** Stop reading output until {@link resume}, for a client that cannot keep up. */
  pause(): void {
    this.#channel.pause();
  }

  resume(): void {
    this.#channel.resume();
  }

  close(): void {
    if (this.#closed) return;
    this.#closed = true;
    this.#channel.close();
    this.#client.end();
    this.#stopTransport();
  }
}
