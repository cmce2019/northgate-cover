import {join} from 'node:path';
import {defineConfig, devices} from '@playwright/test';

/*
 * Each of these files starts copies of the application of its own, of about 1 GB each. Docker has no memory for all of them at
 * once, so they never run at the same time. They are not a `dependencies` of another project, where a failure of one would skip the other.
 */
const ONE_FILE_AT_A_TIME = [
  'run.spec.ts', 'errors/own-copy.spec.ts', 'readme/commands.spec.ts',
  // Small containers, but on Linux they also add interfaces while the pages are tested.
  'ci/registry.spec.ts', 'ci/tested-images.spec.ts', 'remote/remote.spec.ts',
].map((file) => `**/${file}`);

const LINUX = process.platform === 'linux';

/*
 * On Linux a container that starts adds a network interface to the machine of the browser, and Chromium then gives up the connections that
 * it is opening. So there the tests that start copies wait until the ones of the pages have ended, also when one failed. A `teardown`
 * always runs, and its failures count. On a Mac Docker has a machine of its own. For one file on Linux: `npx playwright test --no-deps <file>`.
 */
const COPIES_AFTER_THE_PAGES = LINUX ? {teardown: 'one-file-at-a-time'} : {};

// Each of these files starts a cluster of its own, of about 2.3 GB. The next file with a cluster goes in this list, any other file with
// containers in ONE_FILE_AT_A_TIME. The files of both lists run in the same project, never two at the same time.
const CLUSTERS = [
  'kubernetes/cluster.spec.ts',
  'kubernetes/argocd.spec.ts',
].map((file) => `**/${file}`);

const COPIES_AND_CLUSTERS = [...ONE_FILE_AT_A_TIME, ...CLUSTERS];

// The browser gets this variable from here. On a Mac nothing reads it. `ci/font.spec.ts` says when the font is missing.
if (LINUX) {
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
    {name: 'one-file-at-a-time', testMatch: COPIES_AND_CLUSTERS, workers: 1},
    // Every other test. A new file is here without a change of this configuration.
    {name: 'tests', testIgnore: COPIES_AND_CLUSTERS, ...COPIES_AFTER_THE_PAGES},
  ],
});
