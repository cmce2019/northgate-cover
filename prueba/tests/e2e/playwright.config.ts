import {join} from 'node:path';
import {defineConfig, devices} from '@playwright/test';

/*
 * Each of these files starts copies of the application of its own, of about 1 GB each. Docker has no memory for all of them at
 * once, so they never run at the same time. They are not a `dependencies` of another project, where a failure of one would skip the other.
 */
const ONE_FILE_AT_A_TIME = ['run.spec.ts', 'errors/own-copy.spec.ts', 'readme/commands.spec.ts'].map((file) => `**/${file}`);

// The browser gets this variable from here. On a Mac nothing reads it. `ci/font.spec.ts` says when the font is missing.
if (process.platform === 'linux') {
  process.env.FONTCONFIG_FILE = join(__dirname, 'fonts.conf');
}

// BASE_URL is the copy of the application that verify.sh starts for these tests.
export default defineConfig({
  testDir: 'tests',
  forbidOnly: true,
  retries: 0,
  // The harness asks for it only before the code of a story exists, to see that its new tests fail. 0 is no limit.
  maxFailures: process.env.HARNESS_FIRST_FAILURE ? 1 : 0,
  timeout: 30_000,
  reporter: 'list',
  use: {
    ...devices['Desktop Chrome'],
    baseURL: process.env.BASE_URL,
    trace: 'retain-on-failure',
  },
  projects: [
    {name: 'one-file-at-a-time', testMatch: ONE_FILE_AT_A_TIME, workers: 1},
    // Every other test. A new file is here without a change of this configuration.
    {name: 'tests', testIgnore: ONE_FILE_AT_A_TIME},
  ],
});
