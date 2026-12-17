# UIArc source (copied)

This folder holds source copied from the free UIArc core (https://uiarc.dev), MIT licensed,
Copyright (c) 2026 Elia Kuratli ([LICENSE](LICENSE)). Every copied file keeps a header naming
its registry item and the licence. Screens never import from here: they use `@lurad/ui`
(`packages/ui/src`), which wraps these components (an ESLint rule enforces this for `apps/`).

## How it got here

`node scripts/uiarc/fetch.mjs [--force] <items...>` reads `https://uiarc.dev/r/<item>.json`,
follows registry dependencies, writes the files here with the notice header, and records each
file's SHA-256 as fetched in [`items.json`](items.json). Existing files are kept unless
`--force` is given, so Lurad's changes are not overwritten by accident.

Items: alert, badge, button, code-block, copy-button, resizable-panels, scroll-area,
text-shimmer, textarea, tooltip, plus `arc-motion-tokens` (pulled in by the others).

`arc-foundation` (Arc's default token values) is **never copied**. The script hashes its
values into `packages/ui/stylelint/arc-defaults.json`, which the `lurad/no-arc-default-tokens`
stylelint rule uses to fail the build if any of Arc's default values appears as a token.

## Lurad's changes

- **Tokens.** Every value comes from `packages/ui/src/tokens.css` (Lurad's palette, type,
  spacing, radii and motion). `motion-tokens.ts` and `lib/motion-tokens.ts` carry Lurad's
  durations, easings, springs, staggers and blurs instead of Arc's.
- **Code block.** Syntax colours read `--syntax-*` tokens (the dark overrides were removed) and
  both font stacks are `var(--font-mono)`.
- **Type fixes only** for Lurad's `exactOptionalPropertyTypes`: `alert.tsx`, `textarea.tsx`,
  `button.tsx`, `copy-button.tsx`, `resizable-panels.tsx`, `tooltip.tsx` (optional props typed
  `| undefined`, or spread only when set). Behaviour is unchanged.

The files are excluded from ESLint and Prettier so they stay close to upstream and diff cleanly
against a newer fetch. Stylelint still checks them.
