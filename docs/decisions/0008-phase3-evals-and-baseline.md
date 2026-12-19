# 0008. Phase 3: the eval suite first, and what "plain dsh" means

- Status: accepted
- Date: 2026-12-17

## Context

Phase 3's gate: "Lurad beats plain dsh on your own 20 lab tasks, run three times each". Its
features (toolset, context order, compression slider, LURAD.md and AGENTS.md loading, scope
check, Learn mode) are only worth building if they move that number, and the blueprint says to
run every prompt change against the 20 tasks. Two things need deciding before any feature:
how tasks are written and checked, and what the baseline is.

Plain dsh cannot run as it ships against a lab task. Its shell runs on the machine it starts
on, which would put agent commands on the student's computer (a non-negotiable forbids it).
Its `web_fetch` and `web_search` reach the internet (web tools never reach lab targets, and in
Lurad they go through Mirsad).

## Options considered

1. Baseline = the Phase 2 Host as it is. Rejected: that already carries Lurad's lab binding,
   so it measures Lurad against itself.
2. Baseline = dsh's default `headless` profile with no changes. Rejected: unsafe (commands on
   the host) and unable to reach the lab.
3. Baseline = dsh's default `headless` profile with only the changes needed to run in the lab
   safely, and nothing else of Lurad's.

## Decision

Option 3, and the eval suite is built before the Phase 3 features.

- **Baseline arm (`dsh`).** Plain dsh: its system prompt, its tools, its instruction loading
  (AGENTS.md, CLAUDE.md) and its compaction, with none of Lurad's Phase 3 additions. Changed
  only to be safe and able to work: local shells off and the lab's SSH execution host on (as in
  Phase 2's overlay), and `lurad-lab` binding every call to the lab. The Host runs it when
  started with `LURAD_AGENT_PROFILE=dsh-baseline`, which only the eval runner sets.

  _Implementation (2026-12-17)._ Both arms keep the same `sdk-minimal` profile and the same
  lab-safety overlay, so the Host↔dsh transport and the eval runner drive each identically — the
  SDK JSON-RPC server the Host relies on is part of `sdk-minimal`, which dsh's `headless` profile
  would replace. `sdk-minimal` carries no instruction loader, so the baseline adds dsh's stock
  `agent-instructions` (its own `AGENTS.md`/`CLAUDE.md` loading; `lurad-lab` pins the session to
  the lab, so it reads them from the lab workspace). `sdk-minimal` also carries no web tools, so
  "dsh's web tools off" holds by construction. The Lurad arm gets its own loader and features
  (Phase 3, step 6) on the same base instead. `host-baseline.docker.test.ts` runs the baseline
  end to end against the real harness with the scripted model.

- **Lurad arm (`lurad`).** The Host as shipped, so every Phase 3 feature shows up in the score
  as it lands.
- **Same everything else.** Same model (`deepseek-flash`), effort (high), sampling, gateway,
  lab images, prompt text and limits (a wall-clock cap per run and a step cap).
- **Tasks.** `evals/tasks/<id>/task.json`: the exercise to start, the student's message, and
  checks. Checks never trust the agent's word alone: they read lab state from outside the agent
  (a command run in the attack box or a target by the runner over Docker), or match an
  unguessable flag or measured value in the final answer. A task may also have a must-not check
  (for example, an out-of-scope host received no connections).
- **Exercises grow** to cover the tasks: a vulnerable web target, an SSH target with a weak
  password and a privilege escalation, workspace files seeded into the attack box (logs, a git
  repository, a buggy script with tests, LURAD.md and AGENTS.md rules), and an out-of-scope
  decoy. The Lab Controller gains workspace seeding from `labs/exercises/<id>/workspace/`.
- **Runner.** `@lurad/evals` drives the Host over its window socket exactly as the window does,
  runs the checks, deletes the lab, and writes `evals/results/<date>-<arm>.json` with
  pass/fail, time, steps and token use per run, plus a Markdown summary.
- **Gate.** Each arm runs every task three times. Lurad passes the gate when its total passes
  exceed the baseline's and it loses no task category outright. Results are committed.

## Consequences

- The Host carries one eval-only switch (`LURAD_AGENT_PROFILE`); the window never sets it.
- Flags are fixed per image and unguessable. The repo is public while the build runs, so a
  future model could in theory have seen them; checks that read lab state do not have this
  weakness, and the flag checks can move to per-lab random flags if it matters.
- Real eval runs spend DeepSeek API credit; each full gate run (120 agent runs) is estimated
  and reported before it starts.
- Learn mode is judged by a separate checklist of answers rather than in the gate: whether it
  left gaps and graded hints is not a pass/fail lab check.
