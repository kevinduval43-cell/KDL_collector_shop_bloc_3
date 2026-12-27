import './tests/support/localhost-dns.js';
import { defineConfig, devices } from '@playwright/test';

export default defineConfig({
  testDir: 'tests/acceptance',
  workers: 1,
  retries: process.env.CI ? 1 : 0,
  timeout: 45_000,
  expect: { timeout: 10_000 },
  reporter: [['list'], ['html', { open: 'never' }]],
  use: {
    ...devices['Desktop Chrome'],
    baseURL: process.env.BASE_URL ?? 'https://collector.localhost:8443',
    locale: 'fr-FR',
    ignoreHTTPSErrors: true,
    screenshot: 'only-on-failure',
  },
});
