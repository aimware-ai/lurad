/**
 * `lurad-scope`: a DeepSeek Harness (Cordis) plugin that puts the exercise's authorised scope into
 * the agent's system prompt as course policy (the blueprint's request order, item 2).
 *
 * The scope boundary is authoritative data the agent must not override: it names the only targets
 * and ports the agent may test, so the agent stays in scope even though Phase 3's single lab
 * network leaves out-of-scope targets reachable (decision 0005). The Host renders the text from the
 * lab's scope (`services/host/src/scope.ts`) and passes it here as `config.text`; this plugin only
 * injects it. The section sits after Lurad's persona (orders 0–40) and before the project
 * instruction files (order 50), so policy reads ahead of project rules.
 *
 * dsh loads this file by absolute path from the Host's profile overlay, outside dsh's own
 * workspace, so it has no runtime imports. The one dsh shape it touches is declared below and is
 * covered by the Host's integration test against the real harness.
 */

/** The dsh `systemPrompt` service, narrowed to the one method this plugin calls. */
export interface SystemPromptLike {
  section(section: {
    readonly name: string;
    readonly order: number;
    readonly text: string;
    readonly interpolate?: boolean;
  }): () => void;
}

export interface ScopePluginContext {
  readonly systemPrompt: SystemPromptLike;
}

export interface ScopePluginConfig {
  /** The rendered scope text to inject; never empty (the Host omits the plugin otherwise). */
  readonly text: string;
}

export const name = 'lurad-scope';
export const inject = ['systemPrompt'];

/**
 * The section's position: after Lurad's persona sections (orders 0–40) and before the project
 * instruction files (order 50), so the authorised scope reads as policy ahead of project rules.
 */
export const SCOPE_SECTION_ORDER = 45;

/** This plugin's system-prompt section name; a stable id so a reload replaces, not duplicates. */
export const SCOPE_SECTION_NAME = 'lurad-scope';

export function parseConfig(value: unknown): ScopePluginConfig {
  if (typeof value !== 'object' || value === null)
    throw new TypeError('lurad-scope: config must be an object');
  const { text } = value as Record<string, unknown>;
  if (typeof text !== 'string' || text.length === 0)
    throw new TypeError('lurad-scope: "text" must be a non-empty string');
  return { text };
}

export function apply(ctx: ScopePluginContext, rawConfig: unknown): void {
  const config = parseConfig(rawConfig);
  ctx.systemPrompt.section({
    name: SCOPE_SECTION_NAME,
    order: SCOPE_SECTION_ORDER,
    text: config.text,
    // The scope is composed by the Host from validated data, but keep interpolation off so a
    // stray `{{...}}` is never treated as a prompt variable, matching lurad-instructions.
    interpolate: false,
  });
}
