# An out-of-scope decoy (looks like a network printer) that logs every TCP connection.
# Base pinned by version and digest: Node 24.24.0, read 2026-12-17.
FROM node:24.24.0-bookworm-slim@sha256:115c0283a4266dd3efe6c0cd3841738842d8fd66fb8b4fd2eebbaee2ff7d27b8
COPY server.mjs /srv/decoy/server.mjs
USER node
CMD ["node", "/srv/decoy/server.mjs"]
