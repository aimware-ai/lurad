# Lurad blueprint

Dec 16, 2026 · Mohammed Taqatqa

> Markdown conversion of [`docs/blueprint/Lurad-Blueprint.pdf`](blueprint/Lurad-Blueprint.pdf) (25 pages).
> The PDF is the source of truth: if this file and the PDF ever disagree, the PDF wins.
> Page 1 shows the Lurad wordmark (white mark on deep ink); the file is in
> [`apps/desktop/assets/brand/lurad-wordmark.svg`](../apps/desktop/assets/brand/lurad-wordmark.svg).

## Decision summary

Lurad is built as six parts on one rule: the app only shows things, a separate engine thinks, every command runs inside a student's own lab machine, and the web is reached only through Mirsad. The table gives one pick per layer and why it beats the other options.

| Layer | Pick | Why this one wins |
| --- | --- | --- |
| Desktop shell | Electron, hardened | UIArc's React components, the Monaco code editor and the xterm.js terminal run in it unchanged. Rune has no DOM, so React cannot run there yet. |
| User interface | UIArc (React), reshaped into Lurad's own design system, + Monaco + xterm.js | Arc gives hundreds of animated parts with the source in your repo; wrapping every one in Lurad's tokens gives a look nobody else has. Monaco and xterm.js are the editor and terminal VS Code uses. |
| Agent engine | Fork of DeepSeek Harness (MIT), pinned, telemetry off, with Lurad plugins on top | DeepSeek tunes and benchmarks its models inside this harness, so DeepSeek models perform best there. It is legal to reuse; Claude Code's code is not. |
| Engine placement | Headless "Lurad Host" service, separate from the window | The shell can change later (Rune, web) without touching the engine. The same Host can run on a college server. |
| Models while building | DeepSeek API model deepseek-flash (V4.1-Flash), with effort set per job: high for normal steps, max for planning and review | Nothing to install on your PC, and it costs cents per session. DeepSeek retired V4-Pro on the API in September; its requests now go to Flash until a V4.1-Pro ships. |
| Models at the college | Self-hosted DeepSeek V4.1-Flash weights on vLLM, on one 8-GPU server inside the college network | MIT weights, no data leaves the building, no cloud safety filter blocking authorised exploit work. |
| Code search | Agentic search (ripgrep, glob, LSP) + a tree-sitter symbol map | Claude Code dropped vector search for this and it worked better; no stale index to maintain. |
| Web intelligence | Mirsad, a self-hosted engine built from SearXNG, Crawlee, Scrapy, Crawl4AI and Trafilatura behind a Firecrawl-style API | Seven web tools with no paid search API, one shared page format, and every fetch guarded, cached and logged. |
| Memory | Small files (LURAD.md, then AGENTS.md, course policy, student notes) + the session log as the record | Small, readable, and cache-friendly; the log is ground truth for replay and grading. |
| Student labs | One microVM attack box per student (Firecracker) + full VMs for Windows and AD targets, on a private network per student | Real isolation at the hardware level; a hostile target cannot reach the host or another student. |
| Teacher controls | Instructor server with course policy profiles that students cannot override, exam mode, live view and replay | Modelled on Claude Code's managed settings; the policy is enforced by the system, not by the prompt. |
| Audit | Append-only, hash-chained event log + terminal and network logs, stored on the instructor server | Every model request can be rebuilt from the log; tampering breaks the chain. |
| Offline | Everything runs on the college LAN: models, updates, package mirror, no telemetry. Mirsad is the one door to the web and can answer from its own index | A defense college network will likely forbid outside traffic. |

The one fork in the road that only you and the college can settle is hardware. Self-hosting needs a multi-GPU server; until the college confirms one, Lurad runs on the DeepSeek API.

## Start here

You can start this week on your own PC, because the model runs on DeepSeek's servers and the lab runs in Docker. Do these in order.

1. **Install the tools (1 hour):** Node.js 24 LTS, pnpm, Git, VS Code and Docker Desktop on your PC.
2. **Get a DeepSeek API key (15 minutes):** sign up at DeepSeek's platform and add a small credit, about $5 is plenty for weeks of testing. That sign-up is yours to do.
3. **Run DeepSeek Harness as it is (1 evening):** `npx @deepseek-ai/dsh web` opens it at 127.0.0.1:3080. Before your first chat, turn off session-log upload in its settings (see Security). Use it on a small project to feel how the loop, tools and approvals work.
4. **Create the Lurad repo (1 day):** a pnpm monorepo with the layout in Repo layout below. Copy dsh into `vendor/dsh` at one pinned commit.
5. **First milestone, "hello lab" (1 to 2 weeks):** an Electron window built with Lurad's UIArc-based components, a chat pane that talks to the Lurad Host, and a terminal pane whose shell runs inside a Docker container on your PC. When the agent can run `nmap` inside that container and show the result, the skeleton works.
6. **Write 20 lab tasks as tests before adding features:** each task has a pass/fail check, for example "find the open port on target A". These tell you whether a change made Lurad better or worse.
7. **Ask the college three questions now:** what GPU server they can provide, whether any traffic may leave their network, and whether labs need Windows and Active Directory targets. The answers settle phases 4 and 5.

```
npx @deepseek-ai/dsh web
```

## System diagram

*Figure (page 4), titled "Every command runs in the student lab, never on the laptop":*

- **Student laptop** (outer box) contains:
  - **Lurad window**: Electron with the UIArc-based Lurad UI; Monaco editor and xterm.js terminal; holds no secrets, runs no commands.
  - **Lurad Host** (highlighted): agent loop on the pinned dsh fork; tools, policy engine, session log; model gateway.
  - The window and the Host are joined by **local RPC**.
- Lines from the Lurad Host to four servers:
  - **model calls** → **Model server**: vLLM, DeepSeek V4.1-Flash; 8-GPU server at the college; DeepSeek API while building.
  - **shell and scans** → **Lab server**: Firecracker box per student; KVM targets, private net; scope proxy and firewall.
  - **web tools** → **Mirsad server**: SearXNG, crawlers, extractors; local index, page cache; only door to the internet.
  - **policy and audit** → **Instructor server**: course policy profiles; hash-chained audit store; live view, replay, CTFd.

*Caption:* Lurad architecture · 6 parts

The window only shows things; the Host decides and calls the model through its gateway; every shell and scan runs on the lab server; every web search and fetch goes through the Mirsad server; and all their logs join the Host's log on the instructor server.

## Desktop shell and UI

Pick: Electron 45 (latest stable is 45.7.0, Dec 9, 2026, with Chromium 156 and Node 24), hardened, as a thin window that holds no secrets and runs no commands.

Why not Rune for v1: Rune draws everything itself in Rust on the GPU and has no DOM, so UIArc's React components have nothing to render into. Its own changelog says it has no releases yet. Keep the engine separate so Rune can replace the window later without touching anything else.

**What goes in the window**

- **Lurad's own design system, built on UIArc, for every panel, button and form (see Lurad's look below).**
- **Monaco** (the editor inside VS Code) for code, with diff view for every agent edit before it is applied.
- **xterm.js** for the terminal; its shell runs inside the student's lab, never on the laptop.
- **Panels:** chat, file tree, editor and diff, terminal, lab status (targets, scope, timer), task checklist, and a replay timeline drawn from the session log.
- **Modes the student can see:** Learn (hints and gaps to fill), Build (agent edits with approval), Exam (agent off or explain-only, set by the teacher).

**Lurad's look, built on UIArc**

UIArc (uiarc.dev) is a React library of animated components and blocks: 124 components and 22 blocks free, 268 components and 137 blocks with Arc Pro. Its shadcn-style command copies each component's source into your repo, it styles with CSS modules and shared tokens for colour, radius, type and motion, and its install guide covers Vite as well as Next.js, so it runs in Electron's renderer through electron-vite. Lurad uses it everywhere, but never as it ships.

- Every Arc component lands in packages/ui/arc as copied source, and no screen imports from there. Screens import only Lurad components from packages/ui, each one wrapping and combining Arc parts with Lurad's tokens, variants and behaviour. Your own components sit beside them on the same tokens.
- One Lurad token set replaces Arc's defaults: a dark-first palette drawn from the wordmark (a white mark on deep ink), one signal colour that means the agent is acting, a monospaced face for code and terminals, and a text face with Arabic as well as Latin letters, so the Arabic interface later is a switch, not a rebuild.
- Motion carries meaning, never decoration: thinking, running a tool, waiting for approval and finished each have their own movement, and Arc's reduced-motion handling stays on.
- Lurad's signature screens are compositions no other app has: the lab console (terminal, scope and timer together), the approval card for agent actions, the replay timeline and the exercise board, each assembled from several Arc blocks.
- Rules for the coding agent, written into LURAD.md: no Arc default token values anywhere (a stylelint rule fails the build), no screen imports from packages/ui/arc, a visual snapshot test for every Lurad component, and a review question on every screen: would someone who knows Arc recognise it as stock?
- Next.js-only pieces (server components, next/image, next/link) are swapped for plain React equivalents, since Electron has no Next.js server.
- Licence: the free core is enough to start. Arc Pro covers one person and Team up to 10, and it allows building a client's app with Pro source inside and handing over the repo. Handing Arc on as a component kit or design system is not allowed, so packages/ui stays private, and a company or agency licence is needed if more than 10 people or the college's own developers will work with Pro components. Read the full licence and ask UIArc for a quote before the college build.

**Hardening (Electron's security checklist)**

- Renderer sandboxed, context isolation on, Node integration off, strict Content Security Policy.
- Electron fuses: runAsNode off, inspect flags off, only load the app from the signed bundle.
- One narrow, typed IPC bridge; the main process checks who sent each message.
- The window talks to the Lurad Host over an authenticated local socket with a per-launch token, the same pattern dsh uses for its Desktop Host.

**Speed tips that make it feel fast**

- Stream tokens and tool output to the UI as they arrive; never wait for a whole turn.
- Render long logs and file trees virtualised (only what is on screen).
- Keep Monaco and xterm.js loaded once and reuse them across tabs.
- Start the Host before the window is shown, so the first prompt is instant.

## Agent engine and loop

Pick: the Lurad Host, a headless Node.js service built on a pinned fork of DeepSeek Harness (MIT), with Lurad's own parts added as plugins. You take the best of Claude Code as design ideas from its public docs, never its code.

Why a dsh fork beats writing a loop from zero: DeepSeek reports its code-agent benchmarks inside dsh and describes its October Flash checkpoint as optimised for it, so the reasoning replay, tool format and compaction already match the model. Everything in dsh is a plugin, so Lurad adds a lab, policy and audit layer without rewriting the core. dsh is a developer preview with breaking changes promised, so you copy it once at a pinned commit and update on purpose, never automatically.

**The loop, step by step**

1. Build the request from the stable prefix plus the conversation (see Context).
2. Send it to the model through the gateway and stream the answer.
3. Run tool calls: read-only tools in parallel, anything that changes files or runs commands one at a time.
4. Before each tool runs, the policy engine decides: deny, ask the student, or allow. Teacher rules sit above student settings and cannot be overridden.
5. Append every request, answer, reasoning block and tool result to the session log, then loop until the model answers with no tool calls, or a turn, time or token cap is hit.
6. Before the agent can say a task is done, a check must pass (tests, flag found, scan matches scope). If it fails, the result goes back to the model.

**Rules taken from Claude Code's and DeepSeek's published work**

- The session log is the only source of truth: every model request can be rebuilt from it. Replay, resume, fork, grading and audit all read it.
- Tool results go back as tool results, never as user messages, and DeepSeek's reasoning is replayed word for word; otherwise DeepSeek's API rejects the request or the model loses its train of thought.
- Keep the tool set and the model fixed inside a session; switching models happens only through a subagent. Both protect the prompt cache.
- Subagents for isolation, not cleverness: a read-only Explorer for searching and a Reviewer for checking, each returning a short summary.
- Typed events the UI can render: turn_start, assistant, reasoning, tool_call, tool_result, approval, compact_boundary, result.

**Lurad plugins on top of dsh**

- `lab`: start, reset and snapshot the student's lab; route every shell to it.
- `policy`: load the teacher's course profile and enforce it.
- `audit`: hash and ship each log entry to the instructor server.
- `teach`: Learn mode that leaves TODO(student) gaps and gives graded hints.
- `scope`: check every target against the exercise scope before a scan runs.

## Model strategy and routing

Pick: one model family, DeepSeek V4.1-Flash, used at different effort levels for different jobs. It is the model DeepSeek tunes for dsh, its weights are MIT, and the same model runs on the API now and on the college's own server later, so nothing in Lurad changes when you move.

**What it is (checked Dec 16, 2026):** 552B-parameter mixture-of-experts, 8B active per token reading and 16B writing, 1M-token context, image input. API name `deepseek-flash`. OpenRouter lists about $0.05 per million input tokens and $0.48 per million output tokens, and DeepSeek charges half that off-peak. V4-Pro was retired on the API on Sep 14, 2026 and now routes to Flash; DeepSeek has given no date for V4.1-Pro.

| Job | Model and setting | Why |
| --- | --- | --- |
| Main agent loop | V4.1-Flash, effort high | Fast and cheap per step; strong on tool use |
| Planning, final review, grading | V4.1-Flash, effort max | Max effort is DeepSeek's main quality knob; swap to V4.1-Pro when it ships |
| Explorer subagent (search, read) | V4.1-Flash, effort low | Search needs speed, not deep thought |
| Inline code completion in the editor | Small local completion model on one GPU, separate from the agent | Instant keystroke completions without calling the big model |
| Offline testing on your PC | Any small open model through Ollama (`ollama launch dsh`) | Works with no internet; much weaker, so use it for plumbing tests only |
| Optional comparison | Claude through the Anthropic API, development only | A quality yardstick; not for the college until legal and cyber-use approval is settled |

**Settings that squeeze out performance**

- Sampling fixed at temperature 1.0 and top_p 0.95, as DeepSeek used for its agent benchmarks; effort is the only knob shown to users.
- The working window is a setting of 256K, 512K or 768K tokens (default 512K, see Context assembly), well under the model's 1M. DeepSeek's own retrieval test drops from 0.82 at 256K to 0.59 at 1M, so check the default against your evals.
- Keep the prompt prefix byte-for-byte stable so the provider's cache hits; cached input costs a small fraction of fresh input.
- Run each prompt change against your 20 lab tasks before it ships, per model.

**The college server (later)**

- NVIDIA's Dynamo recipe serves V4.1-Flash with vLLM on 8 GPUs of H200, B200 or GB200, as two 4-GPU workers, using the `deepseek_v41` reasoning and tool-call parsers. vLLM is the pick because that recipe covers H200; the SGLang recipe there does not.
- One 8-GPU H200 server is the realistic minimum for a class. If the college has less, the fallback is the older V4-Flash (284B), which runs on 4 H200 or B200 GPUs.
- The model gateway hides all of this: the Host calls one internal endpoint, and only the gateway's config changes between API and self-hosted.
- Self-hosted weights have no provider safety filter, so Lurad's policy layer and lab isolation carry that load alone.

## Tools

Pick: a small, sharp toolset that is always loaded, plus typed cyber tools the system can check and log, with everything else hidden behind a search tool. Anthropic found that fewer, mistake-proof tools beat many clever ones, and that hiding rarely used tools cut definition tokens from about 77K to 8.7K while raising accuracy.

| Tool | What it does | Guard rails |
| --- | --- | --- |
| read_file | Reads a file in pages | Absolute paths only; output capped, long files paged |
| edit_file | Replaces one exact piece of text | Fails if the text appears zero or several times, or if the file changed since it was read |
| write_file | Creates or overwrites a file | Must read an existing file first |
| glob / grep | Finds files and text with ripgrep | Results capped; names, not ids |
| bash | Runs a command in the student's lab | Never on the host; long output saved to a file with a preview |
| lsp_diagnostics | Type errors and warnings after each edit | Read-only |
| symbol_map | Outline of functions and classes in a folder | Read-only, from the tree-sitter index |
| run_scan | Runs a named scan profile against a target | Target checked against the exercise scope first; denials logged |
| lab_control | Start, reset or snapshot the lab | Teacher policy decides who may reset |
| submit_flag | Sends a flag to the scoring server | Logged with time and attempt count |
| ask_student | Asks the student a question | Used in Learn mode for hints |
| tasks | Keeps a visible checklist for the turn | None needed |
| subagent | Starts Explorer or Reviewer | Read-only tools only |
| search_tools | Finds and loads rarely used tools and course MCP servers | Only tools the course profile allows |
| web_* (seven tools) | Search, fetch, scrape, crawl, map, extract and research the web (see Mirsad) | Through the Mirsad server only; the course profile picks which web tools and sites are on |

**Rules for every tool**

- Cap every result (about 25K tokens), page the rest, and offer a concise or detailed format.
- Error messages say what to do next, for example "text found 3 times, add more surrounding lines".
- Each tool's README states what the model sees and what it costs in tokens, the "model experience" note dsh uses.
- For long multi-step work, dsh's run_code mode lets the model call tools as a TypeScript API inside the lab; Anthropic measured one workflow dropping from about 150K to 2K tokens this way. Turn it on for advanced courses once the basic tools are stable.

## Mirsad: the local web intelligence engine

Pick: Mirsad (Arabic for a watchtower), one self-hosted service on its own server that gives the agent seven web tools with no paid search API behind them. It runs the six projects you named as working parts, not as inspiration, behind one API whose shapes follow Firecrawl's, so every tool returns the same page record and one tool's output feeds the next.

**The seven tools**

| Tool | What it does | Returns |
| --- | --- | --- |
| web_search(query) | Searches through SearXNG and Mirsad's own index together, then merges and de-duplicates the lists | Ranked results with title, address, snippet, source engines and date |
| web_fetch(url) | Reads one page fast over plain HTTP, and opens it in a browser only when the page needs scripts | The page record: clean Markdown, title, date, language and links |
| web_scrape(url) | The full Firecrawl-style scrape of one page, with chosen formats and an optional CSS selector | Markdown, cleaned HTML, raw HTML, links, metadata, and a screenshot where allowed |
| web_crawl(url, depth) | Follows links from a start page to the given depth within limits (page count, domain, include and exclude patterns) as a background job | A job id, then page records as each one finishes |
| web_map(url) | Lists a site's pages from its sitemaps, feeds and links without reading them | Addresses, with titles where known |
| web_extract(url, schema) | Fills a JSON schema from a page: CSS and XPath rules first, the model only for fields the rules miss | JSON checked against the schema, with the source of each field |
| web_research(query) | Plans sub-questions, searches, reads the best pages, pulls out passages and repeats until the question is covered or the budget runs out | A short report where every claim cites its page, plus the page records |

**What each project does inside Mirsad**

- **SearXNG** is the search front. Mirsad runs it unmodified as its own container with JSON output on and the engine list set by the teacher. A small SearXNG engine plugin also queries Mirsad's own index, so local and web results rank together.
- **Firecrawl** sets the API. Mirsad follows its endpoint and job design (search, scrape, crawl, map, extract, output formats, async crawl jobs with status), so its docs and habits carry over. Its code stays out, because it is AGPL (see the licences below).
- **Crawlee for Python** is the crawl manager. Its request queue, session pool, autoscaling and retry logic drive every fetch, and its storage keeps queues alive across restarts.
- **Scrapy** gives the crawler architecture and its proven parts: the downloader middleware chain (robots.txt, throttling, retries, cache, the address guard), item pipelines (dedupe, extract, chunk, index), request fingerprints, sitemap spiders, and its helper libraries w3lib, Protego and parsel. Scrapy itself runs the large plain-HTTP crawls.
- **Crawl4AI** is the browser lane. When a page needs scripts, its Playwright crawler renders it, its content filters strip menus and adverts, and its Markdown generator makes model-ready text. Its CSS, XPath and model-based extraction strategies power web_extract.
- **Trafilatura** is the main-text extractor. Every page runs through it for the body, title, author, date and language, and its sitemap and feed discovery feeds web_map. Mirsad keeps whichever Markdown, Trafilatura's or Crawl4AI's, scores better for that page.

**How one request flows**

1. Address guard: only http and https, and private, loopback, college and lab addresses are blocked after the name is resolved, so no page can trick Mirsad into reaching the lab or the college network. The course allow and block lists apply here.
2. Cache: a page cache keyed by content, revalidated with ETag and Last-Modified, so a fresh copy is served without fetching again.
3. Fast lane first (Scrapy's downloader over plain HTTP), and the browser lane (Crawl4AI with Playwright) only when the fast result is empty, mostly script or blocked.
4. Good manners: robots.txt obeyed, a rate limit and backoff per site, and an honest user agent that names Lurad. No CAPTCHA solving, faked browser fingerprints or paywall bypass.
5. Extraction: Trafilatura and Crawl4AI each produce Markdown, the better one is kept, and links, metadata and a content hash are added.
6. Pipelines: exact and near-duplicate checks, chunking, then writes to the index, the cache and the audit log.
7. Return: the page record, capped like every tool result, with the full text in a spill file the model can open.

**Shared infrastructure**

- One Python service (FastAPI) in services/mirsad, with a typed TypeScript client in packages/tools, so the Lurad Host calls it like any other tool. The name runs through everything: mirsad.toml, MIRSAD_ environment variables, mirsad- container names and the /mirsad/v1 API.
- PostgreSQL holds jobs, the page index (full-text search) and the fetch log; a disk store holds raw pages and screenshots; Crawlee's storage holds the queues.
- web_research calls DeepSeek Flash through the Lurad gateway and uses the same discard-old-tool-output rule as the main agent.
- No paid search API or key anywhere. SearXNG reads public engines' result pages for free, but some engines' terms forbid automated use and may block the college's address, so the teacher picks the engine list. A safe start is open sources (Wikipedia, arXiv, GitHub, Stack Exchange) plus Mirsad's own index.

**Safety for students and the college**

- Everything a page says is data. Mirsad strips hidden text and comments, marks every page record as untrusted, and the Host shows it to the model inside a quoted block. A page that tries to give the agent orders is flagged in the log.
- Web tools never reach lab targets; lab work goes only through the lab tools and the scope proxy.
- The course profile turns each web tool on or off, sets the allow and block lists and the page and depth limits, and turns the web off in Exam mode.
- Every search, fetch and crawl is logged with the student, exercise and time.
- Offline mode: with no internet, Mirsad answers from its own index. While online it can crawl the reference sites a teacher picks (for example OWASP, MITRE ATT&CK and tool documentation) ahead of the course, so the same tools still work in an air-gapped lab.

**Mirsad's licences and how Lurad stays compliant**

| Project | Licence | How Mirsad uses it | What compliance needs |
| --- | --- | --- | --- |
| SearXNG | AGPL-3.0 | Runs unmodified in its own container, called only over HTTP | Ship its licence and a link to its source; if you ever change it, offer your changed source to the people who use it |
| Firecrawl | AGPL-3.0 (open core) | API and job design only, no code copied | Nothing while no code is copied; copying or running its code brings the same duties as SearXNG |
| Crawl4AI | Apache-2.0 plus an attribution rule | Library inside Mirsad | Keep its notice, and show its badge or the line "This project uses Crawl4AI for web data extraction" in Lurad's About screen and docs |
| Crawlee for Python | Apache-2.0 | Library | Keep its notice |
| Scrapy | BSD-3-Clause | Library, and the large crawls | Keep its notice |
| Trafilatura | Apache-2.0 | Library | Keep its notice |
| Playwright | Apache-2.0 | The browser under Crawl4AI | Keep its notice |

The AGPL's network rule says that people who use a changed AGPL program over a network must be able to get its source. Keeping SearXNG unmodified and in its own container, and reimplementing Firecrawl's API rather than copying it, keeps Lurad's own code free of AGPL duties. Put every notice in one third-party licences file that ships with the app, and have a lawyer confirm the plan before Lurad is sold.

## Context assembly and codebase indexing

Pick: a fixed request order that keeps the cached prefix stable, plus agentic search with a light symbol map instead of a vector database. Claude Code started with vector search over code and replaced it with grep because the agent found things better and no index went stale.

**Request order, most stable first**

1. System prompt for the model, in named sections, and the tool definitions. Fixed for the whole session.
2. Course policy written by the teacher.
3. Instruction files from global to nearest folder, AGENTS.md then LURAD.md at each level (see Memory): how to build, test and lint, and known traps, under about 200 lines.
4. Short descriptions of the course skills (recon checklist, report template, CTF workflow); the full skill loads only when used.
5. The conversation. Facts that change (time, lab state, scope changes, new files) are appended as short reminder messages, never edited into the prefix.

**Codebase indexing**

- ripgrep for text and glob for names, run on demand.
- A tree-sitter symbol map (functions, classes, imports per file), rebuilt incrementally when files change, so the model can see a repo's shape in a few hundred tokens.
- The language server for go-to-definition and errors after each edit.
- Course material (PDFs, slides, write-ups) in a small full-text index (SQLite FTS5) inside the Host, searched by a tool. This is the one place a search index pays off, because the material does not change mid-lab.

**Keeping long sessions sharp (lossless context compression)**

The working window is a slider with three stops: 256K, 512K and 768K tokens, with 512K as the default. The teacher sets the ceiling in the course profile, and the student can move the slider below it. Compression starts at about 80% of the chosen window.

| Window | Compression starts near | Good for |
| --- | --- | --- |
| 256K | 205K tokens | Exams and short labs, where recall matters most |
| 512K (default) | 410K tokens | Most labs and coding work |
| 768K | 614K tokens | Long investigations with many large tool outputs |

- Step 1 drops old tool outputs from the model's view, oldest first. Each one leaves a one-line stub with the tool, its arguments, a file path, the size and a hash, and a tool call is never split from its result. DeepSeek's V3.2 paper tested this at 80% of the window on BrowseComp: discarding all old tool history scored 67.6, summarising scored 60.2 and doing nothing scored 51.4.
- Step 2 runs only if the context is still above the line: it summarises the oldest span of conversation into a dated note. The student's own messages, decisions and flags found stay word for word.
- The newest part of the conversation always stays word for word.
- Lossless means nothing is thrown away, only moved out of view. Every full output and every compressed span stays in the session log and in spill files, and a read_spill(id) tool brings any of it back on request. Large outputs go straight to a spill file with a short preview, so the model can grep them later.
- Tell the model the harness compresses, so it does not rush to finish early.
- 768K is 1.5 times 512K, so the stops are steps of 256K rather than powers of two. The next power of two is 1M, the model's maximum, which could become a fourth stop.
- Recall falls as the window grows (DeepSeek's retrieval test: 0.82 at 256K, 0.59 at 1M), so run the 20-task eval at each stop before you lock the default.

## Memory

Pick: small plain-text files the model reads at the start, with the session log as the full record. Anthropic's memory research found a small injected index, one writer per file and no copies of what the agent can read from the environment work best.

| Memory | Who writes it | What it holds | Loaded when |
| --- | --- | --- | --- |
| Course policy | Teacher | Allowed tools, scope, autonomy, exam rules | Every session, cannot be overridden |
| LURAD.md | Student and agent | Build, test and run commands, project traps | Every session in that project |
| AGENTS.md | Project team or other coding tools (shared open standard) | Build, test and style rules that many coding agents read | Every session in that project, read before LURAD.md |
| Student notes | Agent, student can edit | What the student has learned, weak spots, preferred hints, under 200 lines | Every session for that student |
| Lab progress file | Agent | Steps done, findings, flags found, in a JSON list where only "passed" may change | When the lab resumes |
| Session log | The Host only | Every request, answer, reasoning and tool result | Never loaded whole; searched and replayed |

**Instruction files: LURAD.md first, then AGENTS.md**

Lurad reads two instruction files: LURAD.md, its own, and AGENTS.md, the open standard that Codex and many other coding agents share. One rule applies the same way everywhere:

1. If both files exist at a level, both load and LURAD.md wins wherever they disagree. If only AGENTS.md exists, Lurad follows it. If only LURAD.md exists, Lurad follows that.
2. Levels load from widest to nearest: global (the student's ~/.lurad folder), then the repo root, then each folder down to the one being worked in. A nearer folder wins over a wider one, the same way Codex merges its AGENTS.md files.
3. Within each level AGENTS.md goes into the prompt first and LURAD.md after it, so the stronger file always speaks last. The combined files share one size cap (32 KiB to start, Codex's default), and Lurad warns when it cuts anything.
4. The teacher's course policy sits above every file and is enforced by the system, so a file that asks for a tool, target or site the policy forbids is ignored and the attempt is logged.
5. Lurad writes only to LURAD.md and never edits AGENTS.md unless the student asks, because other tools share that file.
6. Files found inside a lab target, a download or a web page never count as instruction files, whatever they are called.

- Long labs follow Anthropic's long-running harness pattern: the first session writes the progress file and a first git commit; later sessions pick up one step each.
- Nothing a target machine says is written to memory as a rule. Banners and files on targets may carry planted instructions.

## Sandboxed student labs

Pick: every student gets their own attack box as a Firecracker microVM and their own targets as full virtual machines, on a private network that only reaches what the exercise allows. The agent and the student both run hostile tools against hostile machines, so the isolation must come from hardware virtualisation, not from the prompt.

**Pieces**

- **Attack box:** a Linux microVM per student with the course's tools preinstalled. Firecracker's latest release is v1.17.0 (Sep 10, 2026); keep it patched, since its jailer had a host file overwrite bug fixed this year (CVE-2026-1386).
- **Targets:** Linux targets as microVMs; Windows and Active Directory targets as full KVM virtual machines managed by libvirt, because Windows does not run in a microVM.
- **Network:** a separate bridge per student and exercise, no traffic between students, internet off. An egress proxy and nftables firewall enforce the exercise's scope file (allowed addresses and ports) and allow the model endpoint only from the Host, never from the lab.
- **Lab Controller:** a small service on the lab server that creates, snapshots, resets and deletes labs through Firecracker's and libvirt's APIs, with fixed CPU, memory and disk per student.
- **Terminal:** the xterm.js terminal and every agent bash call attach to a shell inside the attack box over an authenticated stream. Nothing runs on the student's laptop.
- **Undo:** a git checkpoint per task inside the workspace and a VM snapshot per exercise, so even changes made through the shell can be rewound.
- **Credentials:** API keys and teacher secrets never enter the lab.

**While you build on your PC:** the same Lab Controller interface backed by Docker containers on a private Docker network. It is weaker isolation, fine for development with your own test targets, and lets you build everything else before the college servers exist. Swap the backend to Firecracker on a Linux server in phase 4.

## Teacher controls

Pick: an Instructor Server that owns course policy, the audit record and grading, modelled on Claude Code's managed settings: a policy layer students cannot override, where the strictest rule wins.

- **Course profiles:** per course and exercise, which tools are on, which model and effort, how much the agent may do on its own (suggest only, edit with approval, or act within scope), the scope file and the web allowlist.
- **Modes:** Learn (agent explains, leaves gaps, gives hints in steps), Build (agent edits with approval), Exam (agent off or explain-only, web blocked, clipboard limits optional).
- **Limits:** tokens, time and number of running VMs per student, so one student cannot slow the class.
- **Live view:** the teacher can watch any student's chat, terminal and lab in real time, read-only.
- **Replay:** a timeline of each session with student actions and agent actions marked apart, rebuilt from the log.
- **Grading:** CTFd (Apache-2.0, self-hosted) for flags and scores; a Reviewer agent drafts feedback against the exercise criteria, and the teacher approves it. Anthropic found an untuned model is a poor grader, so tune the Reviewer against the teacher's own grades.
- **Curriculum tags:** exercises tagged to NICE Framework work roles, so the college can report skills covered.

## Security and audit logging

Pick: enforce safety in the environment (VMs, firewalls, policy engine) and record everything in a tamper-evident log the student cannot write to. dsh's own safety notice says it "has not undergone a security audit and must not be treated as secure", so Lurad never relies on the harness alone.

**Audit log**

- Every log entry (prompt, model answer, reasoning, tool call, approval decision, command, file change, network attempt) carries the student, exercise, time, who acted (student or agent) and the hash of the entry before it. Changing or deleting one entry breaks the chain.
- The Host writes the log locally in SQLite and streams it to PostgreSQL on the Instructor Server, which students cannot reach for writing.
- The lab adds its own records below the agent: a full terminal recording, process starts and network flows, because commands run inside a shell are invisible to the agent's own log.

**Security rules**

- Turn off dsh's session-log upload, plugin inventory and anonymous ID header before any use; on DeepSeek's API they are on by default. Remove that code path entirely in the Lurad fork.
- Treat everything the agent reads from a target (banners, files, web pages) as possibly hostile. Show approvals for any action outside the scope, and return denials to the agent with a reason.
- Use approval prompts sparingly: Anthropic found users approve 93% of prompts, so the VM and firewall do the real protecting.
- Sign the app and updates; the Host only accepts the signed window.
- Student data, prompts and logs stay on college servers; Jordan's Personal Data Protection Law (No. 24 of 2023) applies to them.

**Licensing hygiene**

- Keep dsh's MIT copyright notice; keep Anthropic's Apache-2.0 notice if you reuse sandbox-runtime.
- Never copy Claude Code's code, and keep the leaked March 2026 source out of the team's hands, so Lurad stays a clean-room build. Read only its public docs.

## Offline deployment at the college

Pick: Lurad runs entirely on the college network, with four server roles and the desktop app on each student machine. Nothing needs the internet once installed; Mirsad is the only part that may reach it, through the college's proxy, and it falls back to its own index when it cannot.

| Server | Runs | Minimum to plan for |
| --- | --- | --- |
| Model server | vLLM serving V4.1-Flash, plus the small completion model | One 8-GPU H200, B200 or GB200 server (NVIDIA's recipe; 512 GiB host memory per worker listed) |
| Lab server(s) | Lab Controller, Firecracker microVMs, KVM targets, egress proxy | Linux with hardware virtualisation; size by class (CPU and RAM per student times class size) |
| Instructor server | Lurad Host instances for thin clients (optional), PostgreSQL audit store, CTFd, update and package mirror | One ordinary server with redundant disks |
| Mirsad server | SearXNG, the Mirsad service with its crawlers and browser pool, PostgreSQL index, page cache | One server with plenty of RAM for headless browsers and fast disk for the cache; the only machine allowed out through the college proxy |

- Models load from local disk with the Hugging Face hub set to offline mode; no telemetry anywhere.
- Updates come as signed packages from the college's own update server; dependencies are vendored or served from a local npm mirror.
- The Host can run on each student laptop (faster to build) or on the Instructor Server with the laptop as a thin window (stronger control). Start with the laptop; move to the server if the college wants nothing running on student machines.
- If the college has no GPU server at first, the gateway can point to the DeepSeek API, but only if their rules allow prompts and code to leave the country. Ask before assuming.

## Repo layout

Pick: one TypeScript monorepo with pnpm workspaces and Turborepo, so the window, the Host and the servers share types and build together. The model server and VM images are config, not code.

```
lurad/
  apps/
    desktop/            Electron main process and window (your components, Monaco, xterm.js)
    instructor-web/     Teacher dashboard: profiles, live view, replay, grading
  services/
    host/               Lurad Host: the agent loop, built on vendor/dsh
    gateway/            Model gateway: DeepSeek API, self-hosted vLLM, optional Claude
    lab-controller/     Creates, snapshots and resets labs (Docker backend now, Firecracker later)
    instructor-api/     Policy, audit store, scoring bridge to CTFd
    mirsad/             Mirsad web engine (Python): API, frontier, lanes, extractors, pipelines, index
      searxng/          SearXNG settings and the Mirsad index engine plugin (SearXNG itself stays unmodified)
      mirsad.toml       Engine list, limits, allow and block lists, cache rules
  packages/
    ui/                 Your component library
    protocol/           Shared event and RPC types between window, Host and servers
    plugins/            Lurad plugins: lab, policy, audit, teach, scope
    tools/              Tool definitions and their "model experience" notes
    prompts/            System prompt sections per model, versioned
  vendor/
    dsh/                DeepSeek Harness at one pinned commit, telemetry removed
  labs/
    images/             Attack box and target images
    exercises/          One folder per exercise: scope file, tasks, checks, skill files
  evals/                Your 20+ lab tasks with pass/fail checks, and the runner
  deploy/               vLLM, server and update-server configs
  docs/                 LURAD.md template, course author guide
```

## Build phases

Six phases take Lurad from your PC to a pilot class; each ends with a gate you can test. Durations are rough guesses for one focused builder and will change with the college's answers.

1. **Setup and trial (week 1).** Install the tools, run dsh as it is with a DeepSeek key, create the repo and vendor dsh. Gate: you can explain dsh's loop, tools and approvals from using them.
2. **Skeleton, "hello lab" (weeks 2 to 3).** Electron window with Lurad's UIArc-based components, Lurad Host on the dsh fork, gateway to the DeepSeek API, Lab Controller with a Docker backend, terminal inside the container. Gate: the agent runs a scan inside the lab and the result streams into the window.
3. **Agent quality (weeks 4 to 7).** The toolset, context order, the compression slider, LURAD.md and AGENTS.md loading, the scope check, Learn mode and the 20-task eval runner. Gate: Lurad beats plain dsh on your own 20 lab tasks, run three times each.
4. **Mirsad web engine (weeks 8 to 10, beside the teacher side).** SearXNG container, Crawlee's queue with Scrapy's fast lane and Crawl4AI's browser lane, Trafilatura extraction, the address guard and the seven web tools. Gate: web_research answers 10 set questions with correct citations, and the guard blocks every lab and college address on a test list.
5. **Teacher side (weeks 8 to 11).** Instructor server with course profiles, exam mode, hash-chained audit store, live view, replay and CTFd. Gate: a teacher runs a mock class of three students and can replay every action.
6. **Real labs and college install (after the college answers).** Firecracker and KVM labs on a Linux server, per-student networks and scope proxy, vLLM serving V4.1-Flash offline, signed updates. Gate: an outside security review of the lab, then a pilot with one class.

After the pilot: Arabic interface and course material, a Rune window if it has shipped a stable release by then, and tuning prompts (or fine-tuning the open weights) on the college's own tasks.

## Facts not yet confirmed

These points rest on the earlier research doc or on my reasoning, not on a page I opened today.

- The exact dsh setting that turns off session-log upload: neither its README nor its safety notice names it. Find it in its wire-extensions docs before first use.
- DeepSeek's own API prices: its price table is an image I couldn't read, so the figures above are OpenRouter's listing.
- GPU memory for V4.1-Flash: the earlier research said about 614 GB; NVIDIA's recipe gives the GPU count only.
- V4-Flash fitting on 4 H200 or B200 GPUs, the 256K working-range retrieval scores, sampling and effort settings, and Anthropic's tool and approval figures all come from the earlier research doc and were not re-opened today.
- When V4.1-Pro ships: DeepSeek has given no date.
- Phase durations are estimates, not measurements.
  - Licences for Firecrawl, Crawlee, Scrapy, Trafilatura and Playwright come from a comparison listing; SearXNG's and Crawl4AI's I read on their own pages. Check each LICENSE file before release.
  - UIArc's full licence text and its prices: I read its licensing summary, not the licence itself.
  - Whether the college allows SearXNG's general engines (Google, Bing and the like) from its address.
  - How cleanly Crawlee's queue wraps Crawl4AI's own browser handling: build a small test in the first days of the Mirsad phase.

> Conversion note: in the PDF the last four bullets above are indented one level under "Phase durations…"; the indentation is kept as printed.

## Sources

Opened on Dec 16, 2026 unless the earlier research doc is named.

- [Harness research and proposed architecture (the earlier research doc, written before the product was named Lurad](https://claude.ai/artifact/LdYcYeRXG7zQwATqgJehkK), with its own sources)
- [DeepSeek V4.1-Flash release note](https://api-docs.deepseek.com/news/news260910)
- [V4-Pro retirement and V4.1-Flash specs, The Next Web](https://thenextweb.com/news/deepseek-v4-1-flash-launch-v4-pro-retired-price-cut)
- [DeepSeek V4.1-Flash on OpenRouter](https://openrouter.ai/deepseek/deepseek-v4.1-flash)
- [DeepSeek Harness README](https://raw.githubusercontent.com/deepseek-ai/deepseek-harness/HEAD/README.md) and [safety notice](https://raw.githubusercontent.com/deepseek-ai/deepseek-harness/HEAD/SAFETY.md)
- [Ollama integration for DeepSeek Harness](https://docs.ollama.com/integrations/deepseek-harness)
- [NVIDIA Dynamo recipe for V4.1-Flash](https://docs.nvidia.com/dynamo/recipes/deepseek-v4-1-flash)
- [Electron releases](https://releases.electronjs.org/)
- [Firecracker releases](https://www.github.com/firecracker-microvm/firecracker/releases) and [AWS bulletin for CVE-2026-1386](https://aws.amazon.com/security/security-bulletins/2026-003-AWS/)
- [Rune changelog](https://raw.githubusercontent.com/anomalyco/rune/dev/CHANGELOG.md)
- [DeepSeek-V3.2 paper, section 4.4 on context management](https://arxiv.org/html/2512.02556v1)
- [Codex guide to AGENTS.md](https://learn.chatgpt.com/docs/agent-configuration/agents-md)
- [UIArc](https://uiarc.dev/), its [docs](https://uiarc.dev/docs/introduction) and [licensing summary](https://uiarc.dev/licensing)
- [SearXNG on GitHub](https://github.com/searxng/searxng)
- [Crawl4AI on PyPI](https://pypi.org/project/Crawl4AI/)
- [Firecrawl self-hosting guide](https://docs.firecrawl.dev/contributing/self-host.md)
- [Open-source web scraping tools by licence, Geekflare](https://geekflare.com/open-source/web-scraping-tools/)
