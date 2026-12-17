# @lurad/desktop

The Lurad window: Electron, React and `@lurad/ui`. It holds no secrets and runs no commands.
Everything goes through the Lurad Host (decision 0006), which the window starts as its own
Node.js process. See [decision 0007](../../docs/decisions/0007-ui-package-and-electron-window.md).

Not yet: the Monaco editor, and Electron's fuses (run-as-node and inspect off, load only the
signed bundle; blueprint "Hardening"), which are set when the app is packaged. The wordmark is in `assets/brand/`.

```
src/main/      Electron main: starts the Host, holds its link, validates every renderer message
src/preload/   The bridge (window.lurad): send, status, onMessage, onStatus. Nothing else.
src/renderer/  The screen: React; state.ts is the pure reducer for the Host's events
src/shared/    Channel names, link status and the content security policy
test/unit/     Vitest: reducer, request client, security checks, Host process
test/visual/   Playwright: one screenshot per component from the gallery
test/window/   Playwright: the Phase 2 gate in the real window
```

## Run

Needs Docker, `ssh`, `pnpm dsh:prepare` and `DEEPSEEK_API_KEY` in `.env` (read by the Host).

```sh
pnpm --filter @lurad/desktop... build
pnpm --filter @lurad/desktop start      # the built app
pnpm --filter @lurad/desktop dev        # with the renderer dev server
LURAD_GALLERY=1 pnpm --filter @lurad/desktop start   # the component gallery, no Host
```

The Host runs on the Node.js named by `LURAD_NODE` (default `node` on `PATH`), not on
Electron's, so Electron's run-as-node fuse can be switched off when the app is packaged.

## Tests

| Task                                   | Command                                           |
| -------------------------------------- | ------------------------------------------------- |
| Unit tests                             | `pnpm --filter @lurad/desktop test`               |
| Visual snapshots                       | `pnpm test:visual`                                |
| Record new baselines (on purpose only) | `pnpm --filter @lurad/desktop test:visual:update` |
| The gate in the window (Docker, `ssh`) | `pnpm test:window`                                |

Baselines are per platform (`test/visual/__screenshots__/<platform>/`); CI checks the Linux
ones under Xvfb.
