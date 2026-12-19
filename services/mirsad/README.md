# Mirsad (`services/mirsad`)

Mirsad (Arabic for a watchtower) is Lurad's local web intelligence engine: a Python
(FastAPI) service, managed with uv, that gives the agent seven web tools with no paid search
API: `web_search`, `web_fetch`, `web_scrape`, `web_crawl`, `web_map`, `web_extract` and
`web_research`. It is built on SearXNG, Firecrawl's API design, Crawlee, Scrapy, Crawl4AI and
Trafilatura. Its config is `mirsad.toml`, its environment variables start with `MIRSAD_`, its
containers with `mirsad-`, and its API lives under `/mirsad/v1`.

Phase: 4, built in increments (see [decision 0014](../../docs/decisions/0014-mirsad-web-engine.md)).

Landed so far:

- **`mirsad.config`** — `mirsad.toml` plus `MIRSAD_<SECTION>__<KEY>` environment overrides, as
  immutable dataclasses. See [`mirsad.example.toml`](mirsad.example.toml) for the schema.
- **`mirsad.guard`** — the address guard (SSRF guard). `AddressGuard.check(url)` resolves the host
  and judges the resolved addresses, denying anything on the laptop, the Docker host, a lab target
  or the college network, so a web tool can never reach a lab. Standard-library only.
- **`mirsad.log`** — a structured logger: one JSON object per line on stderr, with secret-named
  fields redacted at any depth. Mirrors `@lurad/log` so the Host reads every service's logs alike.
- **`mirsad.app` / `mirsad.server`** — the FastAPI service shell under `/mirsad/v1`: a `health`
  check and a read-only `config` view, request logging, and a startup banner. Run it with
  `python -m mirsad` (binds `127.0.0.1:8099` by default). The interactive docs are disabled so the
  service makes no outbound request; the OpenAPI schema stays at `/mirsad/v1/openapi.json`.

Still to come, in order: the plain-HTTP fast lane and Trafilatura extraction (`web_fetch`),
SearXNG and `web_search`, the Crawl4AI browser lane, crawl/map, the Postgres index and
`web_research`, then the TypeScript client and course-profile wiring.

```sh
uv run --directory services/mirsad pytest
uv run --directory services/mirsad ruff check .
uv run --directory services/mirsad python -m mirsad   # runs the service on 127.0.0.1:8099
```
