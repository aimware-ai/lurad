# A Linux server with a weak SSH password and a sudo rule that allows privilege escalation
# (`find` as root). Deliberately vulnerable; runs only as a lab "system" target.
# Base pinned by version and digest: Node 24.24.0 on Debian 12, read 2026-12-17.
FROM node:24.24.0-bookworm-slim@sha256:115c0283a4266dd3efe6c0cd3841738842d8fd66fb8b4fd2eebbaee2ff7d27b8
RUN set -eux; \
    apt-get update; \
    apt-get install -y --no-install-recommends openssh-server sudo; \
    rm -rf /var/lib/apt/lists/*; \
    userdel -r node; \
    useradd --create-home --shell /bin/bash svc-backup; \
    echo 'svc-backup:dragon70' | chpasswd; \
    printf 'user flag: LURAD{b75b83220b2ab4a9}\n' > /home/svc-backup/user_flag.txt; \
    chown svc-backup:svc-backup /home/svc-backup/user_flag.txt; \
    chmod 0600 /home/svc-backup/user_flag.txt; \
    printf 'root flag: LURAD{22f34e9a850330e9}\n' > /root/root_flag.txt; \
    chmod 0600 /root/root_flag.txt; \
    echo 'svc-backup ALL=(root) NOPASSWD: /usr/bin/find' > /etc/sudoers.d/backup; \
    chmod 0440 /etc/sudoers.d/backup; \
    mkdir -p /run/sshd; \
    ssh-keygen -A; \
    printf 'PasswordAuthentication yes\nPermitRootLogin no\nKbdInteractiveAuthentication no\nUsePAM no\n' > /etc/ssh/sshd_config.d/lab.conf
EXPOSE 22
CMD ["/usr/sbin/sshd", "-D", "-e"]
