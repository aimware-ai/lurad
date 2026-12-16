# Lurad progress

Updated: 2026-12-16

## Current phase

**Phase 0: the repo.** Every exit-check item passes except "CI green on `main`", which is
blocked: GitHub refuses to start Actions jobs in `aimware-ai` ("recent account payments have
failed or your spending limit needs to be increased"). Phase 1 waits for that.

### Exit check results (2026-12-16)

| Check                                                                         | Result                                       |
| ----------------------------------------------------------------------------- | -------------------------------------------- |
| Fresh clone: `pnpm install && pnpm build && pnpm test`                        | Pass (Windows, Node 26.13)                   |
| All CI steps in a `node:24` Linux container, Python 3.12                      | Pass (Node 24.24.0, uv 0.13.7)               |
| CI gitleaks job script (download, SHA-256 check, history scan) in a container | Pass, no leaks                               |
| Pre-commit hook blocks a staged fake GitHub token                             | Pass (commit refused, `github-pat`)          |
| CI green on `main` on GitHub                                                  | **Blocked by org billing** (run 49863331709) |
| Repo private                                                                  | Pass (`isPrivate: true`)                     |
| Blueprint PDF and `docs/BLUEPRINT.md` committed                               | Pass                                         |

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

0. **Blocking:** GitHub Actions will not start in `aimware-ai`: "recent account payments have
   failed or your spending limit needs to be increased". Please check Billing & plans for the
   org. Private repos on GitHub Free include a monthly quota of free Actions minutes; Lurad's CI
   uses Linux runners only and takes about 2 minutes a run.
1. LICENSE names "Aimware Labs" as the copyright holder, proprietary and confidential. Is that
   the right holder and licence?
2. Phase 1 needs a DeepSeek API key in `.env` (`DEEPSEEK_API_KEY`). Without it, dsh runs only
   against a small local Ollama model, for plumbing tests.
3. GitHub Free gives private repos no branch protection (confirmed: the API answers "Upgrade to GitHub Pro or make this repository public"), so "merge only when CI is green" is
   kept by discipline. Upgrading the org to GitHub Team would enforce it. That costs money, so
   it is your call.
