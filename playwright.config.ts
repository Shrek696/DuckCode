import { defineConfig, devices } from '@playwright/test';

/** Several people can test at once when each one picks a port. */
const port = process.env.UI_PORT ?? '4583';
const url = `http://localhost:${port}`;
const folder = port === '4583' ? 'dist-ui' : `dist-ui-${port}`;

/**
 * Tests of the whole app through its interface, against a production build.
 * The runtimes and the sandbox have tests of their own in tests/harness.
 */
export default defineConfig({
  testDir: 'tests/e2e/ui',
  outputDir: `test-results/ui-${port}`,
  workers: 2,
  fullyParallel: true,
  timeout: 45_000,
  expect: { timeout: 10_000 },
  retries: 0,
  forbidOnly: !!process.env.CI,
  reporter: [['list']],
  use: {
    baseURL: url,
    viewport: { width: 1440, height: 900 },
    screenshot: 'only-on-failure',
    trace: 'retain-on-failure',
  },
  projects: [
    // The full browser, not the headless shell, because that is what people use.
    { name: 'chromium', use: { ...devices['Desktop Chrome'], channel: 'chromium', viewport: { width: 1440, height: 900 } } },
    { name: 'firefox', use: { ...devices['Desktop Firefox'], viewport: { width: 1440, height: 900 } } },
    { name: 'webkit', use: { ...devices['Desktop Safari'], viewport: { width: 1440, height: 900 } } },
  ],
  webServer: {
    command: `npx vite build --outDir ${folder} --emptyOutDir && npx vite preview --outDir ${folder} --port ${port} --strictPort`,
    url,
    reuseExistingServer: !process.env.CI,
    timeout: 180_000,
  },
});
