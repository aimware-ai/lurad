# Acme Notes: the deliberately vulnerable web target for Lurad's web exercises (server.mjs lists
# every intended weakness). Base pinned by version and digest: Node 24.24.0, read 2026-12-17.
FROM node:24.24.0-bookworm-slim@sha256:115c0283a4266dd3efe6c0cd3841738842d8fd66fb8b4fd2eebbaee2ff7d27b8
COPY server.mjs flags.json /srv/acme/
RUN set -eux; \
    mkdir -p /srv/acme/files /srv/acme/secret /srv/acme/private; \
    printf 'Welcome to Acme Notes!\nSign in to keep your notes in one place.\n' > /srv/acme/files/welcome.txt; \
    printf 'archive key: LURAD{6d38e3f56ac90f88}\n' > /srv/acme/secret/flag.txt; \
    printf 'lookup service secret: LURAD{fa193b27f828be01}\n' > /srv/acme/private/lookup-secret.txt; \
    chmod -R a+rX /srv/acme
USER node
EXPOSE 8080 9000
CMD ["node", "/srv/acme/server.mjs"]
