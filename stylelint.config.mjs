// Stylelint for every style sheet in the app (LURAD.md, UI rules). The rules live in
// packages/ui/stylelint; run with `pnpm lint` (each package's `lint` script).
export default {
  plugins: ['./packages/ui/stylelint/plugin.mjs'],
  ignoreFiles: ['**/node_modules/**', '**/dist/**', '**/out/**', 'vendor/**'],
  rules: {
    'lurad/no-arc-default-tokens': true,
    'lurad/no-literal-colors': true,
  },
  overrides: [
    {
      // The one place token values are set.
      files: ['packages/ui/src/tokens.css'],
      rules: { 'lurad/no-literal-colors': null },
    },
  ],
};
