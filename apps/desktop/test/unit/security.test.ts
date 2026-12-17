import { HOST_LIMITS } from '@lurad/protocol';
import { describe, expect, it } from 'vitest';

import { devRendererOrigin, isOwnPage, validateClientMessage } from '../../src/main/security.js';
import { DEVELOPMENT_CSP, PRODUCTION_CSP } from '../../src/shared/csp.js';

describe('the development renderer', () => {
  it('accepts only loopback over http', () => {
    expect(devRendererOrigin('http://localhost:5173/')).toEqual({
      kind: 'dev',
      origin: 'http://localhost:5173',
    });
    expect(devRendererOrigin('http://127.0.0.1:5173/x')).toEqual({
      kind: 'dev',
      origin: 'http://127.0.0.1:5173',
    });
    expect(() => devRendererOrigin('https://localhost:5173/')).toThrow();
    expect(() => devRendererOrigin('http://example.com/')).toThrow();
    expect(() => devRendererOrigin('http://localhost.example.com/')).toThrow();
  });
});

describe('isOwnPage', () => {
  const dev = devRendererOrigin('http://localhost:5173/');
  const file = { kind: 'file', url: 'file:///C:/Lurad/out/renderer/index.html' } as const;

  it('accepts any route of the dev origin and nothing else', () => {
    expect(isOwnPage('http://localhost:5173/#/x', dev)).toBe(true);
    expect(isOwnPage('http://localhost:5174/', dev)).toBe(false);
    expect(isOwnPage('https://localhost:5173/', dev)).toBe(false);
    expect(isOwnPage('not a url', dev)).toBe(false);
  });

  it('accepts only the packaged page itself', () => {
    expect(isOwnPage('file:///C:/Lurad/out/renderer/index.html#top', file)).toBe(true);
    expect(isOwnPage('file:///C:/Lurad/out/renderer/gallery.html', file)).toBe(false);
    expect(isOwnPage('file:///C:/Windows/system.ini', file)).toBe(false);
    expect(isOwnPage('https://example.com/C:/Lurad/out/renderer/index.html', file)).toBe(false);
  });
});

describe('validateClientMessage', () => {
  it('passes messages the Host accepts, re-serialised', () => {
    const result = validateClientMessage({ type: 'chat.send', requestId: 'w1', text: 'scan' });
    expect(result?.message).toEqual({ type: 'chat.send', requestId: 'w1', text: 'scan' });
    expect(JSON.parse(result?.json ?? 'null')).toEqual(result?.message);
  });

  it('refuses anything the Host would refuse', () => {
    expect(validateClientMessage({ type: 'shell.exec', requestId: 'w1' })).toBeUndefined();
    expect(validateClientMessage({ type: 'chat.send', requestId: 'w1' })).toBeUndefined();
    expect(
      validateClientMessage({ type: 'chat.send', requestId: 'w1', text: 'x', extra: true }),
    ).toBeUndefined();
    expect(
      validateClientMessage({
        type: 'chat.send',
        requestId: 'w1',
        text: 'x'.repeat(HOST_LIMITS.chatText + 1),
      }),
    ).toBeUndefined();
    expect(validateClientMessage(undefined)).toBeUndefined();
    expect(validateClientMessage('{"type":"chat.stop","requestId":"w1"}')).toBeUndefined();
  });

  it('refuses values that cannot be serialised', () => {
    const loop: Record<string, unknown> = { type: 'chat.stop', requestId: 'w1' };
    loop.self = loop;
    expect(validateClientMessage(loop)).toBeUndefined();
    expect(validateClientMessage({ type: 'chat.stop', requestId: 'w1', n: 1n })).toBeUndefined();
  });
});

describe('the content security policy', () => {
  it('lets the packaged window run only its own scripts and connect nowhere', () => {
    expect(PRODUCTION_CSP).toContain("default-src 'none'");
    expect(PRODUCTION_CSP).toContain("script-src 'self'");
    expect(PRODUCTION_CSP).not.toContain("'unsafe-eval'");
    expect(PRODUCTION_CSP).not.toMatch(/script-src[^;]*'unsafe-inline'/);
    expect(PRODUCTION_CSP).toContain("connect-src 'none'");
    expect(PRODUCTION_CSP).toContain("object-src 'none'");
  });

  it('opens only what the dev server needs in development', () => {
    expect(DEVELOPMENT_CSP).toContain("connect-src 'self'");
    expect(DEVELOPMENT_CSP).not.toContain("'unsafe-eval'");
  });
});
