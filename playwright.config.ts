import { defineConfig, devices } from '@playwright/test';

import {
  E2E_DATA_DIRECTORY,
  E2E_ROOTS,
  E2E_SESSIONS_DIRECTORY,
} from './tests/e2e/fixture.js';

const port = Number(process.env.SKILL_MANAGER_E2E_PORT ?? 43128);
const baseURL = `http://127.0.0.1:${port}`;

export default defineConfig({
  testDir: './tests/e2e',
  outputDir: './test-results/playwright',
  fullyParallel: false,
  workers: 1,
  retries: 0,
  timeout: 60_000,
  expect: { timeout: 8_000 },
  reporter: [['line']],
  use: {
    baseURL,
    permissions: ['clipboard-read', 'clipboard-write'],
    trace: 'retain-on-failure',
  },
  projects: [
    {
      name: 'chromium',
      use: { ...devices['Desktop Chrome'] },
    },
  ],
  webServer: {
    command: 'npx tsx tests/e2e/fixture.ts && npm start',
    url: `${baseURL}/api/health`,
    reuseExistingServer: false,
    timeout: 30_000,
    env: {
      SKILL_MANAGER_ROOTS: JSON.stringify(E2E_ROOTS),
      SKILL_MANAGER_DATA_DIR: E2E_DATA_DIRECTORY,
      SKILL_MANAGER_PORT: String(port),
      SKILL_MANAGER_SESSIONS_DIR: E2E_SESSIONS_DIRECTORY,
    },
  },
});
