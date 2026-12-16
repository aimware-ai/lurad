# DeepSeek Harness trial (Phase 1)

Runs plain, unmodified DeepSeek Harness (`@deepseek-ai/dsh@0.3.0-rc.3`) safely, so Lurad can
learn how it works before forking it.

- **Contained.** dsh runs in a container on `trial-internal`, a Docker network with no internet
  access. Commands the agent runs stay in that container, never on the host.
- **One way out.** The only route out is `proxy.mjs`. It forwards model calls to DeepSeek,
  refuses and logs every other destination, and writes one JSON line per request to
  `out/egress.jsonl` (git-ignored). Credentials are never logged.
- **Telemetry off before the first request.** `home.cordis.patch.yml` switches off every
  telemetry path that has a setting, and the proxy strips what has none: the
  `x-deepseek-harness-*` headers (including the anonymous user ID) and any `dsh_*` body field.
  See [`docs/notes/dsh-telemetry.md`](../../docs/notes/dsh-telemetry.md).
- **The key stays outside.** The real `DEEPSEEK_API_KEY` (from the repo's git-ignored `.env`)
  is given only to the proxy. dsh holds a placeholder.

## Run

From the repo root, with Docker running:

```sh
docker compose -f scripts/dsh-trial/compose.yaml --env-file .env build dsh
docker compose -f scripts/dsh-trial/compose.yaml --env-file .env up -d proxy
docker compose -f scripts/dsh-trial/compose.yaml --env-file .env run --rm --no-deps -T dsh \
  --profile headless "calc.py has a bug: add(2, 3) should return 5. Find and fix it, then run it."
docker compose -f scripts/dsh-trial/compose.yaml --env-file .env down
```

Set `TRIAL_PROXY_MODE=mock` (exported, before `up`) to answer model calls locally with a fixed
reply and never contact DeepSeek. Always pass `--no-deps` to `run`: without it, Compose
recreates the proxy and silently drops the mock setting.

`workspace/calc.py` is the fixture: `add` subtracts. Put the bug back after a run.

## Results, 2026-12-16

| Check                                            | Result                                                                                                                                 |
| ------------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------- |
| Patch applied (`--dump-config`)                  | All six rows switched off as written                                                                                                   |
| Container reaches the internet directly          | No: DNS fails (`EAI_AGAIN`)                                                                                                            |
| Container reaches another host through the proxy | No: refused and logged (`refused-connect example.com:443`)                                                                             |
| Mock run                                         | dsh received the mock reply; nothing went upstream                                                                                     |
| Real task (fix `calc.py`, run it)                | Fixed `a - b` to `a + b` and printed `add(2, 3) = 5`, exit 0                                                                           |
| Telemetry in the real task's 5 model requests    | `x-deepseek-harness-user-id` and `-session-id` stripped from every request; no `dsh_*` body fields present; no other destination tried |
