# Lurad progress

Updated: 2026-12-16

## Current phase

**Phase 0: the repo.** Exit check passed on 2026-12-16. Next: Phase 1.

Org Actions billing blocks private-repo runs. By Moe's rule (2026-12-16) the repo stays
**public while the build is in progress**, so CI runs, and goes back to private when the task
is finished. It has been public since 18:23:40 UTC on 2026-12-16. Before that, three short
public windows were tried; GitHub refuses pushes for about 20 s after any visibility change.

### Exit check results (2026-12-16)

| Check                                                                         | Result                                       |
| ----------------------------------------------------------------------------- | -------------------------------------------- |
| Fresh clone: `pnpm install && pnpm build && pnpm test`                        | Pass (Windows, Node 26.13)                   |
| All CI steps in a `node:24` Linux container, Python 3.12                      | Pass (Node 24.24.0, uv 0.13.7)               |
| CI gitleaks job script (download, SHA-256 check, history scan) in a container | Pass, no leaks                               |
| Pre-commit hook blocks a staged fake GitHub token                             | Pass (commit refused, `github-pat`)          |
| CI green on `main` on GitHub                                                  | Pass (run 49863331709, rerun)                |
| Repo private                                                                  | Pass at the time; public since by Moe's rule |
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

Phase 1 (harness trial and vendoring) has started.

- Done: dsh's outbound paths found and verified in its source at commit `d87fa15`; see
  [`docs/notes/dsh-telemetry.md`](notes/dsh-telemetry.md). There are five paths. The
  anonymous ID header has no off switch, so the first dsh run must use the patched fork or a
  stripping proxy.
- Done: plain dsh 0.3.0-rc.3 ran a real task against DeepSeek's API, contained in Docker
  behind a proxy that strips its telemetry ([`scripts/dsh-trial/`](../scripts/dsh-trial/README.md)).
  The first real request already had the telemetry removed. One run meant for the mock went
  to the real API because of a Compose quirk, now documented; its telemetry was stripped too.
- Next: decide what to vendor (dsh is a ~488 MB monorepo; only the host-side packages Lurad
  needs should come in), pin the commit in a decision record, remove the five paths, write
  the no-telemetry test against a mock model server, and write
  `docs/notes/dsh-walkthrough.md`.

## Open questions for Moe

0. The repo is public while the build runs (your rule), but `LICENSE` says "confidential",
   and the dsh fork and Lurad's security design are readable by anyone meanwhile. UIArc is not
   a blocker: its licence (read 2026-12-16 at https://uiarc.dev/license) makes the free core
   MIT, fine in a public repo with its notice kept. Arc Pro would also be allowed inside the
   app with its notice, but never published as a kit on its own.
1. LICENSE names "Aimware Labs" as the copyright holder, proprietary and confidential. Is that
   the right holder and licence?
2. Phase 1 needs a DeepSeek API key in `.env` (`DEEPSEEK_API_KEY`). Without it, dsh runs only
   against a small local Ollama model, for plumbing tests.
3. GitHub Free gives private repos no branch protection (confirmed: the API answers "Upgrade to GitHub Pro or make this repository public"), so "merge only when CI is green" is
   kept by discipline. Upgrading the org to GitHub Team would enforce it. That costs money, so
   it is your call.
