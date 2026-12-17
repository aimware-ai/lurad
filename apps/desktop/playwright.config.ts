/**
 * Playwright drives the real Electron window (no browser download: it launches Electron's own
 * binary). Two projects:
 *
 * - `visual`: the component gallery, one screenshot per Lurad component, compared with the
 *   baselines in test/visual/__screenshots__ (per platform; fonts are bundled).
 * - `window`: the Phase 2 gate end to end: the real Host, Lab Controller and Docker lab, with a
 *   scripted model behind the gateway. Needs Docker, `ssh` and `pnpm dsh:prepare`.
 *
 * Build first (`pnpm --filter @lurad/desktop... build`); the tests launch out/main/index.js.
 */
import { defineConfig } from '@playwright/test';

export default defineConfig({
  testDir: 'test',
  testMatch: '**/*.spec.ts',
  fullyParallel: false,
  workers: 1,
  forbidOnly: process.env.CI !== undefined,
  reporter: [['list']],
  snapshotPathTemplate: '{testDir}/__screenshots__/{platform}/{arg}{ext}',
  expect: {
    toHaveScreenshot: { maxDiffPixelRatio: 0.002, animations: 'disabled', caret: 'hide' },
  },
  projects: [
    { name: 'visual', testDir: 'test/visual', timeout: 60_000 },
    { name: 'window', testDir: 'test/window', timeout: 600_000 },
  ],
});
