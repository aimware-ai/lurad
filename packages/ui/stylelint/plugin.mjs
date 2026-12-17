// Lurad's stylelint rules for the UI rules in LURAD.md.
//
// - lurad/no-arc-default-tokens: no custom property may be set to UIArc's default value for
//   that name. Arc's defaults are known only as hashes (arc-defaults.json, written by
//   scripts/uiarc/fetch.mjs), compared after normalising (token-value.mjs).
// - lurad/no-literal-colors: colours come from tokens. Outside the token file, a hex colour, a
//   colour function or a named colour is an error. Mask images are exempt: their black is
//   coverage, not colour.
import { readFileSync } from 'node:fs';

import stylelint from 'stylelint';

import { tokenValueHash } from './token-value.mjs';

const {
  createPlugin,
  utils: { report, ruleMessages, validateOptions },
} = stylelint;

const ARC_DEFAULTS = new Set(
  JSON.parse(readFileSync(new URL('./arc-defaults.json', import.meta.url), 'utf8')).hashes,
);

const NO_ARC = 'lurad/no-arc-default-tokens';
const noArcMessages = ruleMessages(NO_ARC, {
  rejected: (name) => `${name} is set to UIArc's default value; use a Lurad value`,
});

/** @type {import('stylelint').Rule} */
const noArcDefaultTokens = (primary) => (root, result) => {
  if (!validateOptions(result, NO_ARC, { actual: primary, possible: [true] })) return;
  root.walkDecls(/^--/, (decl) => {
    if (ARC_DEFAULTS.has(tokenValueHash(decl.prop, decl.value))) {
      report({
        ruleName: NO_ARC,
        result,
        node: decl,
        message: noArcMessages.rejected(decl.prop),
        word: decl.prop,
      });
    }
  });
};
noArcDefaultTokens.ruleName = NO_ARC;
noArcDefaultTokens.messages = noArcMessages;

const NO_COLORS = 'lurad/no-literal-colors';
const noColorMessages = ruleMessages(NO_COLORS, {
  rejected: (found) =>
    `"${found}" is a literal colour; use a token from packages/ui/src/tokens.css`,
});
const HEX = /#[0-9a-f]{3,8}\b/i;
const COLOR_FUNCTION = /\b(?:rgba?|hsla?|hwb|lab|lch|oklab|oklch|color)\(/i;
const NAMED = new RegExp(
  `(?<![\\w-])(?:${[
    'white',
    'black',
    'red',
    'green',
    'blue',
    'gray',
    'grey',
    'yellow',
    'orange',
    'purple',
    'pink',
    'cyan',
    'magenta',
    'silver',
    'navy',
    'teal',
    'maroon',
    'olive',
    'lime',
    'aqua',
    'fuchsia',
  ].join('|')})(?![\\w-])`,
  'i',
);
const MASK = /^(?:-webkit-)?mask(?:-image)?$/i;

/** Strip url(...) and quoted strings, which can hold "#" or colour words that are not colours. */
function colourContext(value) {
  return value.replace(/url\([^)]*\)/gi, 'url()').replace(/(["'])(?:\\.|(?!\1).)*\1/g, '""');
}

/** @type {import('stylelint').Rule} */
const noLiteralColors = (primary) => (root, result) => {
  if (!validateOptions(result, NO_COLORS, { actual: primary, possible: [true] })) return;
  root.walkDecls((decl) => {
    if (MASK.test(decl.prop)) return;
    const value = colourContext(decl.value);
    const found = HEX.exec(value) ?? COLOR_FUNCTION.exec(value) ?? NAMED.exec(value);
    if (found) {
      report({
        ruleName: NO_COLORS,
        result,
        node: decl,
        message: noColorMessages.rejected(found[0]),
        word: found[0],
      });
    }
  });
};
noLiteralColors.ruleName = NO_COLORS;
noLiteralColors.messages = noColorMessages;

export default [createPlugin(NO_ARC, noArcDefaultTokens), createPlugin(NO_COLORS, noLiteralColors)];
