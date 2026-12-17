# Lab Controller (`services/lab-controller`)

Creates, resets and deletes student labs, and hands out SSH access to each lab's attack box.
The Docker backend runs now; Firecracker microVMs and KVM targets replace it in Phase 6 behind
the same `LabBackend` interface. Design: [decision 0005](../../docs/decisions/0005-lab-access-and-docker-backend.md).

## Run it

```sh
pnpm --filter @lurad/lab-controller build
LURAD_LAB_CONTROLLER_TOKEN=<32+ random characters> pnpm --filter @lurad/lab-controller start
```

It listens on `127.0.0.1` (any free port unless `LURAD_LAB_CONTROLLER_PORT` is set) and writes
one line to stdout when ready: `{"ready":true,"url":"http://127.0.0.1:<port>"}`. Logs are JSON
lines on stderr. Other settings: `LURAD_LABS_DIR` (default: the repo's `labs/`), `LURAD_DOCKER`
(path to the Docker CLI), `LURAD_STDIN_LIFELINE=1` (stop when the parent closes stdin).

## API (`/v1`, bearer token, loopback `Host` only)

| Method and path            | Does                                                                 |
| -------------------------- | -------------------------------------------------------------------- |
| `GET /v1/exercises`        | The exercises in `labs/exercises`                                    |
| `GET /v1/labs`             | Every lab, rebuilt from Docker labels                                |
| `POST /v1/labs`            | `{"exercise":"hello-lab"}` builds a lab; 201 with its summary        |
| `GET /v1/labs/:id`         | One lab: status (`running`, `degraded`, `stopped`) and machines      |
| `POST /v1/labs/:id/reset`  | Rebuild from the exercise, same id, fresh workspace and keys         |
| `DELETE /v1/labs/:id`      | Remove the lab's containers, network and volume                      |
| `POST /v1/labs/:id/access` | SSH access: transport command, pinned host key, the lab's client key |

Types are in `@lurad/protocol` (`LabSummary`, `LabAccess`, `parseLabAccess`). One operation
runs per lab at a time; a second gets `409 busy`.

## What a Docker lab is

- An `internal` network per lab: no route to the internet or the Docker host.
- The exercise's targets on it, reachable by name.
- The attack box (`labs/images/attack-box`) as `student`: read-only root, every capability
  dropped, `no-new-privileges`, 2 CPUs, 2 GiB, 512 processes; `/home/student` is the lab's
  volume and `/home/student/work` the workspace.
- No published port anywhere. SSH reaches the box through `docker exec -i <box> lurad-sshd`,
  used as an OpenSSH `ProxyCommand`; host and client keys are made per lab and written into
  the box on stdin.
- Images are tagged with a hash of their folder in `labs/images`, so a changed image is
  rebuilt the next time a lab needs it.

## Tests

`pnpm --filter @lurad/lab-controller test` runs the unit tests (a fake Docker CLI).
`pnpm test:labs` runs the end-to-end test against real Docker and `ssh`; CI runs both.
