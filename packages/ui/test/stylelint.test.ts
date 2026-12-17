import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

import stylelint from 'stylelint';
import { describe, expect, it } from 'vitest';

import { normalizeTokenValue, tokenValueHash } from '../stylelint/token-value.mjs';

const UI = fileURLToPath(new URL('..', import.meta.url));
const ROOT = join(UI, '..', '..');
const config = {
  plugins: [join(UI, 'stylelint', 'plugin.mjs')],
  rules: { 'lurad/no-arc-default-tokens': true, 'lurad/no-literal-colors': true },
};

async function lint(code: string) {
  const result = await stylelint.lint({ code, config });
  return (result.results[0]?.warnings ?? []).map((warning) => warning.rule);
}

describe('token values', () => {
  it('normalises spacing, case, comments and number forms', () => {
    expect(normalizeTokenValue(' OKLCH( 19%  0 0 ) /* x */')).toBe(
      normalizeTokenValue('oklch(19% 0 0)'),
    );
    expect(normalizeTokenValue('.25rem')).toBe(normalizeTokenValue('0.25rem'));
    expect(normalizeTokenValue('cubic-bezier(.2, .9,.25 ,1)')).toBe('cubic-bezier(0.2,0.9,0.25,1)');
  });

  it('keys hashes by name', () => {
    expect(tokenValueHash('--a', '1px')).not.toBe(tokenValueHash('--b', '1px'));
    expect(tokenValueHash('--A', '1PX')).toBe(tokenValueHash('--a', '1px'));
  });
});

describe('lurad/no-arc-default-tokens', () => {
  it("rejects UIArc's default value for a token, however it is written", async () => {
    // UIArc's dark --background; the rule knows it only as a hash.
    // Spacing tokens hold no colour, so only the token rule speaks.
    expect(await lint(':root { --space-1: 0.25rem; }')).toEqual(['lurad/no-arc-default-tokens']);
    expect(await lint(':root { --SPACE-1:.25REM }')).toEqual(['lurad/no-arc-default-tokens']);
    // A colour token outside tokens.css breaks both rules.
    expect(await lint(':root { --background: OKLCH(19.0% 0 0); }')).toEqual([
      'lurad/no-arc-default-tokens',
      'lurad/no-literal-colors',
    ]);
  });

  it("accepts Lurad's values and the same value under another name", async () => {
    expect(await lint(':root { --background: oklch(15.5% 0.022 262); }')).toEqual([
      'lurad/no-literal-colors',
    ]);
    expect(await lint(':root { --lurad-own: 0.25rem; }')).toEqual([]);
  });
});

describe('lurad/no-literal-colors', () => {
  it('rejects hex, colour functions and named colours', async () => {
    expect(await lint('a { color: #fff; }')).toEqual(['lurad/no-literal-colors']);
    expect(await lint('a { background: rgb(0 0 0 / 50%); }')).toEqual(['lurad/no-literal-colors']);
    expect(await lint('a { border-color: white; }')).toEqual(['lurad/no-literal-colors']);
    expect(await lint('a { box-shadow: 0 0 0 1px oklch(50% 0.1 20); }')).toEqual([
      'lurad/no-literal-colors',
    ]);
  });

  it('accepts tokens, keywords, masks, urls and strings', async () => {
    expect(await lint('a { color: var(--foreground); background: transparent; }')).toEqual([]);
    expect(await lint('a { color: currentColor; }')).toEqual([]);
    expect(await lint('a { mask-image: linear-gradient(#000, transparent); }')).toEqual([]);
    expect(await lint('a { background: url(#white); content: "red"; }')).toEqual([]);
    expect(await lint('.white-space { white-space: nowrap; }')).toEqual([]);
  });
});

describe('the repository', () => {
  it('passes both rules in every style sheet', async () => {
    const result = await stylelint.lint({
      files: ['packages/ui/**/*.css', 'apps/desktop/src/**/*.css'],
      cwd: ROOT,
      configFile: join(ROOT, 'stylelint.config.mjs'),
    });
    const problems = result.results.flatMap((file) =>
      file.warnings.map((warning) => `${relative(ROOT, file.source ?? '')}: ${warning.text}`),
    );
    expect(problems).toEqual([]);
  });

  it('defines every token a style sheet reads', () => {
    const tokens = readFileSync(join(UI, 'src', 'tokens.css'), 'utf8');
    const defined = new Set([...tokens.matchAll(/(--[\w-]+)\s*:/g)].map((match) => match[1]));
    const sheets: string[] = [];
    const walk = (dir: string) => {
      for (const entry of readdirSync(dir, { withFileTypes: true })) {
        const path = join(dir, entry.name);
        if (entry.isDirectory()) walk(path);
        else if (entry.name.endsWith('.css')) sheets.push(path);
      }
    };
    walk(join(UI, 'arc'));
    walk(join(UI, 'src'));
    walk(join(ROOT, 'apps', 'desktop', 'src'));

    const missing: string[] = [];
    for (const sheet of sheets) {
      const css = readFileSync(sheet, 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
      // Component-local variables are set in the same sheet or inline by the component beside
      // it (a .tsx of the same name); Radix sets its own at run time.
      const local = new Set([...css.matchAll(/(--[\w-]+)\s*:/g)].map((match) => match[1]));
      const component = sheet.replace(/\.module\.css$/, '.tsx');
      if (component !== sheet && existsSync(component)) {
        const tsx = readFileSync(component, 'utf8');
        for (const match of tsx.matchAll(/["'](--[\w-]+)["']\s*:/g)) local.add(match[1]);
      }
      for (const match of css.matchAll(/var\(\s*(--[\w-]+)\s*(,)?/g)) {
        const name = match[1] ?? '';
        const hasFallback = match[2] !== undefined;
        if (defined.has(name) || local.has(name) || hasFallback || name.startsWith('--radix-')) {
          continue;
        }
        missing.push(`${relative(ROOT, sheet)}: ${name}`);
      }
    }
    expect([...new Set(missing)]).toEqual([]);
  });
});
