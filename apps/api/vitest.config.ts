import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    include: ['test/**/*.test.ts'],
    setupFiles: ['test/setup-env.ts'],
    testTimeout: 20_000,
    // Database tests share one PostgreSQL; run files one after another.
    fileParallelism: false,
  },
});
