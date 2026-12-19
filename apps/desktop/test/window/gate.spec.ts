/**
 * The Phase 2 gate, in the real window: "the agent runs a scan inside the lab and the result
 * streams into the window".
 *
 * Everything is real except the model: the Electron window starts the real Host, which starts
 * the gateway and the Lab Controller, which builds the hello-lab on Docker. The gateway's
 * upstream is the Host tests' scripted model, which answers the scan prompt with a bash call
 * running nmap against the lab's target. Needs Docker, `ssh` and `pnpm dsh:prepare`.
 *
 * The window starts the first exercise it is offered (`exercises[0]`). Phase 3 added more
 * exercises to `labs/exercises`, and one of them (`chain-lab`) now sorts before `hello-lab`, so
 * the default exercise would no longer be the one this gate scans (`target`, port 8080). To keep
 * the gate deterministic we point the Host at a fixture labs directory that contains only
 * hello-lab (its images are shared with the real tree through a link, so the built image is the
 * same and stays cached).
 */
import { cpSync, mkdirSync, mkdtempSync, rmSync, symlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { expect, test } from '@playwright/test';
import type { ElectronApplication, Page } from '@playwright/test';

import { SCAN_MARK, startFakeModel } from '../../../../services/host/test/fake-model.js';
import type { FakeModel } from '../../../../services/host/test/fake-model.js';
import { launchWindow } from '../launch.js';

const repoRoot = join(dirname(fileURLToPath(import.meta.url)), '..', '..', '..', '..');

let model: FakeModel | undefined;
let app: ElectronApplication | undefined;
let page: Page;
let home: string;
let labs: string;

test.beforeAll(async () => {
  model = await startFakeModel();
  home = mkdtempSync(join(tmpdir(), 'lurad-window-e2e-'));

  // A labs directory holding only hello-lab, so the window's default exercise is the one this
  // gate scans. The exercise is copied (it is tiny); the images directory is linked, so the
  // Lab Controller builds from the real Dockerfiles and reuses the cached images.
  labs = mkdtempSync(join(tmpdir(), 'lurad-window-labs-'));
  mkdirSync(join(labs, 'exercises'), { recursive: true });
  cpSync(join(repoRoot, 'labs', 'exercises', 'hello-lab'), join(labs, 'exercises', 'hello-lab'), {
    recursive: true,
  });
  symlinkSync(
    join(repoRoot, 'labs', 'images'),
    join(labs, 'images'),
    process.platform === 'win32' ? 'junction' : 'dir',
  );

  app = await launchWindow({
    DEEPSEEK_API_KEY: 'fake-upstream-key-for-window-e2e',
    LURAD_ENV_FILE: join(home, 'none.env'),
    LURAD_HOME: home,
    LURAD_LABS_DIR: labs,
    LURAD_GATEWAY_UPSTREAM_URL: model.baseUrl,
  });
  page = await app.firstWindow();
  await app.evaluate(({ BrowserWindow }) => {
    BrowserWindow.getAllWindows()[0]?.setContentSize(1360, 860);
  });
});

test.afterAll(async () => {
  // Closing the window stops the Host, which stops the agent and its services.
  await app?.close();
  await model?.close();
  rmSync(home, { recursive: true, force: true });
  // Remove the images link first so the real images tree is never followed into.
  rmSync(join(labs, 'images'), { recursive: false, force: true });
  rmSync(labs, { recursive: true, force: true });
});

test('the agent scans inside the lab and the result streams into the window', async () => {
  const start = page.getByRole('button', { name: 'Start lab' });
  await expect(start).toBeEnabled({ timeout: 60_000 });
  await start.click();
  await expect(page.getByLabel('Lab: Ready')).toBeVisible({ timeout: 300_000 });
  await expect(page.getByLabel('Terminal: student@box')).toBeVisible({ timeout: 60_000 });

  // Record every state a tool run passes through, so streaming is checked even when the
  // command finishes between two polls.
  await page.evaluate(() => {
    const seen: string[] = [];
    (window as unknown as { toolStates: string[] }).toolStates = seen;
    const note = (node: Element) => {
      const state = node.getAttribute('data-state');
      if (node.tagName === 'LI' && state !== null && seen.at(-1) !== state) seen.push(state);
    };
    new MutationObserver((records) => {
      for (const record of records) {
        if (record.type === 'attributes' && record.target instanceof Element) note(record.target);
        for (const added of record.addedNodes) if (added instanceof Element) note(added);
      }
    }).observe(document.body, { subtree: true, childList: true, attributeFilter: ['data-state'] });
  });

  const box = page.getByRole('textbox', { name: 'Message to the agent' });
  await expect(box).toBeEnabled({ timeout: 60_000 });
  await box.fill(`Please scan the target for open ports. ${SCAN_MARK}`);
  await box.press('Enter');

  const run = page.locator('li', { has: page.getByText('nmap -sT -Pn -p 8000-8100 target') });
  await expect(run.getByText(/8080\/tcp\s+open/)).toBeVisible({ timeout: 120_000 });
  await expect(run.getByText('Done', { exact: true })).toBeVisible();
  // Streaming: the run was on screen while it ran in the lab, before its output arrived.
  const states = await page.evaluate(
    () => (window as unknown as { toolStates: string[] }).toolStates,
  );
  expect(states.indexOf('running')).toBeGreaterThanOrEqual(0);
  expect(states.indexOf('running')).toBeLessThan(states.lastIndexOf('done'));
  await expect(page.getByText('The scan is done: 8080/tcp open.')).toBeVisible({ timeout: 60_000 });
  await expect(page.getByRole('status').filter({ hasText: 'Ready' }).first()).toBeVisible();

  await page.screenshot({ path: test.info().outputPath('gate.png') });

  await page.getByRole('button', { name: 'Remove lab' }).click();
  await expect(page.getByLabel('Lab: No lab')).toBeVisible({ timeout: 120_000 });
});
