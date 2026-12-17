# Model gateway (`services/gateway`)

One internal endpoint for the Lurad Host. It speaks the DeepSeek Messages API shape that dsh's
DeepSeek adapter already uses, so dsh needs only `DEEPSEEK_BASE_URL=<gateway>/anthropic`.

What it enforces on every request:

- **The real API key stays here.** The Host's dsh sends a per-launch gateway token as its API
  key; the gateway checks it and swaps in `DEEPSEEK_API_KEY` for the upstream call. The agent
  process never holds the provider key.
- **Fixed sampling:** `temperature` 1.0 and `top_p` 0.95 replace whatever the caller sent;
  `top_k` is dropped. Effort (`off`, `low`, `high`, `max`) is the only knob that passes.
- **Known models only** (`LURAD_GATEWAY_MODELS`, default `deepseek-flash`), each optionally
  mapped to an upstream id, so a self-hosted vLLM can stand in later without the Host knowing.
- **Only the headers it chooses** go upstream (`anthropic-version`, a checked `anthropic-beta`,
  its own `User-Agent`). Anything else the caller sends, identity headers included, is dropped.
- **Two routes:** `POST /anthropic/v1/messages` (streamed back unchanged, cancelled upstream when
  the caller goes away) and `GET /models` (filtered to the served models). Everything else is 404. Loopback only; errors use the API's own `{"type":"error",...}` shape.

## Run it

```sh
pnpm --filter @lurad/gateway build
LURAD_GATEWAY_TOKEN=<32+ random characters> DEEPSEEK_API_KEY=... pnpm --filter @lurad/gateway start
```

It writes `{"ready":true,"baseUrl":"http://127.0.0.1:<port>/anthropic"}` to stdout when ready.
Other settings: `LURAD_GATEWAY_UPSTREAM_URL` (default `https://api.deepseek.com/anthropic`;
plain `http` only on loopback), `LURAD_GATEWAY_PORT`, `LURAD_STDIN_LIFELINE=1`.

Checked against the live API on 2026-12-17: DeepSeek validates `top_p` (out of range is a 400),
so the fixed value is applied, not ignored.
