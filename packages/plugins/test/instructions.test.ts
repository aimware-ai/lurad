import { describe, expect, it } from 'vitest';

import {
  apply,
  INSTRUCTIONS_SECTION_NAME,
  INSTRUCTIONS_SECTION_ORDER,
  parseConfig,
} from '../src/instructions.js';
import type { InstructionsPluginContext } from '../src/instructions.js';

interface RegisteredSection {
  readonly name: string;
  readonly order: number;
  readonly text: string;
  readonly interpolate?: boolean;
}

function fakeContext(): {
  ctx: InstructionsPluginContext;
  sections: RegisteredSection[];
} {
  const sections: RegisteredSection[] = [];
  const ctx: InstructionsPluginContext = {
    systemPrompt: {
      section(section) {
        sections.push(section);
        return () => {
          /* unregister: unused in these tests */
        };
      },
    },
  };
  return { ctx, sections };
}

describe('parseConfig', () => {
  it('accepts a non-empty text', () => {
    expect(parseConfig({ text: 'rules' })).toEqual({ text: 'rules' });
  });

  it.each([{}, { text: '' }, { text: 42 }, null, 'nope'])('rejects %o', (value) => {
    expect(() => parseConfig(value)).toThrow(TypeError);
  });
});

describe('apply', () => {
  it('registers the instruction text as one non-interpolated section after the persona', () => {
    const { ctx, sections } = fakeContext();
    apply(ctx, { text: 'AGENTS rules\n\nLURAD rules' });
    expect(sections).toEqual([
      {
        name: INSTRUCTIONS_SECTION_NAME,
        order: INSTRUCTIONS_SECTION_ORDER,
        text: 'AGENTS rules\n\nLURAD rules',
        interpolate: false,
      },
    ]);
    // Placed after the persona prefix (0) and before behaviour/tool guidance (100).
    expect(INSTRUCTIONS_SECTION_ORDER).toBeGreaterThan(0);
    expect(INSTRUCTIONS_SECTION_ORDER).toBeLessThan(100);
  });

  it('fails fast on an empty config rather than registering a blank section', () => {
    const { ctx, sections } = fakeContext();
    expect(() => {
      apply(ctx, { text: '' });
    }).toThrow(TypeError);
    expect(sections).toHaveLength(0);
  });
});
