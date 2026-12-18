/**
 * `lurad-instructions`: a DeepSeek Harness (Cordis) plugin that puts the student's project
 * instruction files (`AGENTS.md`, `LURAD.md`) into the agent's system prompt.
 *
 * dsh ships a host-aware `agent-instructions` loader, but in Lurad the agent's working directory
 * stays on this machine while only its tool calls are routed to the lab (decision 0005), so that
 * loader reads an empty local directory and finds nothing. Instead the Host reads the instruction
 * files from the lab over the SSH it already holds, composes them in the blueprint's merge order,
 * and passes the finished text here as `config.text`. This plugin only injects it: all reading and
 * ordering happen Host-side (`services/host/src/instructions.ts`), so this file has no filesystem
 * or lab access of its own.
 *
 * The text is registered as one system-prompt section, placed just after the deployment persona
 * and before the tool guidance, with variable interpolation off so a `{{...}}` inside an
 * instruction file is never treated as a prompt variable.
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

export interface InstructionsPluginContext {
  readonly systemPrompt: SystemPromptLike;
}

export interface InstructionsPluginConfig {
  /** The composed instruction text to inject; never empty (the Host omits the plugin otherwise). */
  readonly text: string;
}

export const name = 'lurad-instructions';
export const inject = ['systemPrompt'];

/**
 * The section's position in the assembled system prompt: after the deployment persona prefix
 * (order 0) and before behaviour and tool guidance (order 100), so the project's own rules read
 * as the first thing past the base persona.
 */
export const INSTRUCTIONS_SECTION_ORDER = 50;

/** This plugin's system-prompt section name; a stable id so a reload replaces, not duplicates. */
export const INSTRUCTIONS_SECTION_NAME = 'lurad-instructions';

export function parseConfig(value: unknown): InstructionsPluginConfig {
  if (typeof value !== 'object' || value === null)
    throw new TypeError('lurad-instructions: config must be an object');
  const { text } = value as Record<string, unknown>;
  if (typeof text !== 'string' || text.length === 0)
    throw new TypeError('lurad-instructions: "text" must be a non-empty string');
  return { text };
}

export function apply(ctx: InstructionsPluginContext, rawConfig: unknown): void {
  const config = parseConfig(rawConfig);
  ctx.systemPrompt.section({
    name: INSTRUCTIONS_SECTION_NAME,
    order: INSTRUCTIONS_SECTION_ORDER,
    text: config.text,
    // Instruction files are student-authored data: never interpolate `{{...}}` in them.
    interpolate: false,
  });
}
