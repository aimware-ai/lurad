# @lurad/protocol

Shared event and RPC types between the Lurad window, the Lurad Host and the servers.

- Agent events: the eight event type names fixed by the blueprint (`turn_start`, `assistant`,
  `reasoning`, `tool_call`, `tool_result`, `approval`, `compact_boundary`, `result`) and a type
  guard.
- Lab Controller API (`/v1`): `ExerciseSummary`, `LabSummary`, `LabAccess` and friends, and
  `parseLabAccess`, which checks an untrusted access body without echoing the key it carries.
