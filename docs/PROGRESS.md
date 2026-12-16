# Lurad progress

Updated: 2026-12-16

## Current phase

**Phase 0: the repo.** In progress until the exit check passes on GitHub.

## Done

- Blueprint saved unchanged as `docs/blueprint/Lurad-Blueprint.pdf` (SHA-256
  `1ad93516…596dd`) and converted to `docs/BLUEPRINT.md`. The Markdown was checked against
  the PDF's extracted text word by word; the only differences are repeated table headers at
  page breaks, words the extractor joined across hyphens, the text description of the system
  diagram, and one conversion note.
- Tools checked: git 2.56, Node 26.13 (CI uses 24), pnpm 12.15, Python 3.13, uv 0.13.7,
  Docker 29.9, gh 2.103 (signed in, `aimware-ai` org admin).
- Private repo `aimware-ai/lurad` created.
- Monorepo laid out as the blueprint's "Repo layout": pnpm workspaces, Turborepo, uv
  workspace. First package `@lurad/protocol` (event type names and tests); Mirsad Python
  package skeleton with tests.
- `LURAD.md`, `AGENTS.md`, `CLAUDE.md`, `README.md`, `LICENSE`, `THIRD_PARTY_NOTICES.md`,
  `.gitignore`, `.env.example`, `.editorconfig`.
- gitleaks pre-commit hook and CI workflow (lint, typecheck, build, test, gitleaks).
- Wordmark in `apps/desktop/assets/brand/lurad-wordmark.svg`.
- Decisions 0001 to 0003.

## Next

1. Phase 0 exit check: fresh clone, `pnpm install && pnpm build && pnpm test`, CI green on
   `main`, gitleaks clean, repo private.
2. Phase 1: run dsh as it is, with telemetry off before the first request; vendor it at a
   pinned commit; write `docs/notes/dsh-walkthrough.md`; prove no telemetry requests in a test.

## Open questions for Moe

1. LICENSE names "Aimware Labs" as the copyright holder, proprietary and confidential. Is that
   the right holder and licence?
2. Phase 1 needs a DeepSeek API key in `.env` (`DEEPSEEK_API_KEY`). Without it, dsh runs only
   against a small local Ollama model, for plumbing tests.
3. GitHub Free gives private repos no branch protection, so "merge only when CI is green" is
   kept by discipline. Upgrading the org to GitHub Team would enforce it. That costs money, so
   it is your call.
