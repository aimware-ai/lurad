# 0011 — Lurad's lab tools run over the bridge, with the Host as the scope gate

Status: accepted (2026-12-18). Revisits [0010](0010-scope-as-course-policy-context.md) (which
deferred a scope-checking `run_scan` to the toolset) and builds on
[0005](0005-lab-access-and-docker-backend.md) (only tool calls run in the lab; the Host owns the one
SSH channel to it) and [0006](0006-host-process-and-window-socket.md) (the `lurad-bridge` side channel
on fds 3/4).

## Context

Phase 3 needs Lurad's own toolset. The blueprint names `run_scan` ("check every target against the
exercise scope before a scan runs") and `submit_flag`, plus later tools (`lab_control`,
`ask_student`). Decision 0010 established that scope is injected as course-policy context and
deferred a hard-enforced scan tool to "the toolset's Host-over-bridge execution path". This record
builds that path and the first two tools.

Two constraints from the harness fork (confirmed against the dsh source) shape the design:

- **Path-loaded plugins have no runtime imports.** Lurad's dsh plugins are loaded by absolute path
  from outside dsh's workspace, so they cannot import `@deepseek-ai/dsh-*`. They declare the dsh
  shapes they touch locally (see `lurad-lab`, `lurad-bridge`). A tool is registered through the
  public `ctx.tools.register(ToolDefinition)` service; a path-loaded plugin can build a
  `ToolDefinition` by hand (raw JSON-Schema `parameters` and `output.schema`, a `render` returning
  text content blocks, `host: 'independent'`) without importing `defineTool`.
- **A path-loaded plugin cannot execute in the lab.** Running a command on the lab needs dsh's
  exec-host machinery, which is import-only; `ctx.shell` is the local executor, which `lurad-lab`
  forbids. So a tool that runs a real scan must hand the work to the Host, which already holds the
  one SSH channel to the lab.

The scope must be enforced in code, not left to the model: an out-of-scope target must be refused
and logged, and no scan may run for it.

## Options

1. **Hand-built tools in a path-loaded plugin that forward over the bridge; the Host executes and is
   the authoritative scope gate.** `lurad-tools` registers `run_scan`/`submit_flag` (host
   `independent`); their `execute` forwards a `tool.request` over `lurad-bridge` and awaits a
   `tool.result`. The Host re-checks the target against the lab's own scope before it runs anything,
   runs the scan over the lab SSH, and denies + logs an out-of-scope request without executing it.
2. **Declare the tools to dsh declaratively (profile/overlay JSON).** dsh has no generic
   "command tool from config" plugin — every tool is code using `defineTool`. Not available.
3. **Let the Host inject the tool as a dsh-authored plugin.** The Host writes the overlay, but dsh
   ships no tool whose body is a lab scan with a scope check, and the Host (a separate process)
   cannot inject a JS closure into dsh. Not available.

## Decision

**Option 1.** The authoritative scope check and all lab execution live in the Host; the plugin is a
thin, import-free tool surface that forwards over the existing side channel. This keeps a single
source of truth for scope (the lab summary the Host already holds), keeps every lab command on the
one SSH channel (decision 0005), and makes "no out-of-scope scan is executed" a property the Host
enforces and a test can assert.

### How it is wired

- **The bridge carries request/response.** `lurad-bridge` gains a `tool.request`
  (`{ id, tool, input }`, plugin → Host) and `tool.result`
  (`{ id, result: { ok: true, value } | { ok: false, reason } }`, Host → plugin) message, and
  provides a `luradBridge` service with `request(tool, input, signal?)` that correlates the two by
  `id`. One request per id; an aborted turn (the tool's `exec.signal`) or a channel that never
  answers resolves the request as a failure, so a turn never hangs. The stream and cancel paths are
  unchanged; the channel still carries no secrets.
- **`lurad-tools`** (`packages/plugins/src/tools.ts`) registers `run_scan` and `submit_flag` through
  `ctx.tools`, both `host: 'independent'`, each `execute` validating its own arguments and calling
  `luradBridge.request`. An `ok: false` result is thrown as a tool error, so the model sees the
  denial reason. Only the `lurad` overlay inserts it; the plugin names are listed in `lurad-lab`'s
  `independentTools` for that profile, so the lab guard admits them (an independent tool is denied
  unless listed). The `dsh-baseline` profile gets neither the tools nor the `independentTools`
  entries, so the gate's control keeps plain dsh's behaviour.
- **The Host handles the request** (`services/host/src/lab-tools.ts`). `run_scan` validates the
  target (and any requested ports) against the active lab's `scope`; out of scope, it logs a denial
  and returns a refusal **without touching the SSH runner**. In scope, it runs
  `nmap -Pn -p <ports> -oG - <host>` over the lab SSH, parses the greppable output for open ports,
  and returns `{ host, scanned, open }`. `submit_flag` records the submission to the structured log
  (the audit trail available in Phase 3) and acknowledges it. `dsh.ts` routes `tool.request` to this
  handler and writes the `tool.result` back on the bridge.

### What `submit_flag` does in Phase 3

The eval gate scores the agent's **answer text** and lab side effects (decision 0008), not a
`submit_flag` call, and exercises carry no expected flag. So `submit_flag` records the submission and
acknowledges it; authoritative scoring belongs to the CTFd / instructor-api bridge (a later phase),
and the exercise schema stays unchanged. This is the real Phase-3 behaviour, not a stub.

## Consequences

- Scope is now enforced by code at the Host for `run_scan`, in addition to the course-policy context
  of decision 0010: an out-of-scope `run_scan` is refused and logged and runs nothing, and a test
  asserts the SSH runner is never called for an out-of-scope target. Raw `bash nmap` against an
  out-of-scope host is still only constrained by the context (the single lab network allows it); that
  residual stays a Phase 6 firewall concern, as in 0010.
- The bridge is no longer one-way-plus-cancel: it now has a correlated request/response. The Host
  always answers a `tool.request` (success, denial, or a bounded-timeout failure), so the plugin's
  `request` cannot hang a turn.
- `run_scan` honours the scope's ports: with no `ports` argument it scans the host's authorised
  ports; a requested port outside them is refused rather than silently dropped.
- Verified: unit tests for the bridge request/response and `luradBridge`; `lurad-tools` registration,
  argument validation, and denial-as-error; the Host's scope plan, the nmap parser, and
  `handleToolRequest` (including that an out-of-scope request never invokes the runner); the overlay
  insertion and `independentTools` wiring (and the baseline's omission); the runtime wiring; and an
  end-to-end Docker test on scope-lab that `run_scan web` finds 8080 while `run_scan printer` is
  refused and leaves the decoy's connection log empty.
