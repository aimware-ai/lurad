# 0006. The Lurad Host: process model, window socket and the dsh bridge

- Status: accepted
- Date: 2026-12-17

## Context

Phase 2 needs a Host that runs the agent on `vendor/dsh`, confines it to the lab (decision
0005), and streams to the window. The blueprint says the window talks to the Host "over an
authenticated local socket with a per-launch token" and holds no secrets. Facts found in dsh at
`d87fa15`:

- SDK mode (`--profile sdk-minimal`) speaks JSON-RPC on stdio: `initialize`, `session/prompt`
  (queued, returns at once), session events and status notifications. It has no cancel method,
  and its events carry whole messages only, never live fragments.
- Inside the process, agents publish `agent/assistant-stream` frames (text, reasoning and
  tool-call deltas) and have `cancel()`. A plugin loaded by absolute path with `--patch` can
  reach both.
- On Windows, a single inherited pipe used in both directions deadlocks: the handle is
  synchronous, so a pending read blocks every write. Windows' `ssh.exe` exits 255 with no
  message when `ProgramData` is missing from its environment.

## Options considered

1. Use dsh's own desktop server and protocol. Rejected: it brings the desktop app's surface
   and its own trust model, and still has no lab guard.
2. Fork more of dsh to add cancel and streaming to SDK mode. Rejected: every fork change must
   follow decision 0004's process and be carried on each update.
3. Keep dsh unmodified and add two Lurad plugins: one that enforces the lab, one that bridges
   streaming and cancel to the Host over extra pipes.

## Decision

Option 3.

- **Processes.** The Host is a Node service that spawns the gateway and the Lab Controller
  (each prints a ready line; stdin closing stops it) and one dsh per lab. Children get an
  allowlisted environment. The DeepSeek key goes to the gateway only; dsh gets
  `DEEPSEEK_BASE_URL=<gateway>/anthropic` and a random gateway token.
- **`lurad-lab` plugin.** Pins every agent to the lab's execution host and working directory
  when it is created, refuses unbound tool calls before and during execution, and publishes the
  guard it enforces.
- **`lurad-bridge` plugin.** Writes stream frames and cancel results to fd 3 and reads cancel
  requests from fd 4: two one-way pipes, because of the Windows deadlock. Its first line reports
  the guard; the Host refuses to start dsh unless it names the expected lab and directory, and
  unless dsh's stderr shows every plugin loaded.
- **Window socket.** One WebSocket at `ws://127.0.0.1:<port>/v1`. The token arrives on the
  Host's stdin and is compared in constant time. Admission refuses any `Origin` header (only
  Electron's main process, which sends none, can connect) and any `Host` other than the
  loopback listener (no DNS rebinding). Messages are validated by `@lurad/protocol`, and
  terminal output is paused while a window falls behind.
- **Events.** dsh's session events become the blueprint's event types. Live fragments
  (`final: false`) are dropped once the final block or the turn has arrived, because the bridge
  pipe and stdio are not ordered against each other.
- **Terminal.** `ssh2` in the Host over the same `docker exec` transport, verifying the pinned
  host key by fingerprint. No PTY on the student's computer.

## Consequences

- dsh stays unmodified for Phase 2. Both plugins depend on dsh internals (`agent/created`,
  `tools/pre-execute`, `agent/assistant-stream`), so a `vendor/dsh` update must rerun
  `pnpm test:host`.
- Stop is verified end to end: dsh's daemon kills the command's process group in the lab.
- Tool output appears only when a command ends. Live output needs a change in dsh's exec-host
  `bash` and is left for later.
- New runtime dependencies: `ws` and `ssh2` (MIT), recorded in `THIRD_PARTY_NOTICES.md`.
