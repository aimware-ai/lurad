# Lurad progress

Updated: 2026-12-19

## Current phase

**Phase 4: Mirsad web engine.** In progress on `feat/phase4-mirsad`. Built in increments
(decision 0014); the gate is `web_research` answering 10 set questions with correct citations and
the address guard blocking every lab and college address on a test list. Phase 3's gate passed
2026-12-19 (below) and merged to `main` (PR #10).

### Phase 4 status (2026-12-19)

| Part                                                                | State                                                                                |
| ------------------------------------------------------------------- | ------------------------------------------------------------------------------------ |
| Architecture and build order                                        | Done: [decision 0014](decisions/0014-mirsad-web-engine.md)                           |
| Config (`mirsad.toml` + `MIRSAD_` env overrides)                    | Done; `mirsad.config`, stdlib only, example in `services/mirsad/mirsad.example.toml` |
| Address guard (SSRF guard: resolve then block)                      | Done; `mirsad.guard`, stdlib only                                                    |
| FastAPI service shell (`/mirsad/v1`, health, logging)               | Done; `mirsad.app`/`mirsad.server`/`mirsad.log`, docs off, OpenAPI kept              |
| Fast lane + Trafilatura extraction (`web_fetch`)                    | Next                                                                                 |
| SearXNG container + `web_search`                                    | Not started                                                                          |
| Browser lane (Crawl4AI/Playwright): `web_scrape`, `web_extract`     | Not started                                                                          |
| Crawl queue (Crawlee/Scrapy): `web_crawl`, `web_map`                | Not started                                                                          |
| Postgres index + `web_research` (via the gateway)                   | Not started                                                                          |
| TypeScript client (`packages/tools`) + course-profile wiring + gate | Not started                                                                          |

### Phase 3 status (2026-12-19)

### Phase 3 status (2026-12-19)

| Part                                                                           | State                                                                                                                                                 |
| ------------------------------------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------- |
| Plan and baseline design                                                       | Done: [decision 0008](decisions/0008-phase3-evals-and-baseline.md)                                                                                    |
| Lab Controller: workspace seeding and `system` targets                         | Done (branch `feat/phase3-evals`); 62 tests pass                                                                                                      |
| Eval lab images (`web-target`, `ssh-target`, `decoy-target`)                   | Done; every intended weakness smoke-tested on a throwaway Docker net                                                                                  |
| Attack box tooling (python3, sshpass, jq, xxd, file)                           | Done                                                                                                                                                  |
| Exercises (web, ssh, chain, files, report, scope)                              | Done, with seeded workspaces and `files-lab/setup.sh`                                                                                                 |
| The 20 eval tasks (`evals/tasks`)                                              | Done; checks validated against real flags                                                                                                             |
| The `@lurad/evals` runner                                                      | Done; drives the Host socket, scores checks, writes results and a gate                                                                                |
| dsh baseline arm (`LURAD_AGENT_PROFILE=dsh-baseline`)                          | Done; verified end to end in `host-baseline.docker.test.ts`                                                                                           |
| Instruction-file loading (`AGENTS.md`/`LURAD.md` from the lab)                 | Done: [decision 0009](decisions/0009-lurad-instruction-loader.md); verified in `host-instructions.docker.test.ts`                                     |
| Lurad prompts and context order (`@lurad/prompts`, `lurad-prompt`)             | Done; Lurad persona + named sections replace dsh's default, verified end to end                                                                       |
| Scope as course policy (`lurad-scope`; scope on `LabSummary`)                  | Done: [decision 0010](decisions/0010-scope-as-course-policy-context.md); verified in `host-scope.docker.test.ts`                                      |
| Toolset over the bridge (`run_scan` scope-gated, `submit_flag`; `lurad-tools`) | Done: [decision 0011](decisions/0011-lurad-toolset-over-the-bridge.md); verified in `host-tools.docker.test.ts`                                       |
| Compression slider: working window, compaction and `read_spill`                | Done: [decision 0012](decisions/0012-compression-slider-and-spill.md); unit + gallery snapshot; `read_spill` registers in `host-tools.docker.test.ts` |
| Learn mode: teaching prompt + `ask_student` round-trip                         | Done: [decision 0013](decisions/0013-learn-mode.md); unit + `AskPrompt` gallery snapshot; `ask_student` registers in `host-tools.docker.test.ts`      |
| Gate run (Lurad vs plain dsh, 20 tasks × 3)                                    | **Passed 2026-12-19**: Lurad 60/60 vs baseline 58/60, no category lost (below)                                                                        |

**Gate run (2026-12-19, real DeepSeek API).** 120 runs — both arms (`lurad` and the
`dsh-baseline` arm) over all 20 eval tasks, three repeats each — driven through the real Host
socket → gateway → DeepSeek → Lab Controller → dsh → lab. Lurad passed 60/60 (all 20 tasks on
every repeat); the baseline passed 58/60, losing two `process` runs. Gate rule (decision 0008):
Lurad passes when total passes beat the baseline **and** it loses no category. Both held — total
60 > 58, and Lurad matched or beat the baseline in every category (access, code, forensics,
process, recon, web). Results and the verdict are under `evals/results/` (git-ignored).

### Phase 2 status (passed 2026-12-17)

| Part                                                     | State                                                                                           |
| -------------------------------------------------------- | ----------------------------------------------------------------------------------------------- |
| Lab access design                                        | Done: [decision 0005](decisions/0005-lab-access-and-docker-backend.md)                          |
| Lab images, `hello-lab`, Lab Controller (Docker backend) | Done, merged (PR #7); `pnpm test:labs` in CI                                                    |
| Model gateway (DeepSeek Messages API, fixed sampling)    | Done, merged (PR #7)                                                                            |
| Lurad Host on dsh, lab and bridge plugins, window socket | Done: [decision 0006](decisions/0006-host-process-and-window-socket.md); `pnpm test:host` in CI |
| `packages/ui` on UIArc with Lurad tokens                 | Done: [decision 0007](decisions/0007-ui-package-and-electron-window.md); stylelint token rules  |
| Electron window: chat and terminal                       | Done: decision 0007; `pnpm test:visual` and `pnpm test:window` in CI                            |
| Gate in the window                                       | Passed: real model in the window (below); in CI on Linux, run 50091536913                       |

Checked by hand on 2026-12-17 with the real DeepSeek API through the gateway: the agent ran
`nmap -sT` in hello-lab's attack box, found 8080 open, and its reasoning, text and tool calls
streamed live over the window socket; Stop ended a running command in about 100 ms.

**Gate, in the window (2026-12-17).** With the real DeepSeek API, the built window started the
Host, the student pressed Start lab, the terminal connected as `student@box`, and the message
"Scan the target in my lab for open TCP ports between 8000 and 8100" made the agent run
`nmap -sT -Pn -p 8000-8100 target` in the attack box. Each tool run appeared while it ran and
its output and the final answer streamed in: 8080/tcp open, `hello-lab/1.0` over HTTP. Screenshots:
[running](screenshots/phase2-window-running.png), [finished](screenshots/phase2-window-scan.png).
The same flow runs in CI against a scripted model (`pnpm test:window`).

Seen in that run, not yet scheduled: the agent's answers are Markdown and show as plain text
(with `**`), and long tool output (an nmap fingerprint) takes much of the transcript. No phase
gate names these; the plan is to render safe Markdown and fold long output during Phase 3,
alongside the toolset work.

Org Actions billing blocks private-repo runs. By Moe's rule (2026-12-16) the repo stays
**public while the build is in progress**, so CI runs, and goes back to private when the task
is finished. It has been public since 18:23:40 UTC on 2026-12-16. Before that, three short
public windows were tried; GitHub refuses pushes for about 20 s after any visibility change.

### Phase 1 exit check (2026-12-16)

| Check                                                                                    | Result                                                                                     |
| ---------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------ |
| No-telemetry test (`pnpm test:dsh`): headless dsh run, mock model, refusing proxy        | Pass on the fork, 10 of 10                                                                 |
| Same test against untouched upstream (negative control)                                  | Fails as expected: identity headers and `dsh_session_log`, `dsh_plugin_packages` fields    |
| dsh's own `pnpm run typecheck` on the fork                                               | Pass, 5 of 5 gates                                                                         |
| dsh package, vendor and app suites (`vitest run packages vendor apps`), fork vs upstream | No new failures: 18 fork-only failures fixed or passed on rerun (details in decision 0004) |
| Vendored files match upstream blob for blob before the fork commit                       | Pass, 20,549 files                                                                         |
| Decision record for the pinned commit                                                    | [0004](decisions/0004-vendor-dsh.md)                                                       |
| Walkthrough                                                                              | [`docs/notes/dsh-walkthrough.md`](notes/dsh-walkthrough.md)                                |

### Phase 0 exit check (2026-12-16)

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

Phase 3 is complete: every agent feature is in and the gate passed on 2026-12-19 (Lurad 60/60 vs
baseline 58/60, no category lost). Delivered: the dsh baseline arm, context order and Lurad prompts,
LURAD.md/AGENTS.md loading (decision 0009), the scope check as course-policy context (decision 0010),
the toolset over the bridge — `run_scan` (scope-gated by the Host) and `submit_flag` — with the Host
as the authoritative scope gate (decision 0011), the compression slider — the working window
(256K/512K/768K with a teacher ceiling), working-window compaction (compaction-basic patched, the
tool-result pruner inserted) and lossless `read_spill` recovery over the bridge (decision 0012), and
Learn mode — a course setting (`LURAD_LEARN_MODE`) that adds a teaching prompt (leave `TODO(student)`
gaps, give graded hints) and the `ask_student` tool, which pauses the turn to ask the student a
question over a Host→window round-trip and resumes with their answer (decision 0013).

Phase 3 merged to `main` (PR #10). Its merge also exposed a window-gate e2e regression: the
window starts `exercises[0]` (sorted by id), and the eval exercises Phase 3 added include
`chain-lab`, which sorts before `hello-lab`, so the window's default exercise stopped being the
one the gate scans (`target`:8080). The e2e has failed on `main` since. Fixed on
`feat/phase4-mirsad` by pointing the window gate's Host at a fixture labs directory holding only
hello-lab; `pnpm test:window` passes again.

Phase 4 (Mirsad) is now in progress on `feat/phase4-mirsad`, built in increments (decision 0014).
Increment 1 is done: `mirsad.config` (`mirsad.toml` + `MIRSAD_` env overrides) and `mirsad.guard`,
the address guard that resolves a host and blocks any resolved address on the laptop, the Docker
host, a lab target or the college network — the rule that keeps web tools from reaching labs —
both standard-library only. Increment 2 is done: the FastAPI service shell under `/mirsad/v1`
(`health` and `config` endpoints), a structured JSON-line logger (`mirsad.log`, mirroring
`@lurad/log`), and the Uvicorn entry point (`python -m mirsad`); the interactive docs are disabled
so the service makes no outbound request, and FastAPI, Uvicorn, Pydantic and their transitive
dependencies are recorded in `THIRD_PARTY_NOTICES.md`. 106 Python tests pass (guard, config, log,
app). Next increment: the plain-HTTP fast lane plus Trafilatura extraction (`web_fetch`).

Phase 1 (harness trial and vendoring), done:

- Done: dsh's outbound paths found and verified in its source at commit `d87fa15`; see
  [`docs/notes/dsh-telemetry.md`](notes/dsh-telemetry.md). There are five paths. The
  anonymous ID header has no off switch, so the first dsh run must use the patched fork or a
  stripping proxy.
- Done: plain dsh 0.3.0-rc.3 ran a real task against DeepSeek's API, contained in Docker
  behind a proxy that strips its telemetry ([`scripts/dsh-trial/`](../scripts/dsh-trial/README.md)).
  The first real request already had the telemetry removed. One run meant for the mock went
  to the real API because of a Compose quirk, now documented; its telemetry was stripped too.
- Done: dsh vendored into `vendor/dsh` at `d87fa15` (decision 0004). Copying a slice was not
  viable: the CLI needs 392 of 477 workspace packages. A sixth, desktop-only outbound path
  (remote configuration) was found. All six paths are deleted, not switched off; the fork's
  changes are listed in `vendor/dsh/LURAD-FORK.md`.
- Done: the no-telemetry test and a CI job (`dsh`) that installs the fork, typechecks it and
  runs the test on every push.
- Done: [`docs/notes/dsh-walkthrough.md`](notes/dsh-walkthrough.md) (loop, tools, approvals,
  Cordis plugins, and what Lurad has to add for its instruction-file and compression specs).

## Open questions for Moe

0. The repo is public while the build runs (your rule), but `LICENSE` says "confidential",
   and the dsh fork and Lurad's security design are readable by anyone meanwhile. UIArc is not
   a blocker: its licence (read 2026-12-16 at https://uiarc.dev/license) makes the free core
   MIT, fine in a public repo with its notice kept. Arc Pro would also be allowed inside the
   app with its notice, but never published as a kit on its own.
1. LICENSE names "Aimware Labs" as the copyright holder, proprietary and confidential. Is that
   the right holder and licence?
2. Answered: the DeepSeek API key is in `.env` (`DEEPSEEK_API_KEY`), used for the Phase 1 trial.
3. GitHub Free gives private repos no branch protection (confirmed: the API answers "Upgrade to GitHub Pro or make this repository public"), so "merge only when CI is green" is
   kept by discipline. Upgrading the org to GitHub Team would enforce it. That costs money, so
   it is your call.
