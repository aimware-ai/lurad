# 0009 — Lurad loads instruction files itself, not through dsh's `agent-instructions`

Status: accepted (2026-12-18). Builds on [0005](0005-lab-access-and-docker-backend.md) (the
agent's working directory stays on the Host; only tool calls run in the lab) and
[0008](0008-phase3-evals-and-baseline.md) (the `lurad` vs `dsh-baseline` profiles).

## Context

The blueprint's "Instruction files" spec: the agent must load `AGENTS.md` then `LURAD.md` from the
student's project, widest directory to nearest, `LURAD.md` winning where they disagree, under a
32 KiB cap. In Lurad the student's project is the lab workspace (`/home/student/work`).

dsh ships `@deepseek-ai/dsh-agent-instructions`, a host-aware loader, and the first implementation
configured it for both profiles. An end-to-end test (`host-instructions.docker.test.ts`, report-lab,
whose seeded workspace holds both files) showed it loads **nothing** from the lab: the model request
carried neither file's text and the loader logged no error.

Root cause, from reading the vendored dsh source: `agent-instructions` reads
`ctx.workingDirectory.host(session)` and, when it is undefined, inspects the local working
directory. Decision 0005 keeps the agent's working directory on the Host and routes only its tool
calls to the lab (via `tool-exec-host` selection), so `workingDirectory.host(session)` is never the
lab at the point `agent-instructions` composes its context. The loader therefore reads an empty
local directory. `agent-instructions` does support remote hosts, but only when the working-directory
host is the lab, which Lurad deliberately avoids. Making the whole working directory remote to satisfy
the loader would weaken the lab-safety model for one feature's sake.

## Options

1. **Move the agent's working directory into the lab** so dsh's loader reads it. Rejected: it
   undoes decision 0005's separation (the Host's working directory is not the lab) and widens the
   blast radius of a bug in working-directory handling to "runs on the lab".
2. **A dsh plugin that reads the lab filesystem itself.** Rejected for now: it would reimplement the
   host-aware read inside dsh's context and still depend on the exec-host plumbing that is hard to
   drive and test from a patched profile.
3. **The Host reads the files and injects the text (chosen).** The Host already holds an SSH channel
   to the lab for the execution host. It reads the candidate files over that channel at agent start,
   merges them in the blueprint's order, and hands the text to a small `lurad-instructions` plugin
   that registers it as one system-prompt section.

## Decision

The `lurad` profile loads instruction files through Lurad's own path:

- `services/host/src/instructions.ts` runs one POSIX script over the lab SSH that prints each
  present candidate, preceded by a random-nonce marker line (so no file's content can forge a
  delimiter). It reads `$HOME/AGENTS.md`, `$HOME/LURAD.md`, `<workdir>/AGENTS.md`,
  `<workdir>/LURAD.md` — widest (home) to nearest (workspace), `AGENTS.md` before `LURAD.md` — and
  merges them with provenance headers under a 32 KiB cap (an over-cap merge is cut on a UTF-8
  boundary with a notice). The workspace path is single-quote-escaped into the script. A read
  failure is logged and the agent still starts, just without instruction files.
- `packages/plugins/src/instructions.ts` (`lurad-instructions`) injects that text as one
  `systemPrompt` section at order 50 (after the persona, before tool guidance), with variable
  interpolation off so a `{{...}}` in a student's file is never treated as a prompt variable.
- `services/host/src/overlay.ts` wires `lurad-instructions` into the `lurad` profile when the Host
  read returned text, and omits it otherwise.

The `dsh-baseline` profile keeps dsh's own `agent-instructions` unchanged. That is the honest "plain
dsh" behaviour for the Phase 3 gate: if dsh's loader does not read the remote lab, the baseline shows
exactly that, and Lurad's working loader is a real, measured advantage rather than a thumb on the
scale.

## Consequences

- Loading is static at agent start, not re-read mid-session as dsh's loader would be. For the lab
  (files seeded at creation, project-root == workspace) this is faithful and deterministic, and it is
  unit-testable without a live harness (`parseInstructionStream`, `composeInstructions`,
  `readLabInstructions` with a run seam) plus one docker end-to-end test.
- All lab access stays on the single SSH channel the Host owns; the plugin has no filesystem or lab
  access of its own.
- If a later phase needs mid-session re-reading or nested project roots, revisit option 2.
