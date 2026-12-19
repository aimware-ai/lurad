/**
 * A visual snapshot of every Lurad component (LURAD.md: "Every Lurad component has a visual
 * snapshot test"). The gallery renders each one in its states inside a `[data-snapshot]`
 * frame; motion is frozen there and fonts are bundled, so frames are deterministic per
 * platform. Update baselines on purpose with `pnpm --filter @lurad/desktop test:visual:update`.
 */
import { expect, test } from '@playwright/test';
import type { ElectronApplication, Page } from '@playwright/test';

import { launchWindow } from '../launch.js';

/** Every frame the gallery must show; a component without one fails here. */
const FRAMES = [
  'agent-signal',
  'button',
  'status-badge',
  'context-slider',
  'notice',
  'composer',
  'transcript',
  'transcript-empty',
  'panel',
  'split',
  'terminal',
  'ask-prompt',
] as const;

let app: ElectronApplication;
let page: Page;

test.beforeAll(async () => {
  app = await launchWindow({ LURAD_GALLERY: '1' });
  page = await app.firstWindow();
  await app.evaluate(({ BrowserWindow }) => {
    const window = BrowserWindow.getAllWindows()[0];
    window?.setContentSize(1280, 900);
  });
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.waitForLoadState('load');
  await page.evaluate(async () => {
    await document.fonts.ready;
  });
  // The terminal writes its sample shortly after it opens.
  await expect(page.locator('[data-snapshot="terminal"][data-ready]')).toBeAttached();
  // No font may fail to load (the CSP allows bundled fonts only).
  expect(
    await page.evaluate(() => [...document.fonts].filter((font) => font.status === 'error').length),
  ).toBe(0);
});

test.afterAll(async () => {
  await app.close();
});

test('the gallery shows every component and nothing else', async () => {
  const names = await page
    .locator('[data-snapshot]')
    .evaluateAll((frames) => frames.map((frame) => frame.getAttribute('data-snapshot')));
  expect(names).toEqual([...FRAMES]);
});

for (const name of FRAMES) {
  test(`${name} looks as recorded`, async () => {
    const frame = page.locator(`[data-snapshot="${name}"]`);
    await frame.scrollIntoViewIfNeeded();
    await expect(frame).toHaveScreenshot(`${name}.png`);
  });
}
