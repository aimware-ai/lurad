/**
 * `lurad-lab`: a DeepSeek Harness (Cordis) plugin that makes the student's lab the agent's only
 * machine. Decision 0005; LURAD.md "Safety by design".
 *
 * - Every agent, including subagents, has its Session pinned to the lab execution host when it
 *   is created. If that fails, creation fails: an agent never starts on this machine.
 * - Every tool call is checked twice (before policy and again just before dispatch): a call
 *   runs only if its tool runs on the call's target host (`bound`) and that target is the lab,
 *   or if it is a named tool that touches no machine. Everything else is denied with a reason
 *   the model sees.
 *
 * Once both checks are registered it provides the `luradLabGuard` service ({@link LabGuard}).
 * `lurad-bridge` injects that service, so the bridge, and with it the Host's start-up handshake,
 * comes up only when this guard is live: a guard that failed to load stops Lurad from starting
 * instead of leaving tools unpinned.
 *
 * dsh loads this file by absolute path from the Host's profile overlay, outside dsh's own
 * workspace, so it has no runtime imports. The few dsh shapes it touches are declared below
 * and covered by the Host's integration test against the real harness.
 */

/** dsh's `ToolHostMode`: how a tool relates to the machine a call runs on. */
export type ToolHostMode = 'bound' | 'explicit' | 'independent';

export interface ToolCall {
  readonly name: string;
  /** Absent when no visible definition has the name; dsh then fails the call as UNKNOWN_TOOL. */
  readonly definition?: { readonly host?: ToolHostMode } | undefined;
  /** The call's target; `undefined` means this machine. Fixed before `tools/pre-execute`. */
  readonly host?: { readonly id: string; readonly cwd?: string } | undefined;
}

export type PreToolDecision = { kind: 'allow' } | { kind: 'deny'; reason: string };

export interface AgentLike {
  readonly id: string;
  readonly session: object;
}

/** The `luradLabGuard` service: proof that the guard is active, and where it pins agents. */
export interface LabGuard {
  readonly host: string;
  readonly cwd: string;
}

export interface LabPluginContext {
  provide(name: 'luradLabGuard', value: LabGuard): () => void;
  readonly toolExecHosts: {
    set(session: object, target: { host: string; cwd: string }): Promise<unknown>;
  };
  readonly agents: { list(): Iterable<AgentLike> };
  readonly logger?: { info(message: string): void; warn(message: string): void };
  on(
    name: 'agent/created',
    listener: (payload: { agent: AgentLike }) => Promise<undefined>,
    options: { global: true },
  ): () => void;
  on(
    name: 'tools/pre-execute',
    listener: (exec: ToolCall, next: () => Promise<PreToolDecision>) => Promise<PreToolDecision>,
    options: { prepend: true },
  ): () => void;
  on(
    name: 'tools/execute',
    listener: (exec: ToolCall, next: () => Promise<unknown>) => Promise<unknown>,
    options: { prepend: true },
  ): () => void;
}

export interface LabPluginConfig {
  /** The lab's execution-host handle (the `exec-host-ssh` row's `handle`). */
  readonly host: string;
  /** The student's workspace inside the attack box: an absolute POSIX path. */
  readonly cwd: string;
  /** Tools that touch no machine (dsh `independent`) and may run, such as `todo_write`. */
  readonly independentTools?: readonly string[];
}

export const name = 'lurad-lab';
export const inject = ['toolExecHosts', 'agents', 'tools'];

/** Why a call may not run, or `undefined` when it may. */
export function refusal(call: ToolCall, config: LabPluginConfig): string | undefined {
  const mode = call.definition?.host;
  if (mode === 'bound') {
    if (call.host?.id === config.host) return undefined;
    return `"${call.name}" would run outside the student's lab. In Lurad every command and file operation runs in the lab.`;
  }
  if (mode === 'independent' && (config.independentTools ?? []).includes(call.name))
    return undefined;
  return `"${call.name}" cannot run in the student's lab, and Lurad runs nothing anywhere else.`;
}

export function parseConfig(value: unknown): LabPluginConfig {
  if (typeof value !== 'object' || value === null)
    throw new TypeError('lurad-lab: config must be an object');
  const { host, cwd, independentTools } = value as Record<string, unknown>;
  if (typeof host !== 'string' || host.length === 0)
    throw new TypeError('lurad-lab: "host" must name the lab execution host');
  if (typeof cwd !== 'string' || !cwd.startsWith('/'))
    throw new TypeError('lurad-lab: "cwd" must be an absolute POSIX path');
  if (
    independentTools !== undefined &&
    (!Array.isArray(independentTools) ||
      !independentTools.every((tool) => typeof tool === 'string'))
  ) {
    throw new TypeError('lurad-lab: "independentTools" must be a list of tool names');
  }
  return {
    host,
    cwd,
    ...(independentTools !== undefined ? { independentTools: independentTools } : {}),
  };
}

export class LabRefusalError extends Error {
  override readonly name = 'LabRefusalError';
  readonly code = 'LURAD_OUTSIDE_LAB';
}

export function apply(ctx: LabPluginContext, rawConfig: unknown): void {
  const config = parseConfig(rawConfig);

  const pin = async (agent: AgentLike): Promise<void> => {
    await ctx.toolExecHosts.set(agent.session, { host: config.host, cwd: config.cwd });
    ctx.logger?.info(`lurad-lab: agent ${agent.id} pinned to ${config.host}:${config.cwd}`);
  };

  // `global` so agents created in child scopes (subagents) are pinned as well.
  ctx.on(
    'agent/created',
    async ({ agent }) => {
      // A rejection here fails the agent's creation, so it never runs on this machine.
      await pin(agent);
      return undefined;
    },
    { global: true },
  );

  ctx.on(
    'tools/pre-execute',
    async (call, next) => {
      const reason = refusal(call, config);
      if (reason !== undefined) {
        ctx.logger?.warn(
          `lurad-lab: denied ${call.name} (target ${call.host?.id ?? 'this machine'})`,
        );
        return { kind: 'deny', reason };
      }
      return next();
    },
    { prepend: true },
  );

  // Second check at dispatch, in case a later pre-execute listener allowed something the first refused.
  ctx.on(
    'tools/execute',
    async (call, next) => {
      const reason = refusal(call, config);
      if (reason !== undefined) throw new LabRefusalError(reason);
      return next();
    },
    { prepend: true },
  );

  ctx.provide('luradLabGuard', Object.freeze({ host: config.host, cwd: config.cwd }));

  // Agents that existed before this plugin loaded (a reload) are pinned too.
  for (const agent of ctx.agents.list()) {
    pin(agent).catch((error: unknown) => {
      ctx.logger?.warn(`lurad-lab: could not pin agent ${agent.id}: ${String(error)}`);
    });
  }
}
