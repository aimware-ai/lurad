/**
 * Checks the main process applies to everything the renderer does (Electron's security
 * checklist, blueprint "Hardening"). Pure functions, so they are unit-tested.
 */
import { parseClientMessage } from '@lurad/protocol';
import type { ClientMessage } from '@lurad/protocol';

/** Where the window's own page is loaded from: the dev server in development, else a file. */
export type RendererOrigin =
  | { readonly kind: 'dev'; readonly origin: string }
  | { readonly kind: 'file'; readonly url: string };

/** Only the dev server's own origin (loopback) is accepted as a development renderer. */
export function devRendererOrigin(url: string): RendererOrigin {
  const parsed = new URL(url);
  if (
    parsed.protocol !== 'http:' ||
    !['localhost', '127.0.0.1', '[::1]'].includes(parsed.hostname)
  ) {
    throw new Error('the development renderer must be served from loopback over http');
  }
  return { kind: 'dev', origin: parsed.origin };
}

/** Is `url` the window's own page (any route or hash within it)? */
export function isOwnPage(url: string, renderer: RendererOrigin): boolean {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return false;
  }
  if (renderer.kind === 'dev') return parsed.origin === renderer.origin;
  const own = new URL(renderer.url);
  return parsed.protocol === 'file:' && parsed.pathname === own.pathname;
}

/**
 * Turn what the renderer sent into a validated client message, as JSON for the Host.
 * Structured clone gives plain data; it is re-serialised and parsed with the Host's own parser,
 * so main forwards only what the Host would accept. Returns undefined for anything else.
 */
export function validateClientMessage(
  value: unknown,
): { message: ClientMessage; json: string } | undefined {
  // JSON.stringify returns undefined (not a string) for undefined, functions and symbols.
  let raw: unknown;
  try {
    raw = JSON.stringify(value);
  } catch {
    return undefined;
  }
  if (typeof raw !== 'string') return undefined;
  try {
    const message = parseClientMessage(raw);
    return { message, json: JSON.stringify(message) };
  } catch {
    return undefined;
  }
}
