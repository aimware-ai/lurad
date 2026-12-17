/**
 * The window's Content-Security-Policy, set as a meta tag by the renderer build (see
 * electron.vite.config.ts). The built window loads everything from its own bundle and connects
 * nowhere: all traffic to the Host goes through main.
 */
const COMMON = [
  "default-src 'none'",
  // Motion and xterm.js set element styles at run time.
  "style-src 'self' 'unsafe-inline'",
  "font-src 'self'",
  "img-src 'self' data:",
  "base-uri 'none'",
  "form-action 'none'",
  "object-src 'none'",
];

export const PRODUCTION_CSP = [...COMMON, "script-src 'self'", "connect-src 'none'"].join('; ');

/**
 * Development only: Vite's dev server injects an inline React refresh preamble and keeps a
 * WebSocket to itself for hot reload (CSP's 'self' covers ws: to the same host and port).
 */
export const DEVELOPMENT_CSP = [
  ...COMMON,
  "script-src 'self' 'unsafe-inline'",
  "connect-src 'self'",
].join('; ');
