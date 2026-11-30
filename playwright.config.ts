import { defineConfig } from '@playwright/test';
const baseURL = process.env.E2E_BASE_URL ?? 'http://localhost:5173';
export default defineConfig({
  testDir: './tests/e2e', fullyParallel: false, workers: 1, timeout: 60000,
  use: { baseURL, trace: 'retain-on-failure', acceptDownloads: true },
  webServer: { command: process.env.E2E_PRODUCTION ? 'npm start' : 'npm run dev', url: baseURL, reuseExistingServer: !process.env.CI, timeout: 30000 },
});
