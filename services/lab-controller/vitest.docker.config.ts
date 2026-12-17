import { defineConfig } from 'vitest/config';

// Real Docker labs: builds the lab images on first run, so the timeouts are generous.
export default defineConfig({
  test: {
    include: ['test/**/*.docker.test.ts'],
    testTimeout: 600_000,
    hookTimeout: 900_000,
    fileParallelism: false,
  },
});
