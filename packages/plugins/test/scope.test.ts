import { describe, expect, it } from 'vitest';

import { apply, parseConfig, SCOPE_SECTION_NAME, SCOPE_SECTION_ORDER } from '../src/scope.js';
import type { ScopePluginContext } from '../src/scope.js';

interface Registered {
  readonly name: string;
  readonly order: number;
  readonly text: string;
  readonly interpolate?: boolean;
}

function fakeContext(): { ctx: ScopePluginContext; sections: Registered[] } {
  const sections: Registered[] = [];
  const ctx: ScopePluginContext = {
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
  it('accepts a non-empty text', () => {
    expect(parseConfig({ text: '# Authorised scope' })).toEqual({ text: '# Authorised scope' });
  });

  it.each([{}, { text: '' }, { text: 42 }, null, 'nope'])('rejects %o', (value) => {
    expect(() => parseConfig(value)).toThrow(TypeError);
  });
});

describe('apply', () => {
  it('registers the scope as one section, before instructions, interpolation off', () => {
    const { ctx, sections } = fakeContext();
    apply(ctx, { text: '# Authorised scope\n- web: ports 8080' });
    expect(sections).toEqual([
      {
        name: SCOPE_SECTION_NAME,
        order: SCOPE_SECTION_ORDER,
        text: '# Authorised scope\n- web: ports 8080',
        interpolate: false,
      },
    ]);
    // Policy (scope) must sit before the project instruction files (order 50).
    expect(SCOPE_SECTION_ORDER).toBeLessThan(50);
  });

  it('registers nothing when the config is invalid', () => {
    const { ctx, sections } = fakeContext();
    expect(() => {
      apply(ctx, {});
    }).toThrow(TypeError);
    expect(sections).toHaveLength(0);
  });
});
