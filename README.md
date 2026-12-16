# Lurad

![Lurad](apps/desktop/assets/brand/lurad-wordmark.svg)

**Lurad by Aimware Labs** is an agentic coding workspace for cyber security education, built
for teaching at the Royal Jordanian National Defense College. It is a desktop app: the window
only shows things, a separate engine (the Lurad Host) thinks, every command runs inside the
student's own lab machine, and the web is reached only through Mirsad, Lurad's local web
intelligence engine.

Private and proprietary. See [LICENSE](LICENSE).

## Where to read

- [`docs/BLUEPRINT.md`](docs/BLUEPRINT.md): the architecture and the build phases
  (from [`docs/blueprint/Lurad-Blueprint.pdf`](docs/blueprint/Lurad-Blueprint.pdf), which wins
  on any disagreement).
- [`LURAD.md`](LURAD.md): commands, repo map, conventions and rules for people and agents.
- [`docs/PROGRESS.md`](docs/PROGRESS.md): where the build stands.
- [`docs/decisions/`](docs/decisions/): decision records.
- [`THIRD_PARTY_NOTICES.md`](THIRD_PARTY_NOTICES.md): third-party licences.

## Quick start

Requirements: Node 24+, pnpm 12, Python 3.12+, uv, Docker and git.

```sh
pnpm install
uv sync --all-packages
pnpm build
pnpm test
```

`pnpm check` runs everything CI runs: lint, typecheck, build, test and the gitleaks scan.
