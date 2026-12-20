/**
 * Playwright end-to-end configuration: builds the app, serves it with
 * `vite preview` and runs `e2e/*.spec.ts` in Chromium.
 *
 * Set `PW_CHROMIUM_PATH` to use a preinstalled Chromium binary instead of the
 * one Playwright manages (e.g. `PW_CHROMIUM_PATH=/opt/pw-browsers/chromium`).
 * Run with `npm run e2e`; artifacts go to `e2e/artifacts/` (git-ignored).
 */
import { defineConfig, devices } from '@playwright/test';

const PORT = 4173;
const executablePath = process.env['PW_CHROMIUM_PATH'];

export default defineConfig({
  testDir: 'e2e',
  outputDir: 'e2e/artifacts/test-results',
  timeout: 180_000,
  workers: 1,
  fullyParallel: false,
  forbidOnly: Boolean(process.env['CI']),
  reporter: [['list']],
  use: {
    ...devices['Desktop Chrome'],
    baseURL: `http://127.0.0.1:${PORT}`,
    trace: 'off',
    launchOptions: executablePath ? { executablePath } : {},
  },
  webServer: {
    command: `npm run build && npx vite preview --host 127.0.0.1 --port ${PORT} --strictPort`,
    url: `http://127.0.0.1:${PORT}`,
    reuseExistingServer: !process.env['CI'],
    timeout: 240_000,
    stdout: 'ignore',
    stderr: 'pipe',
  },
});
