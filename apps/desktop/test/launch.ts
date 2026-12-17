/** Launch the built Lurad window under Playwright. */
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { _electron as electron } from '@playwright/test';
import type { ElectronApplication } from '@playwright/test';

const here = dirname(fileURLToPath(import.meta.url));
const main = join(here, '..', 'out', 'main', 'index.js');
const electronPath = createRequire(import.meta.url)('electron') as unknown as string;

export function launchWindow(env: Record<string, string>): Promise<ElectronApplication> {
  return electron.launch({
    executablePath: electronPath,
    args: [main],
    env: { ...(process.env as Record<string, string>), ...env },
  });
}
