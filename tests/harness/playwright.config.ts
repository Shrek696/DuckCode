import { fileURLToPath } from 'node:url';
import { defineConfig, devices } from '@playwright/test';

const root = fileURLToPath(new URL('../../', import.meta.url));

/**
 * Tests of the runtimes and of the sandbox, in the three browser engines and
 * against a production build of the harness page.
 */
export default defineConfig({
  testDir: `${root}tests/e2e`,
  testMatch: ['runtime/**/*.spec.ts', 'security/**/*.spec.ts'],
  outputDir: `${root}test-results`,
  workers: 2,
  timeout: 60_000,
  retries: 0,
  reporter: [['list']],
  use: { baseURL: 'http://localhost:4183' },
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
    url: 'http://localhost:4183',
    reuseExistingServer: !process.env.CI,
    timeout: 120_000,
  },
});
