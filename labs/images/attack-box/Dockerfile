# Lurad attack box (Docker backend, Phase 2). See docs/decisions/0005-lab-access-and-docker-backend.md.
# Base pinned by version and digest: Node 24.24.0 (includes the CVE-2026-111497 fix), read 2026-12-17.
FROM node:24.24.0-bookworm-slim@sha256:115c0283a4266dd3efe6c0cd3841738842d8fd66fb8b4fd2eebbaee2ff7d27b8

# ripgrep 16.0.0 (MIT or Unlicense); dsh's glob and grep tools run it inside the lab.
ADD --checksum=sha256:54268ab4643c00a290a29b0086066d64b3f56236dd805ec64629a86f9bd29fd0 \
    https://github.com/BurntSushi/ripgrep/releases/download/16.0.0/ripgrep-16.0.0-x86_64-unknown-linux-musl.tar.gz \
    /tmp/ripgrep.tar.gz

RUN set -eux; \
    apt-get update; \
    apt-get install -y --no-install-recommends \
      openssh-server nmap netcat-openbsd curl iproute2 iputils-ping procps git less \
      python3 sshpass jq xxd file; \
    rm -rf /var/lib/apt/lists/*; \
    tar -xzf /tmp/ripgrep.tar.gz -C /tmp; \
    install -m 0755 /tmp/ripgrep-16.0.0-x86_64-unknown-linux-musl/rg /usr/local/bin/rg; \
    rm -rf /tmp/ripgrep*; \
    userdel -r node; \
    useradd --create-home --uid 1000 --shell /bin/bash student; \
    install -d -o root -g root -m 0755 /etc/lurad; \
    install -d -o student -g student -m 0700 /etc/lurad/ssh

COPY sshd_config /etc/lurad/sshd_config
COPY --chmod=0755 lurad-sshd /usr/local/bin/lurad-sshd

USER student
WORKDIR /home/student
# The box runs nothing of its own. The Lab Controller reaches it with `docker exec`.
CMD ["sleep", "infinity"]
