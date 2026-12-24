import {defineConfig, devices} from '@playwright/test';

// BASE_URL is the copy of the application that verify.sh starts for these tests.
export default defineConfig({
  testDir: 'tests',
  forbidOnly: true,
  retries: 0,
  timeout: 30_000,
  reporter: 'list',
  use: {
    ...devices['Desktop Chrome'],
    baseURL: process.env.BASE_URL,
    trace: 'retain-on-failure',
  },
});
