# Target for the hello-lab exercise: one small web server on port 8080.
# Base pinned by version and digest: Node 24.24.0 (includes the CVE-2026-111497 fix), read 2026-12-17.
FROM node:24.24.0-bookworm-slim@sha256:115c0283a4266dd3efe6c0cd3841738842d8fd66fb8b4fd2eebbaee2ff7d27b8
COPY server.mjs /srv/server.mjs
USER node
EXPOSE 8080
CMD ["node", "/srv/server.mjs"]
