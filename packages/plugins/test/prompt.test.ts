import { describe, expect, it } from 'vitest';

import { apply, parseConfig } from '../src/prompt.js';
import type { PromptPluginContext } from '../src/prompt.js';

interface Registered {
  readonly name: string;
  readonly order: number;
  readonly text: string;
  readonly interpolate?: boolean;
}

function fakeContext(): { ctx: PromptPluginContext; sections: Registered[] } {
  const sections: Registered[] = [];
  const ctx: PromptPluginContext = {
    systemPrompt: {
      section(section) {
        sections.push(section);
        return () => {
          /* unregister: unused */
        };
      },
    },
  };
  return { ctx, sections };
}

describe('parseConfig', () => {
  it('accepts a non-empty list of well-formed sections', () => {
    const config = { sections: [{ name: 'lurad:identity', order: 0, text: 'You are Lurad.' }] };
    expect(parseConfig(config)).toEqual(config);
  });

  it.each([
    {},
    { sections: [] },
    { sections: 'nope' },
    { sections: [{ name: '', order: 0, text: 'x' }] },
    { sections: [{ name: 'a', order: Number.NaN, text: 'x' }] },
    { sections: [{ name: 'a', order: 0, text: '' }] },
    {
      sections: [
        { name: 'dup', order: 0, text: 'x' },
        { name: 'dup', order: 1, text: 'y' },
      ],
    },
  ])('rejects %o', (value) => {
    expect(() => parseConfig(value)).toThrow(TypeError);
  });
});

describe('apply', () => {
  it('registers each section with interpolation off', () => {
    const { ctx, sections } = fakeContext();
    apply(ctx, {
      sections: [
        { name: 'lurad:identity', order: 0, text: 'You are Lurad.' },
        { name: 'lurad:safety', order: 20, text: 'Everything runs in the lab.' },
      ],
    });
    expect(sections).toEqual([
      { name: 'lurad:identity', order: 0, text: 'You are Lurad.', interpolate: false },
      { name: 'lurad:safety', order: 20, text: 'Everything runs in the lab.', interpolate: false },
    ]);
  });

  it('registers nothing when the config is invalid', () => {
    const { ctx, sections } = fakeContext();
    expect(() => {
      apply(ctx, { sections: [] });
    }).toThrow(TypeError);
    expect(sections).toHaveLength(0);
  });
});
