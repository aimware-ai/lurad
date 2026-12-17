import { defineConfig } from 'vitest/config';

// Unit tests only; test/visual and test/window are Playwright's (playwright.config.ts).
export default defineConfig({
  test: { include: ['test/unit/**/*.test.ts'] },
});
