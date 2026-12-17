# @lurad/ui

Lurad's design system. Screens import only from here (`@lurad/ui` and `@lurad/ui/styles.css`),
never from [`arc/`](arc/README.md), the copied UIArc source these components build on.
Private: never published or handed on as a component kit.

## Tokens

[`src/tokens.css`](src/tokens.css) is dark-first and drawn from the wordmark: white on deep
ink (hue 262). There is one **signal** colour (`--signal`, a cyan-green) that means "the agent
is acting" and is used for nothing else. Text uses IBM Plex Sans Arabic (Arabic and Latin), and
code and terminals use IBM Plex Mono; both are bundled through Fontsource, so nothing is loaded
from the network. Motion tokens carry meaning: `--duration-thinking` (breathing) and
`--duration-running` (a sweep). [`src/base.css`](src/base.css) honours reduced motion.

Two stylelint rules (in [`stylelint/plugin.mjs`](stylelint/plugin.mjs)) run on every style
sheet in the repo:

- `lurad/no-arc-default-tokens` fails if a custom property is set to one of Arc's default
  values. Arc's defaults are kept only as SHA-256 hashes of `name:normalisedValue`
  ([`stylelint/arc-defaults.json`](stylelint/arc-defaults.json)).
- `lurad/no-literal-colors` fails on any hex, colour function or named colour outside
  `tokens.css`.

## Components

| Component     | What it is                                                                                      |
| ------------- | ----------------------------------------------------------------------------------------------- |
| `AgentSignal` | The agent's state as a mark and a word: offline, idle, thinking, running, waiting, done, failed |
| `Button`      | Primary, secondary, ghost, danger, and `signal` for the one action that sets the agent going    |
| `StatusBadge` | A small state label (quiet, busy, good, warn, bad)                                              |
| `Panel`       | A titled region with status and actions                                                         |
| `Split`       | Resizable panes                                                                                 |
| `Notice`      | Info, warning and danger messages                                                               |
| `Composer`    | The message box: Enter sends, Shift+Enter adds a line, Send becomes Stop while the agent works  |
| `Transcript`  | The conversation, following the bottom; `Message`, `Reasoning` and `ToolRun` (live tool runs)   |
| `Terminal`    | xterm.js with Lurad's colours, fitted to its box                                                |

Every component has a visual snapshot: the desktop app's gallery renders each one in its states
and `pnpm test:visual` compares them with recorded baselines.

## Commands

| Task                          | Command                                   |
| ----------------------------- | ----------------------------------------- |
| Stylelint (both rules)        | `pnpm --filter @lurad/ui lint`            |
| Unit tests (rules and tokens) | `pnpm --filter @lurad/ui test`            |
| Fetch or refresh Arc source   | `node scripts/uiarc/fetch.mjs <items...>` |
