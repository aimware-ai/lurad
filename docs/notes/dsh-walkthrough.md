# DeepSeek Harness walkthrough: the loop, tools, approvals and plugins

What Lurad Host builds on, read from the vendored source (`vendor/dsh`, upstream commit
`d87fa15`, see [decision 0004](../decisions/0004-vendor-dsh.md)) and its own docs
(`vendor/dsh/docs/architecture.md`, `docs/cordis-primer.md`, `docs/tool-execution-pipeline.md`,
`docs/subsystems/approval.md`). Paths below are relative to `vendor/dsh`.

## Running it

dsh is a TypeScript monorepo run from source with tsx. Lurad uses the headless profile: one
task per run, no server, no ports, exit code 0 when the task completed.

```sh
pnpm --dir vendor/dsh install --frozen-lockfile
pnpm --dir vendor/dsh run build:native-system
TSX_TSCONFIG_PATH=vendor/dsh/tsconfig.base.json \
  node --import ./vendor/dsh/node_modules/tsx/dist/esm/index.mjs \
  vendor/dsh/apps/cli/src/bin.ts --profile headless "the task"
```

The working directory is the workspace. `DEEPSEEK_API_KEY` authorises model calls and
`DEEPSEEK_BASE_URL` points them elsewhere (Lurad's gateway later, a mock in tests).
`DSH_PERMISSION_MODE` picks the sandbox and approval mode (below). `DSH_HOME` moves dsh's home,
which holds settings, Session logs and spill files.

## Plugins: Cordis

Everything in dsh is a Cordis plugin (`vendor/cordis`, documented in `docs/cordis-primer.md`).

- A **plugin** declares the services it needs (`inject`) and gets a context (`ctx`) when they
  exist. A **service** claims a key such as `ctx.tools`, `ctx.llm`, `ctx.sessions` or
  `ctx.approval`. Plugins find each other by key, never by importing an implementation.
- **Events** have a fixed dispatch mode. `waterfall` events are around-middleware: a listener
  gets `next()` and either delegates or short-circuits. Policy hooks use this; the tool
  pipeline is three waterfalls.
- Every registration is a reversible effect, so plugins unload and reload cleanly.

**Bundles** compose plugins. A bundle package carries a `cordis.patch.yml` of rows: insert a
plugin with config, disable one, or change one by `id`. Config values can be JavaScript
expressions (`!!js process.env.DSH_PERMISSION_MODE ?? 'workspace-write'`). A **profile** is
an ordered bundle list (`packages/util/official-bundles/src/bundles.ts`). `headless` is
`dsh-base` plus `dsh-headless`:

- `packages/bundle/base/cordis.patch.yml` mounts the default product: model, tools, shell,
  filesystem, approval, permissions, compaction, spill, subagents, skills and instructions.
- `packages/bundle/headless/cordis.patch.yml` adds the one-shot runner, sets the persona line,
  and turns off the HTTP host, the interactive credential store and the account plugins.

Lurad's plugins (`packages/plugins`) are written the same way: separate packages, mounted by
a Lurad bundle, without editing `vendor/dsh`.

## The loop

`packages/core/agent-loop` is the default driver; `packages/core/agent` is the `Agent` handle
other plugins program against.

- A **step** is one model request plus the tools it calls. A **turn** is one or more steps
  and ends once no tool result or queued input is still owed.
- Each step:
  1. assembles the system prompt from ordered sections and the tool schemas;
  2. runs `agent/pre-step`, whose listeners may rewrite or reject the incoming messages;
  3. derives the model history from the Session log;
  4. streams the model response;
  5. runs every tool call through the tool pipeline;
  6. starts the next step if any tool result is owed.
- The **Session log** is the single source of truth. It is append-only, with durable events
  such as `turn/start`, `user/message`, `assistant/message`, `tool/call`, `tool/result`
  and `system/message`. History, resume and fork are all derived from it, so replaying a
  Session gives the same conversation.
- The DeepSeek adapter (`packages/llm/llm-deepseek`) speaks the Anthropic-style Messages API
  at `<base>/anthropic/v1/messages`.

## Tools

The tool registry is `packages/core/tools`. Tools live in their own packages:

- files: `tool-fs`, `tool-fs-search`;
- shell: `tool-bash` and its executors `bash-local` and `bash-sandbox`;
- questions: `tool-ask-user`;
- planning, subagents, skills and jobs.

Every call goes through one pipeline (`docs/tool-execution-pipeline.md`):

1. `tool/call` is logged before anything runs.
2. The `tools/pre-execute` waterfall runs hooks, permission and sandbox checks. Each can
   allow, deny or ask.
3. An ask goes to `ctx.approval` (next section). Anything but `allowed-once` denies.
4. Registered guards can deny. They run in a fixed order that hooks cannot reorder.
5. The `tools/execute` waterfall wraps the tool body (timeouts, retries).
6. The `tools/post-execute` waterfall may accept, block or replace the result, or add
   context.
7. `tool/result` is logged. It is the one outcome the model sees.

File writes and edits also pass `fs/write-intent` and `fs/edit-intent`.
`fs-observation-policy` makes edits require an earlier successful read of the file.

The headless profile offers the model 24 tools. This list was captured from the first request
of a real run against the mock model on 2026-12-16:

| Area                | Tools                                                                    |
| ------------------- | ------------------------------------------------------------------------ |
| Files               | `read`, `read_image`, `write`, `edit`, `apply_patch`, `glob`, `grep`     |
| Shell and jobs      | `bash`, `job_list`, `job_output`, `job_kill`                             |
| Web                 | `web_fetch`, `web_search`                                                |
| Subagents and teams | `subagent`, `subagent_fork`, `list_agents`, `send_message`, `wait_agent` |
| Planning and goals  | `todo_write`, `create_goal`, `get_goal`, `update_goal`, `workflow`       |
| Skills              | `skill`                                                                  |

Lurad replaces dsh's `web_fetch` and `web_search` with Mirsad's seven tools, because web tools
must never reach lab targets.

## Approvals and permissions

`packages/interaction/user-approval` answers "may this one action proceed?":

- The outcome is one of `allowed-once`, `rejected`, `cancelled` or `unavailable`. Callers
  fail closed on everything but `allowed-once`, and a grant covers only that call.
- A missing or failing answerer counts as `unavailable`, so the action is denied.
- Each Session has a policy:
  - `ask` passes the question to the answerers: a UI prompt, or a machine policy;
  - `never` rejects every ask without asking anyone. This is the strict stance for
    unattended runs.
- Every ask and decision is written to the Session log as audit events (`approval/asked`,
  `approval/decided`). The model never sees these events.

`packages/interaction/permission-presets` bundles a sandbox mode with an approval policy. In
`dsh-base` the presets are:

| Preset               | Sandbox            | Approval |
| -------------------- | ------------------ | -------- |
| `read-only`          | read-only          | ask      |
| `workspace-write`    | workspace-write    | ask      |
| `danger-full-access` | danger-full-access | never    |

The default is `workspace-write`, chosen with `DSH_PERMISSION_MODE`, and users switch with
`/permission`. Sandbox denials from `tool-bash` can be retried once with wider permissions, but
only with a justification and approval.

## Context: instructions, spill, compaction

- **Instructions:** `packages/context/agent-instructions` loads instruction files on the first
  request:
  - the user-global ones from `~/.dsh/AGENTS.md` and `~/.agents/AGENTS.md`;
  - then the project ones, walking up to the project root (marked by `.git`).

  Every file that exists loads. Each chain is capped at 64 KiB in `dsh-base`, and broader files
  are dropped before the most specific one is cut. The file names are configurable
  (`instructionFileCandidates`, default `AGENTS.md`, `CLAUDE.md`).

- **Spill:** `ctx.spillStore` (`packages/spill/spill`) saves oversized text and returns a
  locator; `spill-policy` turns tool results over 12,500 tokens into bounded previews.
- **Compaction:** `compaction-basic` summarises older history into one message.
  `compaction-tool-result-pruner` first cuts tool results over 8,192 characters to a head and
  a tail. Shadowed content stays in the Session log, so replay is exact.

## What this means for Lurad

These are notes for Phases 2 and 3, not decisions yet.

- **Instruction files:** Lurad's spec (load `LURAD.md` and `AGENTS.md`; `LURAD.md` wins at the
  same level; global `~/.lurad`) is close to `agent-instructions`, but not the same. Candidates
  are configurable, but the global directories are fixed and no rule says one file wins.
  This needs a Lurad plugin or a small fork change.
- **Compression:** the fixed spec is compression at about 80% of the window, dropping old tool
  outputs first behind a one-line stub that `read_spill(id)` restores, and summarising only if
  that is not enough. dsh has the parts (spill locators, a pruner that runs before the
  summariser), but its pruner keeps a head and tail rather than a restorable stub. Lurad needs
  its own pruning backend and a `read_spill` tool on top of `ctx.spillStore`.
- **Commands go to the lab:** shell execution goes through a pluggable executor (`bash-local`,
  `bash-sandbox`). Lurad's lab plugin provides one that runs inside the student's lab and never
  on the host.
- **Policy and audit:** the approval answerer chain and the `tools/pre-execute` waterfall are
  where Lurad's policy plugin decides. The audit plugin can mirror `approval/*` and `tool/*`
  events into the hash-chained audit store.
- **Sampling:** the fixed settings (temperature 1.0, top_p 0.95, effort only) still need to be
  checked against `llm-deepseek`'s request controls when the gateway is built.
