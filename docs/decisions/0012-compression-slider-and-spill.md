# 0012 — The compression slider: working window, compaction and lossless spill

Status: accepted (2026-12-18). Builds on [0006](0006-host-process-and-window-socket.md) (the window
socket and the `lurad-bridge` side channel), [0008](0008-phase3-evals-and-baseline.md) (the two
profiles; the baseline keeps stock dsh) and [0011](0011-lurad-toolset-over-the-bridge.md) (lab tools
forward over the bridge; the Host answers `tool.request`). It realises the blueprint's fixed spec:
"context compression at ~80% of a 256K/512K/768K window" and the lossless `read_spill` recovery.

## Context

The blueprint's "Keeping long sessions sharp" names a working window with three stops — 256K, 512K
(default) and 768K tokens — where the teacher sets a ceiling in the course profile and the student
moves the slider below it. Compression starts near 80% of the chosen window: step 1 trims old tool
output from the model's view, step 2 summarises the oldest conversation span, the newest part stays
verbatim, and nothing is lost — originals stay in the session log and a `read_spill` tool brings any
of it back. The model is told the harness compresses so it does not rush.

Verified against the pinned dsh source (`sdk-minimal/cordis.patch.yml`, `compaction-basic`,
`compaction-tool-result-pruner`, `token-meter`, `llm-deepseek`):

- `sdk-minimal` already mounts `token-meter`, `compaction-basic` and `image-offload`, but **not** the
  tool-result pruner.
- `compaction-basic`'s automatic trigger is `floor(min(W × thresholdRatio, W − O − headroom))`, where
  `W` is the model's declared context window, `O` the output reservation and `headroom` 65,536 by
  default. `deepseek-flash` declares `W = 1,048,576` (1M). Retention keeps the newest `retainTokens`
  (or `retainRatio × (W − O)`) verbatim; `retainTokens` suppresses the `retainRatio` default, so the
  two never conflict.
- A `--patch` entry's `config` **replaces** the target's config wholesale (no deep merge:
  `vendor/include/src/patch.ts`). A partial `config` on `compaction-basic` is safe because the base
  sets none; patching `llm-deepseek` would mean restating its whole config.
- The dsh pruner keeps every original tool result in the durable session log; the Host already
  receives each `tool/result` with its **full** content and caps only what the window renders
  (`agent-events.ts`). A path-loaded plugin cannot reach the session log without coupling to dsh's
  internal `Session` API (`eventAt`, `surface`, `deriveEventMessage`), which is unstable.

## Options

1. **Override the model's declared context window to the working window** (patch `llm-deepseek`
   `models[].contextWindow`), then use compaction's default 0.8 ratio. Rejected: the config replace
   forces restating the whole provider config (brittle against the pinned fork), the 65,536 headroom
   stops `0.8 × W` from binding at 256K, and it misreports the model's real capacity.
2. **Keep the honest 1M capacity; set `thresholdRatio = 0.8 × window / 1M` and
   `retainTokens = 0.16 × window`** on `compaction-basic`, and insert the pruner. Chosen. The ratios
   are 0.2 / 0.4 / 0.6, so the trigger lands at 205K / 410K / 614K — the blueprint's table exactly —
   and the 65,536 headroom never binds (`1M − O − 65,536 ≫ 0.6 × 1M`).
3. **`read_spill` reads dsh's session log / `Session` API** from inside a plugin. Rejected: couples a
   path-loaded, clean-room plugin to unstable dsh internals.
4. **`read_spill` as a Host-side spill store over the bridge.** Chosen. The Host sees every
   `tool/result` with full content; when one exceeds the spill threshold it keeps the full text in an
   in-memory store keyed by the tool call id, with its size and SHA-256. The store is bounded (oldest
   entries evicted past a byte budget) and cleared when the agent (re)starts. `read_spill` is a
   path-loaded tool that forwards `{ id }` over `lurad-bridge` (the 0011 path) to the Host, which
   returns the stored text or a refusal. This covers every tool, needs no dsh internals, and reuses
   the bridge the toolset already owns. In memory, not on disk: the originals already persist in dsh's
   session log, so the store is only a fast recall cache for the running agent.

## Decision

- **Working window.** `ContextWindow` is one of 262144 / 524288 / 786432 (256K/512K/768K); default
  524288. The course profile's **ceiling** and the student's **choice** are Host settings for now
  (`LURAD_CONTEXT_WINDOW_CEILING`, `LURAD_CONTEXT_WINDOW`), the seam a Phase 4 instructor policy will
  feed; the choice is clamped to the ceiling. Both are reported in `HostState.agent`, and the window
  sets the choice with a `settings.update` request. It applies when the agent (re)starts — dsh is
  launched per lab (`runtime.ts`), so the overlay bakes it in; a change mid-lab takes effect on the
  next start.
- **Compaction.** For the `lurad` profile only, `buildOverlay` inserts
  `compaction-tool-result-pruner` and patches `compaction-basic` with
  `thresholdRatio = 0.8 × window / 1,048,576` and `retainTokens = round(0.16 × window)`. The baseline
  keeps stock dsh.
- **Spill + `read_spill`.** The Host keeps an in-memory spill store per agent run; each full
  `tool/result` over the threshold is recorded under its call id (size + SHA-256 recorded), the store
  bounded by a byte budget and cleared on restart. `read_spill` (listed in `independentTools`, lurad
  profile only) forwards `{ id }` over the bridge; the Host returns the full text (bounded) or a
  not-found refusal.
- **Prompt.** A `@lurad/prompts` line tells the model the harness compresses long sessions and that
  `read_spill` recovers a shortened or dropped tool output by its call id.

## Consequences

- The trigger matches the blueprint's table for all three stops with no provider-config surgery; the
  model keeps its true 1M capacity. The window UI shows occupancy against the chosen working window,
  which it knows.
- Lossless storage is dsh's (originals stay in the session log); `read_spill` adds on-demand recovery
  from an in-memory cache that is decoupled from dsh internals and works for every tool. The cache is
  bounded and per-run, so recovery is limited to the current agent run; the durable copy is the log.
- The teacher ceiling is a Host setting now, not yet an instructor-API policy; wiring that service is
  Phase 4. Recorded here so the seam is explicit.
- Verification: `compaction-basic`/pruner config and the per-window math in `overlay.test.ts`; the
  window/ceiling clamp and `settings.update` parsing in protocol and host tests; the spill store
  (record, threshold, cap, eviction, clear) and `read_spill` refusal/recovery in unit tests; the
  slider's visual snapshot in the desktop gallery; and, in the host Docker suite, that `read_spill`
  registers against the real harness alongside `run_scan`/`submit_flag` (it travels the same
  already-proven bridge path the toolset owns).
