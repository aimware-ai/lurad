/**
 * `lurad-prompt`: a DeepSeek Harness (Cordis) plugin that registers Lurad's own system-prompt
 * sections. The section text is authored in `@lurad/prompts`, versioned and byte-stable, and the
 * Host passes it here as `config.sections`; this plugin only registers them. The Host also blanks
 * dsh's default persona (`system-prompt` `personaPrefix`) so these are the only persona text.
 *
 * Sections are registered with `interpolate` off so a literal `{{...}}` in the text is never read
 * as a prompt variable. Each has a stable name and an explicit order (kept below the instruction
 * section at order 50), matching the blueprint's request order: system prompt, then instruction
 * files, then the conversation.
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

export interface PromptPluginContext {
  readonly systemPrompt: SystemPromptLike;
}

export interface PromptSectionConfig {
  readonly name: string;
  readonly order: number;
  readonly text: string;
}

export interface PromptPluginConfig {
  readonly sections: readonly PromptSectionConfig[];
}

export const name = 'lurad-prompt';
export const inject = ['systemPrompt'];

export function parseConfig(value: unknown): PromptPluginConfig {
  if (typeof value !== 'object' || value === null)
    throw new TypeError('lurad-prompt: config must be an object');
  const { sections } = value as Record<string, unknown>;
  if (!Array.isArray(sections) || sections.length === 0)
    throw new TypeError('lurad-prompt: "sections" must be a non-empty array');
  const names = new Set<string>();
  const parsed = sections.map((entry, index) => {
    if (typeof entry !== 'object' || entry === null)
      throw new TypeError(`lurad-prompt: section ${String(index)} must be an object`);
    const { name: sectionName, order, text } = entry as Record<string, unknown>;
    if (typeof sectionName !== 'string' || sectionName.length === 0)
      throw new TypeError(`lurad-prompt: section ${String(index)} needs a non-empty "name"`);
    if (typeof order !== 'number' || !Number.isFinite(order))
      throw new TypeError(`lurad-prompt: section "${sectionName}" needs a finite "order"`);
    if (typeof text !== 'string' || text.length === 0)
      throw new TypeError(`lurad-prompt: section "${sectionName}" needs non-empty "text"`);
    if (names.has(sectionName))
      throw new TypeError(`lurad-prompt: duplicate section name "${sectionName}"`);
    names.add(sectionName);
    return { name: sectionName, order, text };
  });
  return { sections: parsed };
}

export function apply(ctx: PromptPluginContext, rawConfig: unknown): void {
  const config = parseConfig(rawConfig);
  for (const section of config.sections) {
    ctx.systemPrompt.section({
      name: section.name,
      order: section.order,
      text: section.text,
      interpolate: false,
    });
  }
}
