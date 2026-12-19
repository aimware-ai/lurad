# 0013 — Learn mode: the teaching profile and `ask_student`

- Status: accepted
- Date: 2026-12-19
- Phase: 3 (agent quality)

## Context

The blueprint lists a `teach` plugin — "Learn mode that leaves `TODO(student)` gaps and gives
graded hints" — and an `ask_student` tool — "Asks the student a question … used in Learn mode for
hints". Learn mode is the last Phase 3 agent feature. It changes how the agent works: instead of
solving an exercise end to end, it coaches, stops at each decisive step, and can pause to ask the
student a question and wait for their answer.

Two questions had to be settled:

1. **Who turns Learn mode on?** The student, or the course?
2. **How does `ask_student` get the student's answer back to the agent mid-turn**, when the
   model/Host bridge only carries tool requests the Host answers, and the Host↔window protocol only
   streams the agent's work one way (decision 0006)?

## Options

**Who sets Learn mode.** (a) A student toggle in the window. (b) A course/instructor setting, like
the working-window ceiling (decision 0012). (c) Per-exercise in the lab's instruction files.

**How `ask_student` answers.** (a) A non-blocking tool: the agent poses the question, the student's
next chat message is treated as the answer. (b) A blocking tool: the call suspends until the student
answers, exactly as `run_scan` suspends while the Host runs nmap.

## Decision

**Learn mode is a course setting, not a student toggle.** It is read from `LURAD_LEARN_MODE`
(default off) at Host start, carried in `HostConfig.learnMode`, and reported to the window in
`HostState.agent.learnMode` so the window can show that it is on. The pedagogy is the instructor's
choice; a student must not be able to switch it off to make the agent just finish the work. The
window shows a "Learn mode" badge and renders the `ask_student` prompt, but sends no setting. The
seam to let an instructor flip it at runtime later (a `settings.update` field + a `runtime`
setter) is deliberately left for when the instructor surface exists; nothing here forecloses it.
Learn mode takes effect when the agent next starts, like the working window — a running agent keeps
the mode it was launched with.

**`ask_student` is a blocking bridge tool, answered by the window.** It rides in the existing
`lurad-tools` plugin, registered only when that plugin's config says `learnMode: true`; there is no
separate `teach` plugin yet (one bridge, one injection, one independent-tool list — a standalone
`teach` plugin can be split out later without changing behaviour). Like `run_scan`/`submit_flag`/
`read_spill` it is `host: 'independent'` and forwards one request over `lurad-bridge`; the novel
part is only how the Host produces the answer:

1. The model calls `ask_student({ question })`; the plugin forwards it to the Host over the bridge.
2. The Host's tool handler calls a runtime `ask` callback, which mints an ask id, emits
   `{ type: 'ask', ask: { id, question } }` to the window, and returns a promise.
3. The window shows the question with an input; the student answers, sending
   `{ type: 'ask.answer', id, answer }`.
4. The runtime resolves the promise with the answer; the handler returns `{ answer }`, which the
   bridge writes back as the tool result. The model continues with the answer in hand.

The teaching behaviour itself is a system-prompt section (`@lurad/prompts`, order 15, gated by
`learnMode`): do not finish exercises; leave `TODO(student)` gaps; give graded hints; use
`ask_student`; run recon and reversible commands so the method is visible but hold back the
decisive step. Adding it bumps `PROMPT_VERSION`; with Learn mode off the sections are byte-identical
to before, so the provider's prompt cache is untouched for normal labs.

`ask_student` is added to `lurad-lab`'s `independentTools` only in Learn mode, so its guard denies
the name otherwise. The baseline profile (decision 0008) never gets Learn mode.

## Consequences

- The Host↔window protocol gains one Host→window message (`ask`), one retraction (`ask.cancel`,
  sent when a turn is stopped or the lab changes so a stale prompt clears) and one client request
  (`ask.answer`). `parseHostMessage`/`parseClientMessage` and the limits (`HOST_LIMITS.askAnswer`,
  `ASK_QUESTION_MAX`) cover them.
- A pending ask is cancelled when the turn is stopped, the agent restarts, or the Host closes; the
  window clears the prompt on `ask.cancel` or once answered. Pending asks are tracked per runtime
  and settled exactly once.
- The bridge's request timeout (180s, decision from `lurad-bridge`) bounds how long the model waits:
  if the student does not answer within it, the tool resolves as a failure and the agent proceeds,
  and the window clears the prompt when the turn ends. A longer per-tool timeout can come later if
  students need more time; 180s is enough for a hint answer and keeps a turn from hanging.
- With Learn mode off, the overlay, toolset and prompt are byte-identical to before this change, so
  existing labs, baselines and the eval baseline are unaffected.
- The window gains an `AskPrompt` component (gallery frame + visual baseline) and a Learn-mode
  header badge (reuses `StatusBadge`).
