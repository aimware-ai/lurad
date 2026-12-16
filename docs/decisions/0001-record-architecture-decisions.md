# 0001. Record architecture decisions

- Status: accepted
- Date: 2026-12-16

## Context

Lurad is built phase by phase, often by agents working in fresh sessions. The blueprint
(`docs/BLUEPRINT.md`) fixes one pick per layer, but many smaller choices (libraries, versions,
internal APIs, workarounds) are made while building. Without a record, a later engineer cannot
tell whether a choice was deliberate, and may undo it or repeat the investigation.

## Options considered

1. No records; rely on commit messages and PR descriptions.
2. A single growing design log.
3. One short decision record per decision, numbered, in `docs/decisions/`.

## Decision

Option 3. Every decision a later engineer would wonder about gets a file
`docs/decisions/NNNN-short-title.md` with: status, date, context, options considered,
decision, consequences. Under one page each. Numbers are never reused. A record that is
replaced is not deleted: its status becomes "superseded by NNNN".

Proposals to change a blueprint pick or a fixed spec are written as a record with status
"proposed", and are acted on only after Moe approves.

## Consequences

- Sessions read the newest records at start (see `LURAD.md`).
- Small cost per decision; in return, choices stay explainable and reversible.
