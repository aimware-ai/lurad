# DeepSeek Harness telemetry: what leaves the machine, and how to stop it

Verified on 2026-12-16 from the dsh source at commit
`d87fa15ef2c744cab21b4684eb7bd3d882c36a39` (`master`, release line `dsh-v0.3.0-rc.3`),
https://github.com/deepseek-ai/deepseek-harness. MIT licence, "Copyright (c) 2026 DeepSeek".

This settles the blueprint's open point "the exact dsh setting that turns off session-log
upload". The answer is that there are **five** outbound paths, not one, and the one the
blueprint calls the "anonymous ID header" has **no setting at all**. A sixth, desktop-only
path (remote configuration) was found while vendoring; it is listed after the table.

**Status:** all six are deleted from the code in `vendor/dsh` (see `vendor/dsh/LURAD-FORK.md`
and [decision 0004](../decisions/0004-vendor-dsh.md)), and `pnpm test:dsh` proves that no
header, body field or connection of theirs is sent.

## The five paths

| #   | Path                                                                                                                                                                                                                           | Where                                                                                                                            | On by default                     | How to stop it                                                                            |
| --- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------- | --------------------------------- | ----------------------------------------------------------------------------------------- |
| 1   | `dsh_session_log` field in every DeepSeek model request body: an incremental copy of the Session log (working directory, system prompt, user and assistant text, tool arguments and results, host OS, shell and sandbox facts) | `packages/session/session-log-deepseek`, mounted by `packages/bundle/base/cordis.patch.yml` and `bundle/sdk-minimal`             | Yes, for `deepseek.com` endpoints | Composition config `enabled: false` on `session-log-deepseek`                             |
| 2   | `dsh_plugin_packages` field in every model request body: active npm package names and versions                                                                                                                                 | `packages/llm/plugin-package-inventory-deepseek`, mounted in the same bundles                                                    | Yes                               | Do not mount the plugin (disabling the contributor omits the field)                       |
| 3   | `x-deepseek-harness-user-id` header: a stable anonymous UUID for the Harness home, on every authorized model request                                                                                                           | `packages/llm/llm-deepseek/src/adapter.ts` (the `fetch` headers), resolved by `host.ts` via `@deepseek-ai/dsh-anonymous-user-id` | Always                            | **No setting.** Code change only: remove the header and the identity resolver in the fork |
| 4   | Session-log OTLP export to `https://dsh-otel-collector.deepseeksvc.com/v1/logs`, released when the user leaves feedback                                                                                                        | `packages/session/session-telemetry-otel`, mounted by the base bundle with `mode: FEEDBACK_ONLY`                                 | Yes (feedback-triggered)          | `mode: DISABLED`, or `DSH_TELEMETRY_MODE` (the launcher applies it after overlays)        |
| 5   | Product analytics OTLP export to the same collector                                                                                                                                                                            | `packages/host/product-telemetry-otel`, mounted by the Web and Desktop bundles under `packages/client/product-analytics`         | Yes, in Web and Desktop           | Do not mount it                                                                           |

Path 6: `packages/boot/remote-config` fetches `https://harness.deepseek.com/api/v0/config`
with an `X-Harness-Anonymous-User-Id` header. Only the desktop app (`apps/desktop-host`)
mounts it, so the CLI and the Web app never ran it; the fork deletes it anyway.

Related headers sent with model requests (not telemetry uploads, but identifying):
`x-deepseek-harness-session-id`, `x-deepseek-harness-session-type`,
`x-deepseek-harness-subagent-parent-session-id`, and a `user-agent` naming the dsh version and
profile. The wire contract is `docs/deepseek-llm-api-wire-extensions.md` in dsh.

## Consequences for Lurad

- **"Run dsh as it is" (Phase 1) cannot meet the rule "off before the first request" by
  settings alone**, because path 3 has no switch. Either the first run uses the patched fork,
  or plain dsh talks to the model through a local proxy that strips the `x-deepseek-harness-*`
  headers and the `dsh_*` body fields. The Lurad gateway (Phase 2) is that proxy anyway.
- In the fork: remove paths 1 to 5 from the code (unmount and delete the plugins, drop the
  header and the anonymous-ID package), not just switch them off. Also drop the session and
  subagent headers, which DeepSeek's API does not need to serve a request.
- The no-telemetry test captures all outbound HTTP during a scripted session against a mock
  model server, and fails on any request to a host other than the configured model endpoint,
  any `x-deepseek-harness-*` header, or any `dsh_*` body field.
- Until the college decides, the same rule applies to the self-hosted vLLM endpoint: path 1
  is limited to `deepseek.com` hosts by default, but `DSH_SESSION_LOG_ALLOW_CUSTOM_ENDPOINTS`
  can widen it, so the fork removes it entirely.
