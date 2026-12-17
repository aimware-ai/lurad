# 0004. Vendor DeepSeek Harness at d87fa15, with telemetry removed

- Status: accepted
- Date: 2026-12-16

## Context

Lurad Host runs on DeepSeek Harness (dsh, MIT, "Copyright (c) 2026 DeepSeek"). The blueprint
says to copy it into `vendor/dsh` at one pinned commit and remove its telemetry code path.
[`docs/notes/dsh-telemetry.md`](../notes/dsh-telemetry.md) lists what dsh sends. Facts found
while vendoring:

- The `dsh` CLI pulls in 392 of the monorepo's 477 workspace packages, so copying only the
  packages Lurad needs would save little and make every update a hand merge.
- A sixth outbound path exists beyond the five in the telemetry note: `packages/boot/remote-config`
  fetches `https://harness.deepseek.com/api/v0/config` with an anonymous-id header. Only
  the desktop app mounts it.
- Upstream installs lefthook git hooks on `pnpm install`, which inside Lurad's repository would
  replace Lurad's pre-commit secret scan.

## Options considered

1. Use the published npm package (`@deepseek-ai/dsh`) and switch telemetry off through config.
   Rejected: the anonymous-id header has no switch, and the code would still ship.
2. Copy only the packages the CLI and host use. Rejected: it is nearly all of them (above).
3. Copy the whole tree at one commit, minus parts Lurad does not ship, and change it in two
   reviewable commits.

## Decision

Option 3.

- **Pinned commit:** `d87fa15ef2c744cab21b4684eb7bd3d882c36a39` on upstream `master` (release
  line `dsh-v0.3.0-rc.3`, npm `0.3.0-rc.3`), https://github.com/deepseek-ai/deepseek-harness.
- **Commit 1** copies the upstream files unchanged, except for parts Lurad does not ship:
  upstream agent notes, the website, benchmarks, the Python SDK, upstream CI, `.claude`, the
  `CLAUDE.md` symlinks and the Electron desktop app (Lurad has its own window). Each file's
  git blob matches upstream's, which was checked file by file.
- **Commit 2** is Lurad's fork change. `vendor/dsh/LURAD-FORK.md` lists every change:
  - all six outbound paths deleted;
  - product analytics turned into a no-op that always reports collection as disabled;
  - the extension registry for request fields and harness headers kept, with nothing
    registered on it;
  - upstream tests and scripts tied to the dropped parts removed;
  - git-hook installation disabled.
- dsh keeps its own pnpm (11.28.5) and lockfile. It is not a member of Lurad's pnpm workspace,
  and Lurad's ESLint and Prettier ignore it.
- **Exit check:** `scripts/vendor-dsh/no-telemetry.test.mjs` (`pnpm test:dsh`, and the CI job
  `dsh`). It runs the real `dsh` CLI headless on a real task against a local mock of the
  Messages API, behind a proxy that refuses every connection. It fails on:
  - any `x-deepseek-harness-*`, `x-dsh-*` or `x-harness-*` header;
  - any `dsh_*` body field;
  - any outbound attempt;
  - a written anonymous-id file;
  - telemetry code coming back into the source.

  Against untouched upstream the same test fails, as it should: upstream sends the user-id
  and session-id headers and the `dsh_session_log` and `dsh_plugin_packages` fields on every
  request. Against the fork, all 10 checks pass.

- CI also runs dsh's own `pnpm run typecheck` on the fork.
- dsh's package, vendor and app suites (`vitest run packages vendor apps`, about 64,000 tests)
  were run on the fork and on untouched upstream in the same Linux container. Upstream has 72
  failures there and the fork had 79. All the failures shared by both are environmental: the
  container runs as root, with no sandbox runner, network or SSH host. Of the 18 that failed
  only on the fork:
  - 12 came from dropped parts and are fixed in the fork commit;
  - 5 passed on rerun;
  - 1 SSH-transport test fails on a different test each run, as upstream's does in the same
    suite.

## Consequences

- Updating dsh: check out the new upstream commit in a clone, rebase or replay the two fork
  commits, rerun the telemetry search in the note above for new outbound paths, then re-export
  into `vendor/dsh` and run `pnpm test:dsh` and dsh's typecheck. Record the new commit here.
- The vendored tree is large (about 20,000 files). Diffs of `vendor/dsh` should be read
  commit by commit.
- Upstream's repository-policy specs under `vendor/dsh/scripts` check upstream's CI, release
  and desktop packaging, so they are not run. dsh's package, vendor and app test suites are.
- Lurad's own plugins (lab, policy, audit, teach, scope) are written as Cordis plugins outside
  `vendor/dsh`, so updates seldom conflict with Lurad code.
