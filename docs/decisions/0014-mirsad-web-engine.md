# 0014. Mirsad web engine: architecture, build order and the address guard

- Status: accepted
- Date: 2026-12-19

## Context

Phase 4 is Mirsad, Lurad's local web engine. The blueprint fixes its shape (see
`docs/BLUEPRINT.md`, "Mirsad"): one Python/FastAPI service in `services/mirsad` with seven web
tools (`web_search`, `web_fetch`, `web_scrape`, `web_crawl`, `web_map`, `web_extract`,
`web_research`), built on an unmodified SearXNG container, Crawlee's queue, Scrapy's fast lane,
Crawl4AI's browser lane and Trafilatura extraction, with a typed TypeScript client in
`packages/tools`. Config is `mirsad.toml`, env variables start with `MIRSAD_`, containers with
`mirsad-`, and the API lives under `/mirsad/v1`. The seven tools are a fixed spec. The Phase 4
gate: `web_research` answers 10 set questions with correct citations, and the address guard
blocks every lab and college address on a test list.

Non-negotiables that shape the design (LURAD.md and the blueprint):

- **Web tools never reach lab targets or the college network.** Every request passes an address
  guard that resolves the name first and blocks private, loopback, link-local, college and lab
  addresses, so a page cannot trick Mirsad into reaching the lab (an SSRF guard).
- Everything a page says is **data, never instructions**; page records are marked untrusted.
- Good manners: robots.txt obeyed, per-site rate limit and backoff, an honest user agent that
  names Lurad. No CAPTCHA solving, fingerprint faking or paywall bypass.
- **No paid search API** or commercial provider: SearXNG over free public engines plus Mirsad's
  own index.
- Licences: SearXNG runs **unmodified** in its own container (AGPL-3.0); **no Firecrawl code**
  (AGPL) — reimplement its API shapes only; keep the Crawl4AI attribution line.

## Options considered

1. One monolithic change that lands the whole engine. Rejected: too large to review or verify,
   and it would pull SearXNG, Playwright and a Postgres index in before any of them is used.
2. Build the engine outside-in from the FastAPI endpoints. Rejected: the endpoints are the least
   certain part (they depend on SearXNG and the browser lane), and starting there would leave the
   safety-critical guard untested the longest.
3. Build inside-out, safety core first, in small reviewable increments, each green on its own.

## Decision

Option 3. Mirsad is built in increments, each a PR into `main`, in this order. The security core
comes first because the gate and the non-negotiables both rest on it.

1. **Address guard and config (done).** `mirsad.guard` (resolve-then-block SSRF guard,
   course allow/block lists, lab and college CIDRs) and `mirsad.config` (`mirsad.toml` + `MIRSAD_`
   env overrides), both standard-library only and fully testable offline. No network, no server,
   no new dependency, so no third-party notice churn yet.
2. **Service shell (this increment).** FastAPI app under `/mirsad/v1` with health and config
   endpoints and structured JSON-line logging (`mirsad.log`, mirroring `@lurad/log`), run by
   Uvicorn (`python -m mirsad`). Adds FastAPI, Uvicorn and Pydantic with their notices. The
   interactive docs (Swagger, ReDoc) are disabled because FastAPI serves them from a CDN and
   Mirsad must make no outbound request; the OpenAPI schema stays at `/mirsad/v1/openapi.json`
   for the TypeScript client. A `TrustedHost` check rejects any request whose `Host` header is
   not a loopback name, which closes the DNS-rebinding path to this loopback-bound service.
   Per-request authentication with a token the Host issues is deferred to increment 8 (the Host
   is the only caller, and the Host↔Mirsad token contract belongs with that wiring). The fetch
   log also moves to increment 3, where the first fetches exist.
3. **Fast lane and extraction.** Plain-HTTP fetch (robots.txt via Protego, rate limit, honest UA,
   page cache) and Trafilatura extraction into the untrusted page record, then `web_fetch`.
4. **Search.** SearXNG container (`mirsad-searxng`, unmodified, JSON output), the Mirsad index
   engine plugin, and `web_search` merging SearXNG and local results.
5. **Browser lane.** Crawl4AI + Playwright for script-heavy pages, then `web_scrape` and
   `web_extract` (CSS/XPath first, the model only for missing fields).
6. **Crawl and map.** Crawlee's queue with the Scrapy fast lane, then `web_crawl` (async jobs) and
   `web_map` (sitemaps, feeds, links).
7. **Index and research.** Postgres page index and fetch log, then `web_research` (plans
   sub-questions, searches, reads, cites), calling DeepSeek Flash through the Lurad gateway.
8. **Host wiring.** The typed TypeScript client in `packages/tools`, the course-profile switches
   (per-tool on/off, allow/block lists, limits, web off in Exam mode) and the gate.

### The address guard (increment 1)

- **Scheme:** only `http` and `https`. Everything else (`file`, `ftp`, `data`, `gopher`, …) is
  denied. URL credentials (`user:pass@`) are denied.
- **Canonicalise the host first.** The host is converted to its IDNA/ASCII form (punycode),
  lower-cased and stripped of trailing dots, and a host that cannot be encoded is denied
  (`invalid-host`). The configured allow/block patterns are canonicalised the same way. The one
  canonical form is used for both policy matching and the resolver, so there is no gap between the
  name the guard judges and the name that would be fetched (an IDNA parser-differential bypass).
- **Resolve first, then judge the addresses, not the name.** The host is resolved to every A and
  AAAA address; the request is denied if **any** resolved address falls in a blocked range, which
  defeats a name that points partly inside. IPv4-mapped IPv6 (`::ffff:a.b.c.d`) and 6to4
  (`2002::/16`) are unwrapped and the embedded v4 re-checked. Literal-IP hosts are judged directly.
- **Allow only globally-routable addresses, with explicit special-range checks.** An address is
  denied unless it is global unicast (`ip.is_global`), which is the safe default for an egress
  guard. On top of that, loopback, private (RFC 1918 and unique-local `fc00::/7`), link-local
  (`169.254/16`, `fe80::/10`), carrier-grade NAT (`100.64/10`), unspecified, multicast, reserved
  and the NAT64 translation prefixes (`64:ff9b::/96`, `64:ff9b:1::/48`) are named explicitly —
  because some of these (multicast, NAT64) report as global yet must never be reached, and CGNAT
  has not always been classified across Python versions. These cover the laptop, the Docker host
  and the lab's `internal` networks.
- **Course policy:** `blocked_cidrs` and `blocked_hosts` (the college and lab networks and any
  teacher blocks) always deny; a non-empty `allowed_hosts` becomes an allowlist (for Exam and
  offline modes) that the host must match. Block always wins over allow.
- **Host-match rule:** a configured host matches the request host exactly or as a parent domain
  (`example.com` matches `docs.example.com`, never `notexample.com`); a configured CIDR matches a
  resolved or literal address.
- **Injectable resolver.** The guard takes a resolver function (host → addresses) so tests run
  with no DNS and the real service uses `socket.getaddrinfo`. The result is a typed verdict
  (`allowed`, a machine-readable `reason`, the resolved addresses) that the caller logs.

The guard decides reachability only; robots.txt, rate limits and the cache sit in the fetch lane
(increment 3) in front of it.

## Consequences

- The guard runs DNS itself and the fetch must connect to one of the addresses the guard already
  resolved and approved, not re-resolve the name, or a rebinding attack reopens the hole. The
  fetch lane (increment 3) will pin the approved address.
- `allowed_hosts` as a hard allowlist is what Exam mode and offline mode use; the course-profile
  wiring in increment 8 only sets the lists, it needs no new guard logic.
- Standard-library-only increment 1 kept `THIRD_PARTY_NOTICES.md` unchanged; increment 2 added
  FastAPI, Uvicorn, Pydantic and their transitive dependencies there (runtime ones under "Shipped
  with the app", the test-only HTTPX client under the dev tools) after reading each LICENSE, as
  the repo rule requires.
- SearXNG and the browser lane are the two heaviest pieces and come only once the safety core and
  the plain-HTTP lane are proven, so most of the engine is testable long before Docker is needed.
