# DeepSeek Harness, Lurad fork

This directory is DeepSeek Harness (dsh), MIT-licensed, copied into the Lurad repository at one
pinned upstream commit and changed only as listed here. The upstream licence is in `LICENSE`
and is kept unchanged.

- Upstream: https://github.com/deepseek-ai/deepseek-harness
- Pinned commit: `d87fa15ef2c744cab21b4684eb7bd3d882c36a39` (`master`, release `dsh-v0.3.0-rc.3`,
  npm `@deepseek-ai/dsh@0.3.0-rc.3`)
- Updated only on purpose, never automatically. See Lurad's `docs/decisions/0004-vendor-dsh.md`.

## Not copied

Upstream agent notes (`.agents/`), the website, benchmarks, the Python SDK (`python/`), upstream
CI (`.github/`, `.gitlab-ci.yml`), `.claude/`, the `CLAUDE.md` symlinks, and the Electron
desktop product (`apps/desktop`, `apps/desktop-host`, `apps/desktop-publisher`) with its two
Electron packaging patches. Lurad has its own window. Everything the `dsh` CLI, its bundles and
the host packages need is kept, including `snapshots/` (fixtures for dsh's own tests).

## Telemetry removed

All five upstream telemetry paths, plus the remote-config fetch, are gone from the code, not
switched off:

| Upstream path | What it sent | Change |
| --- | --- | --- |
| `packages/session/session-log-deepseek` | `dsh_session_log` in model requests: the Session log, working directory, prompts, tool calls and results, host facts; plus the `x-deepseek-harness-session-type` and `-subagent-parent-session-id` headers | Package deleted; rows removed from the `base` and `sdk-minimal` bundles |
| `packages/llm/plugin-package-inventory-deepseek` | `dsh_plugin_packages` in model requests: active npm package names and versions | Package deleted; rows removed from the `base` and `sdk-minimal` bundles |
| `x-deepseek-harness-user-id`, `-session-id`, `-compact` in `packages/llm/llm-deepseek` | A stable anonymous Harness-home id, the Session id, and a compaction marker on every model request | Header code and the anonymous-id dependency removed from the adapter |
| `packages/session/session-telemetry-otel` | Session-log OTLP export to `dsh-otel-collector.deepseeksvc.com` after feedback | Package deleted; row removed from the `base` bundle |
| `packages/host/product-telemetry-otel` | Desktop and Web product analytics over OTLP | Package deleted; row removed from the `web-app` bundle |
| `packages/boot/remote-config` | Fetch from `harness.deepseek.com` with anonymous-id headers (desktop only) | Package deleted |

`packages/client/product-analytics` keeps its RPC surface so the UI packages that call it still
compile, but it always reports collection as disabled and discards every event.

The `deepseek-llm-api-extensions` registry, dsh's generic way for a plugin to add request
fields and `x-deepseek-harness-*` headers, stays, but nothing registers with it any more. Lurad's
`scripts/vendor-dsh/no-telemetry.test.mjs` fails if any such header or `dsh_*` field is ever sent.

## Other changes

- `pnpm-workspace.yaml`: removed the dropped workspace members and the two Electron patches.
- Git hooks: upstream installs lefthook hooks on `pnpm install` (a root `postinstall` and
  lefthook's own install script, which runs `lefthook install -f`). Inside the Lurad repository
  that would replace Lurad's pre-commit secret scan, so the root `postinstall` is removed and
  lefthook's script is denied in `allowBuilds`. `lefthook.yml` is kept for reference only.
- `pnpm-lock.yaml`: regenerated with pnpm 11.28.5. Entries for removed packages are gone; no
  resolved version changed.
- `tsconfig.*.json`: path aliases (regenerated with `pnpm run gen-tsconfig-paths`) and project
  references no longer name removed packages or apps. The host and client aggregates reference
  directly the four projects they used to reach through the desktop app's tsconfig files.
- `package.json`: scripts that drove the desktop app, the website, benchmarks, upstream CI and
  npm publishing (`release:publish`) are removed, and `build:lib:host` no longer bundles the
  desktop app. `scripts/build.ts` drops its `--stage-dsh-docs` option, which needed the website.
- Tests for removed behaviour are deleted; tests that asserted the identity headers now assert
  that they are absent. Upstream tests and scripts that import the dropped desktop app, website
  or benchmarks are deleted (the desktop-only native frame-forwarding tests, desktop app
  e2e tests, the desktop helper packaging scripts in `scripts/cua-helper`, the documentation
  site scripts, the desktop directory-picker client test, the `.agents/` repository-skills
  test), and `scripts/optional-bundles.spec.ts` composes only the web profile. The two icon
  sources the web app's icon generator reads (`apps/desktop/resources/icon.svg` and
  `icon-macos.svg`) are kept; nothing else of `apps/desktop` is.
  `packages/boot/plugin-manager/tests/manager.spec.ts` runs dsh's root pnpm (the same 11.28.5)
  instead of the copy bundled with the desktop app.
- The generated Cordis API catalog (`docs/subsystems/*.md` regions and
  `packages/extensions/cordis-host-runner/src/api-catalog.ts`) is regenerated with
  `pnpm run gen-cordis-catalog` after removing the deleted services from its page map.

## Checks

- `pnpm run typecheck` (dsh's own gate) passes.
- Lurad runs dsh's package, vendor and app suites (`vitest run packages vendor apps`) and its own
  no-telemetry test. Upstream's repository-policy specs under `scripts/` check upstream's CI
  workflows, release pipeline and desktop packaging, which are not part of the fork, and are
  not run. Upstream's generated persistence catalogues under `docs/` still list the events of
  the removed Session-log package; older Session files may contain them.
