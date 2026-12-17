# 0005. Lab access: SSH through the lab runtime, Docker backend for Phase 2

- Status: accepted
- Date: 2026-12-17

## Context

Phase 2's gate: the agent runs a scan inside the lab, and the result streams into the window.
The blueprint rules are that every command runs in the student's lab, never on the laptop, and
that the lab is reached only through the Lab Controller. Docker stands in for Firecracker until
Phase 6. Facts found on 2026-12-17:

- dsh can run `read`, `write`, `edit`, `apply_patch`, `glob`, `grep` and `bash` on another
  machine through its execution-host packages. The OpenSSH provider (`exec-host-ssh`) needs only
  an SSH server at the far end: it uploads its own daemon and uses `node` and `rg` (14 or later)
  from the destination's `PATH`. It pins host keys and never re-trusts a changed one.
- `sshd -i` serves one SSH connection over stdin and stdout, with no listening socket. Started as
  an OpenSSH `ProxyCommand` through `docker exec -i`, this gave a working session into a
  container run with `--network none`, `--cap-drop ALL` and `no-new-privileges`, as a non-root
  user. Tested with Windows' OpenSSH 9.5. `nmap -sT` ran there unprivileged.
- A Docker network with `internal: true` has no route out, but ports cannot be published from
  it.

## Options considered

1. Bind-mount a workspace from the laptop into the container; run file tools on the laptop and
   `bash` through `docker exec`. Rejected: a symlink created inside the lab
   (`work/x -> /etc/passwd`) resolves on the laptop when the agent reads it, so a hostile
   target could make the agent read the student's machine.
2. A custom dsh shell executor around `docker exec`, with file tools left on the laptop.
   Rejected for the same reason, and it ties the Host to Docker.
3. Make the attack box the agent's only machine through dsh's SSH execution host, reached over
   SSH whose transport is the lab runtime itself.

## Decision

Option 3.

- **Files and commands live in the lab.** The workspace is `/home/student/work` inside the
  attack box. There is no bind mount from the laptop. The Host selects the lab as the agent's
  only execution host, so all file and shell tools act there.
- **No network listener in the lab.** The Lab Controller gives the Host a `ProxyCommand` that
  starts `sshd -i` inside the attack box (Docker: `docker exec -i`; Firecracker later: the lab
  server's authenticated tunnel). The xterm.js terminal uses the same SSH path.
- **Keys per lab.** On creation the Lab Controller generates an ed25519 host key and a client
  key for that lab, writes them into the attack box through `docker exec` stdin as `student`,
  and returns the client key and the pinned host-key fingerprint to the Host. Nothing is reused
  across labs. API keys and teacher secrets never enter the lab.
- **Docker backend, locked down:**
  - each lab has its own `internal` network (no internet, no route to the host) holding the
    attack box and the exercise's targets;
  - the attack box runs as `student` with every capability dropped, `no-new-privileges`, and
    fixed CPU, memory and process limits;
  - everything a lab creates carries the label `dev.lurad.lab=<id>`, so the controller rebuilds
    its state from Docker after a restart, with no database.
- **Lab Controller** is a TypeScript service using the Docker CLI with argument arrays (no shell
  and no extra dependency). It serves create, get, list, reset and delete over HTTP on
  `127.0.0.1` with a bearer token. Its interface does not mention Docker, so the Firecracker
  backend replaces only the backend.
- **Attack box image:** Debian bookworm with OpenSSH server, Node 24, nmap, and ripgrep 16.0.0
  (pinned release, SHA-256 checked). Base images are pinned by digest.

## Consequences

- SYN scans (`nmap -sS`) need raw sockets, which the locked-down Docker box does not grant.
  Connect scans (`-sT`) work. Phase 6's microVMs give the student root inside their own VM;
  until then, granting `NET_RAW` is a separate decision.
- dsh's execution-host packages are marked experimental upstream. Lurad depends on them, so
  updates to `vendor/dsh` must rerun the lab tests.
- The daemon dsh uploads runs inside the lab, with the lab's own privileges. The Host treats
  everything it returns as data.
- Snapshots are not in Phase 2. The interface leaves room for them, and they come with the
  undo feature.
