import { defineConfig } from 'vitest/config';

// Tests that start real Docker labs run only through `pnpm test:docker`.
export default defineConfig({
  test: { exclude: ['**/node_modules/**', '**/dist/**', 'test/**/*.docker.test.ts'] },
});
