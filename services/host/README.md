# Lurad Host (`services/host`)

The headless service behind the desktop window. It runs the agent loop on the vendored
DeepSeek Harness (`vendor/dsh`), binds every agent tool to the student's lab, starts the model
gateway and the Lab Controller as child processes, and serves the window over an authenticated
local socket. Design: [decision 0006](../../docs/decisions/0006-host-process-and-window-socket.md);
lab access: [decision 0005](../../docs/decisions/0005-lab-access-and-docker-backend.md).

## Run it

```sh
pnpm install && pnpm dsh:prepare      # once: vendor/dsh, its exec-host daemon and, on Linux
                                      # or macOS, dsh's flock addon (needs a C compiler)
pnpm --filter @lurad/host... build
printf '%s\n' "$LURAD_HOST_TOKEN" | pnpm --filter @lurad/host start
```

The first line on stdin is the per-launch token (at least 32 characters); the Electron main
process generates it and keeps it from the renderer. When ready the Host prints one line on
stdout, `{"ready":true,"url":"ws://127.0.0.1:<port>/v1"}`, and logs JSON lines on stderr. It
stops on SIGTERM, SIGINT or when stdin closes, and leaves the lab running for next time.

| Variable                          | Default                            | Meaning                                                          |
| --------------------------------- | ---------------------------------- | ---------------------------------------------------------------- |
| `DEEPSEEK_API_KEY`                | read from `LURAD_ENV_FILE`         | The real key. Only the gateway gets it; dsh gets a gateway token |
| `LURAD_ENV_FILE`                  | `<repo>/.env`                      | Where the key is read from when the environment has none         |
| `LURAD_HOME`                      | `~/.lurad`                         | Per-user state; the Host keeps its own under `host/`             |
| `LURAD_MODEL`, `LURAD_EFFORT`     | `deepseek-flash`, `high`           | Model, and effort (`off`, `low`, `high`, `max`)                  |
| `LURAD_HOST_PORT`                 | any free port                      | Window socket port on `127.0.0.1`                                |
| `LURAD_DSH_DIR`, `LURAD_LABS_DIR` | `<repo>/vendor/dsh`, `<repo>/labs` | Where dsh and the exercises are                                  |
| `LURAD_DOCKER`                    | `docker`                           | Docker CLI for the Lab Controller and the SSH transport          |
| `LURAD_SSH`, `LURAD_SSH_KEYGEN`   | OpenSSH on `PATH`; Windows' own    | OpenSSH client and `ssh-keygen` for dsh's lab connection         |
| `LURAD_GATEWAY_UPSTREAM_URL`      | DeepSeek's API                     | Upstream for the gateway (tests point it at a local fake)        |

Child processes get only an allowlist of the Host's environment (`src/env.ts`), so no secret
leaks into dsh, the Lab Controller or the lab.

## Window protocol

One WebSocket at `ws://127.0.0.1:<port>/v1`. Admission happens on the HTTP upgrade: the `Host`
header must be the loopback listener (else 421), there must be no `Origin` header (else 403,
so no web page and not the renderer can connect), and `Authorization: Bearer <token>` must
match (else 401). At most four windows. Messages are JSON text, typed and validated in
`@lurad/protocol` (`host.ts`):

- Requests (`requestId`, exactly one `reply` each): `exercises.list`, `lab.start`,
  `lab.delete`, `chat.send`, `chat.stop`, `terminal.open`.
- Notices: `terminal.input`, `terminal.resize`, `terminal.close`.
- From the Host: `hello` (protocol version and state), `reply`, `state` (lab and agent phases),
  `agent` (the blueprint's events: `turn_start`, `assistant`, `reasoning`, `tool_call`,
  `tool_result`, `result`; streamed fragments carry `final: false`, the finished block
  `final: true`), `terminal.data`, `terminal.exit`.

## How the agent is bound to the lab

`lab.start` creates or reuses the exercise's lab, asks the Lab Controller for SSH access,
writes the lab's key, pinned known-hosts file and SSH config (`ProxyCommand docker exec -i
<box> lurad-sshd`) under `LURAD_HOME/host/labs/<id>/`, and starts dsh in SDK mode with an
overlay (`src/overlay.ts`) that:

- turns off every shell that would run on this computer;
- adds the SSH execution host for the lab, with its pinned host key;
- loads `lurad-lab` (`@lurad/plugins/lab`), which pins every agent to the lab and refuses any
  tool call that is not bound to it, and `lurad-bridge`, which streams the model's output live
  and carries Stop.

The Host refuses to start dsh unless the bridge reports the guard for the expected lab and
directory, and unless every plugin loaded.

## Tests

- `pnpm --filter @lurad/host test`: unit tests, with a fake dsh (`test/fake-dsh.ts`) and fake
  Lab Controller, agent and terminals.
- `pnpm test:host`: end to end against real Docker, OpenSSH and dsh, with a scripted model
  upstream (`test/fake-model.ts`). It opens a terminal in the attack box, has the agent scan
  the target and checks the stream reaches the window, stops a running `sleep` and checks it
  is gone from the box, then deletes the lab. CI runs both.

## Known limits (Phase 2)

- Tool output arrives when a command ends: dsh's exec-host `bash` returns output on exit.
- Effort is fixed when the Host starts. Approvals are off until Phase 3's policy plugin.
