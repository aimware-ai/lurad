# Lab images (`labs/images`)

One folder per image; the Lab Controller builds them on demand and tags each with a hash of its
folder (`lurad-lab/<name>:<hash>`).

| Image          | What it is                                                                                      |
| -------------- | ----------------------------------------------------------------------------------------------- |
| `attack-box`   | The student's machine: Debian 12, Node 24, OpenSSH server (no daemon), nmap, ripgrep, curl, git |
| `hello-target` | The hello-lab target: a small web server on port 8080                                           |

Base images are pinned by version and digest; ripgrep by release and SHA-256. Debian packages
come from the base image's release at build time.

The attack box's `sshd` never listens. `lurad-sshd` serves one connection on stdin and stdout
and is started per connection by the Lab Controller's transport (decision 0005).

Phase 6 replaces these with microVM and KVM images.
