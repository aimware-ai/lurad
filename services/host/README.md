# Lurad Host (`services/host`)

Headless Node.js service running the agent loop on the pinned DeepSeek Harness fork in `vendor/dsh`, with Lurad's plugins, the policy engine and the session log. Talks to the window over an authenticated local socket with a per-launch token.

Phase: 2. See `docs/BLUEPRINT.md` and `docs/PROGRESS.md`.
