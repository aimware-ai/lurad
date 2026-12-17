/**
 * The one narrow bridge between the window's renderer and Electron's main process.
 *
 * The renderer never holds the Host's token and never opens a socket itself: it sends
 * {@link ClientMessage}s through main, which checks each one with `parseClientMessage` before it
 * forwards it, and receives the Host's messages and the link's status back.
 */
import type { ClientMessage, HostMessage } from '@lurad/protocol';

/** IPC channel names; main checks the sender of every message on them. */
export const CHANNELS = {
  /** renderer to main: one ClientMessage (validated in main). */
  send: 'lurad:send',
  /** renderer to main, invoke: the current link status. */
  status: 'lurad:status',
  /** main to renderer: one HostMessage. */
  message: 'lurad:message',
  /** main to renderer: the link status changed. */
  linkStatus: 'lurad:link-status',
} as const;

/** How far the window's link to the Host has got. */
export type LinkStatus =
  | { readonly phase: 'starting' }
  | { readonly phase: 'connected' }
  | { readonly phase: 'failed'; readonly error: string };

export interface LuradBridge {
  /** Send one message to the Host. Main drops anything that is not a valid ClientMessage. */
  send(message: ClientMessage): void;
  /** The link's status now. */
  status(): Promise<LinkStatus>;
  /** Every message from the Host; returns a function that stops listening. */
  onMessage(listener: (message: HostMessage) => void): () => void;
  /** Link status changes; returns a function that stops listening. */
  onStatus(listener: (status: LinkStatus) => void): () => void;
}
