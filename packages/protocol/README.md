# @lurad/protocol

Shared event and RPC types between the Lurad window, the Lurad Host and the servers.

Today: the eight agent event type names fixed by the blueprint (`turn_start`, `assistant`,
`reasoning`, `tool_call`, `tool_result`, `approval`, `compact_boundary`, `result`) and a type
guard. Payload shapes are added in Phase 2, after the DeepSeek Harness event stream has been
studied.
