# 0007. The UI package on copied UIArc, and the Electron window

- Status: accepted
- Date: 2026-12-17

## Context

Phase 2's gate needs the window: chat, the agent's live events and a terminal into the lab.
The UI rules (LURAD.md) say that UIArc is copied into `packages/ui/arc` and never used as it
ships, that screens import only from `packages/ui`, that no Arc default token value appears
anywhere (a stylelint rule fails the build), and that every component has a visual snapshot
test. The blueprint asks for a hardened Electron window that holds no secrets and runs no
commands. UIArc's free core is a registry of MIT source items at `uiarc.dev/r/<item>.json`;
`arc-foundation` holds Arc's default token values.

## Options considered

1. Copy UIArc's files by hand. Rejected: nothing records what was copied or from which version.
2. Keep Arc's tokens and restyle on top. Rejected: the result is stock Arc underneath, and the
   rule forbids Arc's default values anywhere.
3. A fetch script that copies registry items with their notice and hashes, Lurad's own tokens,
   and a stylelint rule that knows Arc's defaults only as hashes.

## Decision

Option 3.

- **Copy.** `scripts/uiarc/fetch.mjs` copies items into `packages/ui/arc` with an MIT notice
  header and records each file's SHA-256 in `items.json`. Lurad's edits to copied files are
  listed in `packages/ui/arc/README.md`. ESLint and Prettier skip the copy; stylelint does not.
- **Tokens.** `packages/ui/src/tokens.css` defines every value. The fetch script hashes
  `arc-foundation`'s values (`sha256(name:normalisedValue)`) into
  `packages/ui/stylelint/arc-defaults.json`, so the repo never holds Arc's defaults in clear.
  `lurad/no-arc-default-tokens` fails on a match and `lurad/no-literal-colors` fails on any
  colour literal outside `tokens.css`.
- **Boundary.** Screens import `@lurad/ui`; an ESLint `no-restricted-imports` rule refuses
  `packages/ui/arc` in `apps/`.
- **Window.** electron-vite builds main, a sandboxed CommonJS preload and the React renderer.
  The renderer is sandboxed with context isolation and no Node. It is locked to its own page:
  navigation, redirects, new windows and webviews are refused, and https links open in the
  browser. Every permission request is denied. A content security policy allows only the
  bundle's scripts, styles and fonts, and no network connections (`connect-src 'none'`);
  assets are never inlined as `data:` URLs.
- **Bridge.** The preload exposes only `send`, `status`, `onMessage` and `onStatus`. Main checks
  that each IPC message comes from the window's own top frame on its own page, then validates
  it with the Host's own parser (`@lurad/protocol`) before forwarding it.
- **Host.** Main starts `@lurad/host` on a separate Node.js (`LURAD_NODE`, default `node`),
  hands it a fresh 32-byte token on stdin, accepts only a `ws://127.0.0.1:<port>/v1` ready line,
  and connects with the token as a bearer header. Electron's `ELECTRON_*` variables are not
  passed on. Quitting closes the Host's stdin, which stops the Host and its services; after
  15 s the Host is killed.
- **Tests.** Vitest unit tests for the reducer, request client, security checks, Host process
  and stylelint rules. Playwright drives Electron's own binary for one screenshot per component
  (the gallery, `LURAD_GALLERY=1`) and for the gate end to end with the Host tests' scripted
  model. CI runs both under Xvfb on Linux.

## Consequences

- Refreshing UIArc is a script run followed by a diff against `items.json`. Lurad's edits must
  be carried forward by hand (`--force` overwrites).
- Visual baselines are per platform. CI checks Linux; Windows baselines are recorded locally.
  A deliberate visual change means re-recording them with `test:visual:update`.
- The Host needs a system Node.js 24+ until the packaged app ships one alongside it.
- Ubuntu 24.04 CI runners need unprivileged user namespaces allowed for Chromium's sandbox; the
  window's sandbox stays on.
- New dependencies, all recorded in `THIRD_PARTY_NOTICES.md`: React, motion, Radix Tooltip,
  lucide-react, xterm.js, Fontsource IBM Plex, Electron; and, for development, electron-vite,
  Vite, stylelint and Playwright.
