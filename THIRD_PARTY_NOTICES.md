# Third-party notices

Lurad is proprietary software of Aimware Labs (see [LICENSE](LICENSE)). It uses the
third-party components below under their own licences. Every dependency is added here when it
enters the repo, after its LICENSE file has been read. This file ships with the app.

Each licence's full text is in the component's own package (`node_modules/<name>/LICENSE*` or
the Python package's `licenses/` folder) and at the source address given.

## Shipped with the app

| Component                       | Version                      | Licence                   | Copyright                                                                                                                | Source                                          |
| ------------------------------- | ---------------------------- | ------------------------- | ------------------------------------------------------------------------------------------------------------------------ | ----------------------------------------------- |
| DeepSeek Harness (`vendor/dsh`) | 0.3.0-rc.3, commit `d87fa15` | MIT                       | Copyright (c) 2026 DeepSeek                                                                                              | https://github.com/deepseek-ai/deepseek-harness |
| ws (Lurad Host)                 | 8.23.2                       | MIT                       | Copyright (c) 2011 Einar Otto Stangvik, (c) 2013 Arnout Kazemier and contributors, (c) 2016 Luigi Pinca and contributors | https://github.com/websockets/ws                |
| ssh2 (Lurad Host)               | 1.17.0                       | MIT                       | Copyright Brian White                                                                                                    | https://github.com/mscdex/ssh2                  |
| asn1 (via ssh2)                 | 0.2.6                        | MIT                       | Copyright (c) 2011 Mark Cavage                                                                                           | https://github.com/joyent/node-asn1             |
| safer-buffer (via ssh2)         | 2.1.2                        | MIT                       | Copyright (c) 2018 Nikita Skovoroda                                                                                      | https://github.com/ChALkeR/safer-buffer         |
| bcrypt-pbkdf (via ssh2)         | 1.0.2                        | BSD-3-Clause and ISC      | Copyright 1997 Niels Provos; Copyright (c) 2013 Ted Unangst; Copyright 2016 Joyent, Inc.                                 | https://github.com/joyent/node-bcrypt-pbkdf     |
| tweetnacl (via ssh2)            | 0.14.5                       | Unlicense (public domain) | None claimed                                                                                                             | https://github.com/dchest/tweetnacl-js          |

DeepSeek Harness is vendored and modified (`vendor/dsh/LURAD-FORK.md`). Its licence is kept
unchanged in `vendor/dsh/LICENSE`. Its own third-party notices, covering the packages it
bundles, are kept in `vendor/dsh/THIRD_PARTY_NOTICES.md`; its npm dependencies are pinned in
`vendor/dsh/pnpm-lock.yaml`. Electron, React, Monaco, xterm.js and UIArc arrive in Phase 2.

ssh2's optional native speed-ups (`cpu-features` 0.0.10 and `buildcheck` 0.0.7, MIT, Copyright
Brian White; `nan` 2.30.0, MIT) are installed but their builds are denied in
`pnpm-workspace.yaml`, so ssh2 runs on its pure JavaScript code and they are not shipped.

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

| Component                                                                                        | Version                           | Licence    | Copyright                                                        | Source                                                 |
| ------------------------------------------------------------------------------------------------ | --------------------------------- | ---------- | ---------------------------------------------------------------- | ------------------------------------------------------ |
| Turborepo (`turbo`)                                                                              | 2.11.14                           | MIT        | Copyright (c) 2026 Vercel, Inc                                   | https://github.com/vercel/turborepo                    |
| TypeScript                                                                                       | 6.0.3                             | Apache-2.0 | Microsoft Corporation                                            | https://github.com/microsoft/TypeScript                |
| ESLint (`eslint`, `@eslint/js`)                                                                  | 10.17.0, 10.0.1                   | MIT        | Copyright OpenJS Foundation and other contributors               | https://github.com/eslint/eslint                       |
| typescript-eslint                                                                                | 8.76.0                            | MIT        | Copyright (c) 2019 typescript-eslint and other contributors      | https://github.com/typescript-eslint/typescript-eslint |
| globals                                                                                          | 17.15.0                           | MIT        | Copyright (c) Sindre Sorhus                                      | https://github.com/sindresorhus/globals                |
| Prettier                                                                                         | 3.10.3                            | MIT        | Copyright © James Long and contributors                          | https://github.com/prettier/prettier                   |
| simple-git-hooks                                                                                 | 2.14.0                            | MIT        | Copyright (c) 2021 Mikhail Gorbunov                              | https://github.com/toplenboren/simple-git-hooks        |
| `@types/node` (DefinitelyTyped)                                                                  | 24.19.5                           | MIT        | Copyright (c) Microsoft Corporation                              | https://github.com/DefinitelyTyped/DefinitelyTyped     |
| Vitest                                                                                           | 5.1.2                             | MIT        | Copyright (c) 2021-Present VoidZero Inc. and Vitest contributors | https://github.com/vitest-dev/vitest                   |
| `@types/ws`, `@types/ssh2` (DefinitelyTyped), `@types/node` 18 (via `@types/ssh2`), undici-types | 8.18.2, 1.15.6, 18.19.130, 5.26.5 | MIT        | Copyright (c) Microsoft Corporation                              | https://github.com/DefinitelyTyped/DefinitelyTyped     |
| pytest                                                                                           | 9.2.0                             | MIT        | Copyright (c) 2004 Holger Krekel and others                      | https://github.com/pytest-dev/pytest                   |
| Ruff                                                                                             | 0.17.7                            | MIT        | Copyright (c) 2022 Charles Marsh                                 | https://github.com/astral-sh/ruff                      |
| Hatchling (Python build backend)                                                                 | resolved at build time            | MIT        | Copyright (c) 2021-present Ofek Lev                              | https://github.com/pypa/hatch                          |
| gitleaks (CI and pre-commit only)                                                                | 8.30.1                            | MIT        | Copyright (c) 2019 Zachary Rice                                  | https://github.com/gitleaks/gitleaks                   |

Transitive dependencies of the tools above are not shipped. They are listed in
`pnpm-lock.yaml` and `uv.lock`.

## Obligations already known from the blueprint

These components are not in the repo yet. When each one arrives, it moves into a table above
with its version, after its LICENSE file has been read.

| Component                                  | Licence (per blueprint, to verify)                                       | Duty                                                                                                       |
| ------------------------------------------ | ------------------------------------------------------------------------ | ---------------------------------------------------------------------------------------------------------- |
| SearXNG                                    | AGPL-3.0                                                                 | Run unmodified in its own container; ship its licence and a link to its source                             |
| Firecrawl                                  | AGPL-3.0                                                                 | API and job design only; no code copied or run                                                             |
| Crawl4AI                                   | Apache-2.0 plus attribution                                              | Keep its notice and show "This project uses Crawl4AI for web data extraction" in the About screen and docs |
| Crawlee for Python                         | Apache-2.0                                                               | Keep its notice                                                                                            |
| Scrapy                                     | BSD-3-Clause                                                             | Keep its notice                                                                                            |
| Trafilatura                                | Apache-2.0                                                               | Keep its notice                                                                                            |
| Playwright                                 | Apache-2.0                                                               | Keep its notice                                                                                            |
| UIArc (free core)                          | MIT, Copyright (c) 2026 Elia Kuratli (read at https://uiarc.dev/license) | Keep the MIT notice in every copied file. Arc Pro, if bought: keep its notice; never publish as a kit      |
| CTFd                                       | Apache-2.0                                                               | Keep its notice                                                                                            |
| Anthropic sandbox-runtime (only if reused) | Apache-2.0                                                               | Keep its notice                                                                                            |
