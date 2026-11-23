import { defineConfig } from 'vitest/config';
import react from '@vitejs/plugin-react';

export default defineConfig({
  plugins: [react()],
  test: {
    // A simulated browser (jsdom): pages render and can be clicked, with a fake API.
    environment: 'jsdom',
    include: ['src/**/*.test.{ts,tsx}'],
    setupFiles: ['src/test/setup.ts'],
    // Long form tests type into many fields. Running the files one after another keeps
    // timings predictable on slower machines (parallel runs caused random timeouts).
    fileParallelism: false,
    testTimeout: 30_000,
  },
});
