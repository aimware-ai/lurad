# Third-party notices

Lurad is proprietary software of Aimware Labs (see [LICENSE](LICENSE)). It uses the
third-party components below under their own licences. Every dependency is added here when it
enters the repo, after its LICENSE file has been read. This file ships with the app.

Each licence's full text is in the component's own package (`node_modules/<name>/LICENSE*` or
the Python package's `licenses/` folder) and at the source address given.

## Shipped with the app

| Component                                                    | Version                                           | Licence                                    | Copyright                                                                                                                | Source                                          |
| ------------------------------------------------------------ | ------------------------------------------------- | ------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------ | ----------------------------------------------- |
| DeepSeek Harness (`vendor/dsh`)                              | 0.3.0-rc.3, commit `d87fa15`                      | MIT                                        | Copyright (c) 2026 DeepSeek                                                                                              | https://github.com/deepseek-ai/deepseek-harness |
| ws (Lurad Host)                                              | 8.23.2                                            | MIT                                        | Copyright (c) 2011 Einar Otto Stangvik, (c) 2013 Arnout Kazemier and contributors, (c) 2016 Luigi Pinca and contributors | https://github.com/websockets/ws                |
| ssh2 (Lurad Host)                                            | 1.17.0                                            | MIT                                        | Copyright Brian White                                                                                                    | https://github.com/mscdex/ssh2                  |
| asn1 (via ssh2)                                              | 0.2.6                                             | MIT                                        | Copyright (c) 2011 Mark Cavage                                                                                           | https://github.com/joyent/node-asn1             |
| safer-buffer (via ssh2)                                      | 2.1.2                                             | MIT                                        | Copyright (c) 2018 Nikita Skovoroda                                                                                      | https://github.com/ChALkeR/safer-buffer         |
| bcrypt-pbkdf (via ssh2)                                      | 1.0.2                                             | BSD-3-Clause and ISC                       | Copyright 1997 Niels Provos; Copyright (c) 2013 Ted Unangst; Copyright 2016 Joyent, Inc.                                 | https://github.com/joyent/node-bcrypt-pbkdf     |
| tweetnacl (via ssh2)                                         | 0.14.5                                            | Unlicense (public domain)                  | None claimed                                                                                                             | https://github.com/dchest/tweetnacl-js          |
| UIArc free core (`packages/ui/arc`, copied and changed)      | fetched 2026-12-17                                | MIT                                        | Copyright (c) 2026 Elia Kuratli                                                                                          | https://uiarc.dev                               |
| Electron (the desktop app's runtime)                         | 45.7.0                                            | MIT                                        | Copyright (c) Electron contributors; Copyright (c) 2013-2020 GitHub Inc.                                                 | https://github.com/electron/electron            |
| React, React DOM, scheduler                                  | 19.3.1, 19.3.1, 0.28.0                            | MIT                                        | Copyright (c) Meta Platforms, Inc. and affiliates.                                                                       | https://github.com/facebook/react               |
| motion, framer-motion, motion-dom, motion-utils              | 15.0.3, 15.0.3, 15.0.3, 15.0.0                    | MIT                                        | Copyright (c) 2018 Framer B.V.; Copyright (c) 2024 Motion B.V.                                                           | https://github.com/motiondivision/motion        |
| Radix UI Tooltip and its `@radix-ui/*` parts                 | react-tooltip 1.4.4 (others per `pnpm-lock.yaml`) | MIT                                        | Copyright (c) 2022 WorkOS                                                                                                | https://github.com/radix-ui/primitives          |
| Floating UI (`core`, `dom`, `react-dom`, `utils`, via Radix) | 1.8.0, 1.8.0, 2.1.9, 0.2.12                       | MIT                                        | Copyright (c) 2021-present Floating UI contributors                                                                      | https://github.com/floating-ui/floating-ui      |
| lucide-react                                                 | 1.91.0                                            | ISC; icons derived from Feather are MIT    | Copyright (c) 2026 Lucide Icons and Contributors; Feather icons Copyright (c) 2013-present Cole Bemis                    | https://github.com/lucide-icons/lucide          |
| xterm.js (`@xterm/xterm`, `@xterm/addon-fit`)                | 6.0.0, 0.11.0                                     | MIT                                        | Copyright (c) 2017-2019, The xterm.js authors                                                                            | https://github.com/xtermjs/xterm.js             |
| IBM Plex Mono (`@fontsource/ibm-plex-mono`)                  | 5.3.2                                             | OFL-1.1 (font); MIT (Fontsource packaging) | Copyright 2017 IBM Corp.                                                                                                 | https://github.com/IBM/plex                     |
| IBM Plex Sans Arabic (`@fontsource/ibm-plex-sans-arabic`)    | 5.3.1                                             | OFL-1.1 (font); MIT (Fontsource packaging) | Copyright 2019 IBM Corp.                                                                                                 | https://github.com/IBM/plex                     |

DeepSeek Harness is vendored and modified (`vendor/dsh/LURAD-FORK.md`). Its licence is kept
unchanged in `vendor/dsh/LICENSE`. Its own third-party notices, covering the packages it
bundles, are kept in `vendor/dsh/THIRD_PARTY_NOTICES.md`; its npm dependencies are pinned in
`vendor/dsh/pnpm-lock.yaml`. `ws` is also used by the desktop app's main process.

Electron's binary bundles Chromium, Node.js and their third-party components; their notices ship
with it (`LICENSES.chromium.html` and `LICENSE` beside the executable) and stay in every
packaged build. The two IBM Plex fonts are under the SIL Open Font License 1.1; the licence
text ships in each Fontsource package and must ship with the app. UIArc's MIT notice is kept in
every copied file and in `packages/ui/arc/LICENSE`.

ssh2's optional native speed-ups (`cpu-features` 0.0.10 and `buildcheck` 0.0.7, MIT, Copyright
Brian White; `nan` 2.30.0, MIT) are installed but their builds are denied in
`pnpm-workspace.yaml`, so ssh2 runs on its pure JavaScript code and they are not shipped.

### Mirsad service (Python, `services/mirsad`)

Mirsad runs as a local Python service bundled with the app. Its runtime dependencies and their
transitive dependencies (confirmed with `uv tree`) are listed below; exact versions are pinned
in `services/mirsad/pyproject.toml` and locked in `uv.lock`.

| Component                        | Version | Licence      | Copyright                                                                     | Source                                                 |
| -------------------------------- | ------- | ------------ | ----------------------------------------------------------------------------- | ------------------------------------------------------ |
| FastAPI                          | 0.168.3 | MIT          | Copyright (c) 2018 Sebastián Ramírez                                          | https://github.com/fastapi/fastapi                     |
| Uvicorn                          | 0.58.0  | BSD-3-Clause | Copyright © 2017-present Encode OSS Ltd                                       | https://github.com/encode/uvicorn                      |
| Starlette (via FastAPI)          | 1.11.2  | BSD-3-Clause | Copyright © 2018 Encode OSS Ltd                                               | https://github.com/encode/starlette                    |
| Pydantic (via FastAPI)           | 2.14.4  | MIT          | Copyright (c) 2017-present Pydantic Services Inc. and individual contributors | https://github.com/pydantic/pydantic                   |
| pydantic-core (via Pydantic)     | 2.50.5  | MIT          | Copyright (c) 2022 Samuel Colvin                                              | https://github.com/pydantic/pydantic-core              |
| annotated-types (via Pydantic)   | 0.8.0   | MIT          | Copyright (c) 2022 the contributors                                           | https://github.com/annotated-types/annotated-types     |
| typing-inspection (via Pydantic) | 0.4.5   | MIT          | Copyright (c) Pydantic Services Inc. 2025 to present                          | https://github.com/pydantic/typing-inspection          |
| annotated-doc (via FastAPI)      | 0.0.7   | MIT          | Copyright (c) 2025 Sebastián Ramírez                                          | https://github.com/fastapi/annotated-doc               |
| opentelemetry-api (via FastAPI)  | 1.46.2  | Apache-2.0   | Copyright The OpenTelemetry Authors                                           | https://github.com/open-telemetry/opentelemetry-python |
| anyio (via Starlette)            | 4.16.0  | MIT          | Copyright (c) 2018 Alex Grönholm                                              | https://github.com/agronholm/anyio                     |
| idna (via anyio)                 | 3.22    | BSD-3-Clause | Copyright (c) 2013-2026 Kim Davies and contributors                           | https://github.com/kjd/idna                            |
| click (via Uvicorn)              | 8.5.1   | BSD-3-Clause | Copyright 2014 Pallets                                                        | https://github.com/pallets/click                       |
| h11 (via Uvicorn)                | 0.16.0  | MIT          | Copyright (c) 2016 Nathaniel J. Smith and other contributors                  | https://github.com/python-hyper/h11                    |
| typing-extensions (shared)       | 4.16.0  | PSF-2.0      | Copyright (c) Python Software Foundation                                      | https://github.com/python/typing_extensions            |

## Lab images (built locally from `labs/images`, not distributed)

These run inside student labs as separate programs; Lurad does not link them. The images are
built from public sources on the machine that runs the labs. If built images are ever given to
anyone else, they must carry these licences, and the GPL components need a source offer (Debian
publishes the sources of its packages).

| Component                                             | Version                          | Licence                                                                                                                              | Copyright                                                             | Source                                    |
| ----------------------------------------------------- | -------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------ | --------------------------------------------------------------------- | ----------------------------------------- |
| Node.js official image (`node:24.24.0-bookworm-slim`) | 24.24.0, digest `115c0283…`      | MIT (Node.js); Debian packages per their own licences                                                                                | Copyright Node.js contributors                                        | https://github.com/nodejs/docker-node     |
| ripgrep                                               | 16.0.0                           | MIT or Unlicense                                                                                                                     | Copyright (c) 2015 Andrew Gallant                                     | https://github.com/BurntSushi/ripgrep     |
| Nmap (Debian package)                                 | 7.93+dfsg1-1                     | nmap-GPL-2 (GPLv2 with Nmap's terms)                                                                                                 | Copyright 1996-2017 Insecure.Com LLC                                  | https://packages.debian.org/bookworm/nmap |
| OpenSSH server (Debian package)                       | 1:9.2p1-2+deb12u10               | OpenSSH licence (BSD-style)                                                                                                          | Copyright Tatu Ylonen, Theo de Raadt, Markus Friedl and others        | https://www.openssh.com                   |
| curl, git, netcat-openbsd, iproute2, procps, less     | Debian 12 packages at build time | curl: curl licence; git: GPL-2.0; netcat-openbsd: BSD-3-Clause; iproute2: GPL-2.0; procps: LGPL-2.1+; less: GPL-3.0+ or Less licence | Their authors (see `/usr/share/doc/<package>/copyright` in the image) | https://packages.debian.org/bookworm/     |

## Development and build tools (not shipped)

| Component                                                                                        | Version                           | Licence      | Copyright                                                                                              | Source                                                 |
| ------------------------------------------------------------------------------------------------ | --------------------------------- | ------------ | ------------------------------------------------------------------------------------------------------ | ------------------------------------------------------ |
| Turborepo (`turbo`)                                                                              | 2.11.14                           | MIT          | Copyright (c) 2026 Vercel, Inc                                                                         | https://github.com/vercel/turborepo                    |
| TypeScript                                                                                       | 6.0.3                             | Apache-2.0   | Microsoft Corporation                                                                                  | https://github.com/microsoft/TypeScript                |
| ESLint (`eslint`, `@eslint/js`)                                                                  | 10.17.0, 10.0.1                   | MIT          | Copyright OpenJS Foundation and other contributors                                                     | https://github.com/eslint/eslint                       |
| typescript-eslint                                                                                | 8.76.0                            | MIT          | Copyright (c) 2019 typescript-eslint and other contributors                                            | https://github.com/typescript-eslint/typescript-eslint |
| globals                                                                                          | 17.15.0                           | MIT          | Copyright (c) Sindre Sorhus                                                                            | https://github.com/sindresorhus/globals                |
| Prettier                                                                                         | 3.10.3                            | MIT          | Copyright © James Long and contributors                                                                | https://github.com/prettier/prettier                   |
| simple-git-hooks                                                                                 | 2.14.0                            | MIT          | Copyright (c) 2021 Mikhail Gorbunov                                                                    | https://github.com/toplenboren/simple-git-hooks        |
| `@types/node` (DefinitelyTyped)                                                                  | 24.19.5                           | MIT          | Copyright (c) Microsoft Corporation                                                                    | https://github.com/DefinitelyTyped/DefinitelyTyped     |
| Vitest                                                                                           | 5.1.2                             | MIT          | Copyright (c) 2021-Present VoidZero Inc. and Vitest contributors                                       | https://github.com/vitest-dev/vitest                   |
| `@types/ws`, `@types/ssh2` (DefinitelyTyped), `@types/node` 18 (via `@types/ssh2`), undici-types | 8.18.2, 1.15.6, 18.19.130, 5.26.5 | MIT          | Copyright (c) Microsoft Corporation                                                                    | https://github.com/DefinitelyTyped/DefinitelyTyped     |
| pytest                                                                                           | 9.2.0                             | MIT          | Copyright (c) 2004 Holger Krekel and others                                                            | https://github.com/pytest-dev/pytest                   |
| Ruff                                                                                             | 0.17.7                            | MIT          | Copyright (c) 2022 Charles Marsh                                                                       | https://github.com/astral-sh/ruff                      |
| HTTPX (Mirsad tests only, via the Starlette test client)                                         | 0.29.0                            | BSD-3-Clause | Copyright © 2019 Encode OSS Ltd                                                                        | https://github.com/encode/httpx                        |
| httpcore (via HTTPX, tests only)                                                                 | 1.0.9                             | BSD-3-Clause | Copyright © 2020 Encode OSS Ltd                                                                        | https://github.com/encode/httpcore                     |
| certifi (via HTTPX, tests only)                                                                  | 2026.11.20                        | MPL-2.0      | Copyright (c) Kenneth Reitz                                                                            | https://github.com/certifi/python-certifi              |
| Hatchling (Python build backend)                                                                 | resolved at build time            | MIT          | Copyright (c) 2021-present Ofek Lev                                                                    | https://github.com/pypa/hatch                          |
| gitleaks (CI and pre-commit only)                                                                | 8.30.1                            | MIT          | Copyright (c) 2019 Zachary Rice                                                                        | https://github.com/gitleaks/gitleaks                   |
| electron-vite                                                                                    | 6.0.0                             | MIT          | Copyright (c) 2022, Alex Wei                                                                           | https://github.com/alex8088/electron-vite              |
| Vite, `@vitejs/plugin-react`                                                                     | 8.4.4, 6.3.1                      | MIT          | Copyright (c) 2019-present, VoidZero Inc. and Vite contributors; Yuxi (Evan) You and Vite contributors | https://github.com/vitejs/vite                         |
| stylelint                                                                                        | 18.2.0                            | MIT          | Copyright (c) 2015 - present Maxime Thirouin, David Clark & Richard Hallows                            | https://github.com/stylelint/stylelint                 |
| Playwright (`@playwright/test`, window tests only)                                               | 1.66.0                            | Apache-2.0   | Copyright (c) Microsoft Corporation                                                                    | https://github.com/microsoft/playwright                |
| `@types/react`, `@types/react-dom` (DefinitelyTyped)                                             | 19.3.4, 19.3.0                    | MIT          | Copyright (c) Microsoft Corporation                                                                    | https://github.com/DefinitelyTyped/DefinitelyTyped     |

Transitive dependencies of the tools above are not shipped. They are listed in
`pnpm-lock.yaml` and `uv.lock`.

## Obligations already known from the blueprint

These components are not in the repo yet. When each one arrives, it moves into a table above
with its version, after its LICENSE file has been read.

| Component                                  | Licence (per blueprint, to verify)          | Duty                                                                                                       |
| ------------------------------------------ | ------------------------------------------- | ---------------------------------------------------------------------------------------------------------- |
| SearXNG                                    | AGPL-3.0                                    | Run unmodified in its own container; ship its licence and a link to its source                             |
| Firecrawl                                  | AGPL-3.0                                    | API and job design only; no code copied or run                                                             |
| Crawl4AI                                   | Apache-2.0 plus attribution                 | Keep its notice and show "This project uses Crawl4AI for web data extraction" in the About screen and docs |
| Crawlee for Python                         | Apache-2.0                                  | Keep its notice                                                                                            |
| Scrapy                                     | BSD-3-Clause                                | Keep its notice                                                                                            |
| Trafilatura                                | Apache-2.0                                  | Keep its notice                                                                                            |
| Playwright (Mirsad, Python)                | Apache-2.0                                  | Keep its notice                                                                                            |
| Arc Pro (only if bought)                   | Arc Pro licence (https://uiarc.dev/license) | Keep its notice; use only inside the Lurad app; never publish `packages/ui` as a kit                       |
| CTFd                                       | Apache-2.0                                  | Keep its notice                                                                                            |
| Anthropic sandbox-runtime (only if reused) | Apache-2.0                                  | Keep its notice                                                                                            |
