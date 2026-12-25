import {defineConfig, devices} from '@playwright/test';

/*
 * Each of these files starts a copy of the application of its own. A fifth copy at once would not fit in the memory of Docker,
 * so they never run at the same time. They are not a `dependencies` of another project, where a failure of one would skip the other.
 */
const ONE_COPY_AT_A_TIME = ['errors/own-copy.spec.ts', 'readme/commands.spec.ts'].map((file) => `**/${file}`);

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
  projects: [
    {name: 'one-copy-at-a-time', testMatch: ONE_COPY_AT_A_TIME, workers: 1},
    // Every other test. A new file is here without a change of this configuration.
    {name: 'tests', testIgnore: ONE_COPY_AT_A_TIME},
  ],
});
