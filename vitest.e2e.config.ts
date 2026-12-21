import { defineConfig } from 'vitest/config';

// Browser (end-to-end) tests: `npm run test:e2e` builds the app, serves dist/
// and drives it in headless Chromium through Playwright.
export default defineConfig({
  test: {
    include: ['e2e/**/*.e2e.ts'],
    globalSetup: ['e2e/server.ts'],
    testTimeout: 180_000,
    hookTimeout: 120_000,
    fileParallelism: false,
  },
});
