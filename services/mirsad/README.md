# Mirsad (`services/mirsad`)

Mirsad (Arabic for a watchtower) is Lurad's local web intelligence engine: a Python
(FastAPI) service, managed with uv, that gives the agent seven web tools with no paid search
API: `web_search`, `web_fetch`, `web_scrape`, `web_crawl`, `web_map`, `web_extract` and
`web_research`. It is built on SearXNG, Firecrawl's API design, Crawlee, Scrapy, Crawl4AI and
Trafilatura. Its config is `mirsad.toml`, its environment variables start with `MIRSAD_`, its
containers with `mirsad-`, and its API lives under `/mirsad/v1`.

Phase: 4. Today this folder holds the package skeleton (`src/mirsad`) and its checks, so the
uv workspace and CI are in place. `mirsad.toml` arrives with the engine itself.

```sh
uv run --directory services/mirsad pytest
uv run --directory services/mirsad ruff check .
```
