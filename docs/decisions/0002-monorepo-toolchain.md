# 0002. Monorepo toolchain and versions

- Status: accepted
- Date: 2026-12-16

## Context

The blueprint picks a pnpm and Turborepo monorepo, with uv for the Python services. Within
that, versions and supporting tools are ours to choose. Facts found on 2026-12-16:

- The npm `latest` TypeScript is 7.0.2 (the native compiler). typescript-eslint 8.76.0, the
  latest, declares `typescript: >=4.8.4 <6.1.0` as a peer, and TypeScript 7 no longer exports
  the classic compiler API that typescript-eslint uses.
- pnpm 12.15.0 enforces a minimum release age by default. Turbo 2.11.16 was published that
  morning, so pnpm wrote age-policy exceptions into `pnpm-workspace.yaml` on its own.
- pnpm 12 blocks dependency install scripts unless they are approved.
- The development PC has Node 26.13.0. The blueprint and Electron 45 use Node 24.

## Options considered

- TypeScript 7.0 (fast, but no type-aware linting) or 6.0.x (full typescript-eslint support).
- Keeping pnpm's age-policy exceptions, or pinning versions old enough to pass the policy.
- Linting: ESLint flat config with typescript-eslint strict type-checked rules, or Biome.
- Tests: Vitest (TS-native, Vite-based, matches electron-vite later) or Node's test runner.

## Decision

- **TypeScript 6.0.3**, pinned, until typescript-eslint supports 7.x. Revisit then.
- **pnpm 12.15.0** (`packageManager` field), **Turborepo 2.11.14**. No age-policy exceptions;
  pick an older version instead. Install scripts are denied by default; `simple-git-hooks` is
  denied explicitly because the root `prepare` script installs the hook.
- **ESLint 10** flat config with typescript-eslint `strictTypeChecked` and
  `stylisticTypeChecked`; **Prettier** for formatting; **Vitest 5** for tests.
- **Node:** CI runs Node 24 (`.nvmrc`), matching Electron 45. `engines` allows `>=24`, so
  the local Node 26 works. CI is the reference.
- **Python:** uv workspace at the root, Python `>=3.12`, Ruff and pytest. CI tests on 3.12 (the
  floor); the development PC runs 3.13. Each Python service has a `package.json` whose
  scripts call `uv run --locked`, so `pnpm lint` and `pnpm test` cover Python too.
- Exact versions everywhere; GitHub Actions pinned by commit SHA.

## Consequences

- Type-aware lint rules catch real bugs; builds use the slower JS compiler for now.
- `pnpm test` needs uv on PATH. This is documented in `LURAD.md` and `README.md`.
- Moving to TypeScript 7 later is a version bump plus a lint check.
