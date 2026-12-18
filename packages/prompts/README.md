# Lurad prompts (`@lurad/prompts`)

Lurad's system-prompt sections: named, versioned, and byte-for-byte stable within a version so the
provider's prompt cache is not invalidated mid-course.

`luradPrompt(model)` returns `{ version, sections }`. Each section has a stable `name`, an `order`
(kept below the instruction-file slot at 50, matching the blueprint's request order — system
prompt, then instruction files, then the conversation), and `text`. Today every model gets the same
base set; `PER_MODEL` holds future per-model overrides.

The Host consumes this package when it builds the dsh overlay for the `lurad` profile: it blanks
dsh's default persona and passes these sections to the `lurad-prompt` plugin
(`@lurad/plugins/prompt`), which registers them with dsh's system-prompt service. The `dsh-baseline`
profile keeps dsh's own persona (decision 0008).

Bump `PROMPT_VERSION` on any text change. See `docs/BLUEPRINT.md` ("Request order") and
`docs/decisions/0008-phase3-evals-and-baseline.md`.
