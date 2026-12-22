import { fileURLToPath } from 'node:url';
import { defineConfig, devices } from '@playwright/test';

const root = fileURLToPath(new URL('../../', import.meta.url));
/** Several people can test at once when each one picks a port. */
const port = process.env.HARNESS_PORT ?? '4183';
const url = `http://localhost:${port}`;

/**
 * Tests of the runtimes and of the sandbox, in the three browser engines and
 * against a production build of the harness page.
 */
export default defineConfig({
  testDir: `${root}tests/e2e`,
  testMatch: ['runtime/**/*.spec.ts', 'security/**/*.spec.ts'],
  outputDir: `${root}test-results/harness-${port}`,
  workers: 2,
  timeout: 60_000,
  retries: 0,
  reporter: [['list']],
  use: { baseURL: url },
  projects: [
    // The full browser, not the headless shell: like in Chrome itself, the
    // sandbox gets a process of its own there.
    { name: 'chromium', use: { ...devices['Desktop Chrome'], channel: 'chromium' } },
    { name: 'firefox', use: { ...devices['Desktop Firefox'] } },
    { name: 'webkit', use: { ...devices['Desktop Safari'] } },
  ],
  webServer: {
    command: 'npx vite build -c tests/harness/vite.config.ts && npx vite preview -c tests/harness/vite.config.ts',
    cwd: root,
    url,
    reuseExistingServer: !process.env.CI,
    timeout: 120_000,
  },
});
