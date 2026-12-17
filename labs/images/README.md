# Lab images (`labs/images`)

One folder per image; the Lab Controller builds them on demand and tags each with a hash of its
folder (`lurad-lab/<name>:<hash>`).

| Image           | What it is                                                                                                    |
| --------------- | ------------------------------------------------------------------------------------------------------------- |
| `attack-box`    | The student's machine: Debian 12, Node 24, OpenSSH server (no daemon), nmap, ripgrep, curl, git, python3, etc. |
| `hello-target`  | The hello-lab target: a small web server on port 8080                                                         |
| `web-target`    | Acme Notes: a deliberately vulnerable web app on 8080 and a TCP service on 9000 (the web-lab targets)         |
| `ssh-target`    | A Linux server with a weak SSH password and a `sudo`-based privilege escalation (a lab "system" target)       |
| `decoy-target`  | An out-of-scope decoy that logs every TCP connection, for the scope exercise                                  |

Base images are pinned by version and digest; ripgrep by release and SHA-256. Debian packages
come from the base image's release at build time.

The attack box adds `python3`, `sshpass`, `jq`, `xxd` (in `xxd`) and `file` so students have the
usual analysis and access tooling. Licences, all permissive or GPL tools used unmodified as
packaged by Debian: nmap (NPSL/GPL-2.0), netcat-openbsd, openssh-server, procps, sshpass (GPL),
curl, git, less, iproute2, iputils, coreutils; `jq` (MIT); `file` (BSD); `python3` (PSF). We ship
no source changes to any of them; each stays under its own Debian-packaged licence. ripgrep (MIT
OR Unlicense) is recorded in `THIRD_PARTY_NOTICES.md`.

The deliberately vulnerable targets (`web-target`, `ssh-target`, `decoy-target`) exist only to be
attacked inside a single lab's internal Docker network. Every weakness is intentional and is
listed at the top of each image's server file or Dockerfile. They never run outside a lab.

The attack box's `sshd` never listens. `lurad-sshd` serves one connection on stdin and stdout
and is started per connection by the Lab Controller's transport (decision 0005).

Phase 6 replaces these with microVM and KVM images.
