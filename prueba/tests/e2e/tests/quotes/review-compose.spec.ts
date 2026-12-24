import {expect, test} from '@playwright/test';
import {execFileSync} from 'node:child_process';
import {resolve} from 'node:path';

const FILE = resolve(__dirname, '../../../../../compose.yaml');
const VALUES = {
  NORTHGATE_REVIEW_HIGHVALUETHRESHOLD: '400000',
  NORTHGATE_REVIEW_HIGHRISKTHRESHOLD: '200000',
  NORTHGATE_REVIEW_HIGHRISKTYPES: 'OFFICE,WORKSHOP',
};

/** What Compose would give to the API. It starts nothing. A variable without a value is null. */
function apiEnvironment(chosen: Record<string, string>): Record<string, string | null> {
  const env: NodeJS.ProcessEnv = {...process.env, DB_PASSWORD: 'x'};
  for (const name of Object.keys(VALUES)) {
    delete env[name];
  }
  const config = execFileSync('docker', ['compose', '-p', 'northgate-review-config', '-f', FILE, 'config', '--format', 'json'],
    {env: {...env, ...chosen}, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe']});
  return JSON.parse(config).services.api.environment;
}

test('R07_AC7 Compose gives the review rule to the API, and only the values that are set', () => {
  expect(apiEnvironment(VALUES)).toMatchObject(VALUES);

  const unset = apiEnvironment({});
  for (const name of Object.keys(VALUES)) {
    // null means that Compose does not pass it. An empty text would replace the default and stop the API.
    expect(unset, name).toHaveProperty(name, null);
  }
});
