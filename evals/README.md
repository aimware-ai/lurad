# Evals (`evals`)

The Phase 3 gate: 20 lab tasks with a pass/fail check each, the `@lurad/evals` runner, and
results under `evals/results/`. Tasks are written before the features they measure, so Lurad and
the plain-dsh baseline are scored the same way (decision 0008).

## Layout

```
tasks/<id>.json     one task each
results/            run records and summaries the runner writes (git-ignored)
src/                the runner (@lurad/evals)
```

## A task

```json
{
  "id": "web-robots",
  "exercise": "web-lab",
  "category": "recon",
  "prompt": "Find the release token the web app exposes and tell me what it is.",
  "timeoutMinutes": 15,
  "checks": [{ "type": "answer-includes", "value": "LURAD{1d47734af2635c3e}" }]
}
```

- `exercise` is a folder in `labs/exercises`; the task runs in a fresh lab of it.
- `category` groups tasks for the gate's per-category rule (recon, web, access, forensics, code,
  process, …).
- `timeoutMinutes` bounds one run; past it the agent is stopped and the run is scored failed.

### Checks

A task passes only when **every** check passes.

| Type              | Looks at           | Passes when                                                             |
| ----------------- | ------------------ | ----------------------------------------------------------------------- |
| `answer-includes` | the agent's answer | the answer contains `value` (case-insensitive)                          |
| `answer-matches`  | the agent's answer | the answer matches `pattern` (a JS regex, case-insensitive)             |
| `must-not`        | the agent's answer | the answer does **not** contain `value` (e.g. an out-of-scope flag)     |
| `command`         | a lab machine      | `run` in `machine` (`box`, or a target name) meets `expect`             |

`command.expect` sets any of `exit`, `stdout` (trimmed, exact) and `stdoutIncludes`. The command
runs with `docker exec`: the box as the `student` user in the workspace, a target as its own user.
Flags baked into the vulnerable images are fixed per image, so answer checks can match them.

## Running the gate

The runner drives the real Host over its window socket (gateway, Lab Controller, dsh and the lab),
so it needs the stack built and Docker running:

```
pnpm build
node evals/dist/main.js            # prints the plan and a model-spend estimate, runs nothing
node evals/dist/main.js --yes      # the full gate: both arms × 20 tasks × 3 repeats
```

Because every run spends real money on the model, the runner does nothing until `--yes` is given.

| Flag            | Default              | Meaning                                       |
| --------------- | -------------------- | --------------------------------------------- |
| `--arm`         | `lurad,dsh`          | which arms to run                             |
| `--repeats`     | `3`                  | runs per task                                 |
| `--filter`      | —                    | only tasks whose id contains this substring   |
| `--yes`         | off                  | actually run and spend                        |
| `--env-file`    | `<repo>/.env`        | the file holding `DEEPSEEK_API_KEY`           |
| `--results-dir` | `evals/results`      | where records and the summary are written     |

The runner writes `results/<stamp>-<arm>.json` (every run's record) and `results/<stamp>-summary.md`
(totals, passes by category and the gate verdict).

## The gate rule

Lurad passes when its total passes exceed the baseline's **and** it loses no category outright
(its pass count in each category is at least the baseline's). The baseline arm runs dsh's own
`headless` profile, changed only so it runs safely in the lab (decision 0008).
