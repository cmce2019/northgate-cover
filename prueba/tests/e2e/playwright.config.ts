import {join} from 'node:path';
import {defineConfig, devices} from '@playwright/test';

// Linux draws the pages with the font of the project, whatever the machine has.
if (process.platform === 'linux') {
  process.env.FONTCONFIG_FILE = join(__dirname, 'fonts.conf');
}

/** The pages of the running application. BASE_URL is the copy that verify.sh starts. */
export default defineConfig({
  testDir: 'tests',
  forbidOnly: true,
  retries: 0,
  maxFailures: process.env.HARNESS_FIRST_FAILURE ? 1 : 0,
  timeout: 30_000,
  fullyParallel: true,
  reporter: 'list',
  use: {
    ...devices['Desktop Chrome'],
    baseURL: process.env.BASE_URL,
    trace: 'retain-on-failure',
  },
});
