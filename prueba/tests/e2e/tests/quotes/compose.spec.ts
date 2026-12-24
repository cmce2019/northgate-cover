import {expect, test} from '@playwright/test';
import {execFileSync} from 'node:child_process';
import {resolve} from 'node:path';

const FILE = resolve(__dirname, '../../../../../compose.yaml');

/** What Compose would give to the API. It starts nothing. */
function apiEnvironment(chosen: Record<string, string | undefined>): Record<string, string> {
  const compose = (env: NodeJS.ProcessEnv, ...options: string[]) =>
    execFileSync('docker', ['compose', '-p', 'northgate-config', '-f', FILE, 'config', '--no-env-resolution', ...options],
      {env, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe']});
  const env: NodeJS.ProcessEnv = {...process.env, ...chosen};
  // run.sh gives values to the other variables. Any value is good here.
  for (const [, name] of compose(env, '--no-interpolate').matchAll(/\$\{([A-Za-z_]\w*)/g)) {
    if (!name.startsWith('NORTHGATE_')) {
      env[name] ??= '1';
    }
  }
  return JSON.parse(compose(env, '--format', 'json')).services.api.environment;
}

test('R01_AC1 Compose gives the configured agent and time zone to the API', () => {
  const chosen = {NORTHGATE_AGENT_ID: 'agent-b', NORTHGATE_AGENT_NAME: 'Agent B', NORTHGATE_TIME_ZONE: 'Atlantic/Canary'};
  expect(apiEnvironment(chosen)).toMatchObject(chosen);

  const nothing = {NORTHGATE_AGENT_ID: undefined, NORTHGATE_AGENT_NAME: undefined, NORTHGATE_TIME_ZONE: undefined};
  expect(apiEnvironment(nothing)).toMatchObject(
    {NORTHGATE_AGENT_ID: 'agent-a', NORTHGATE_AGENT_NAME: 'Agent A', NORTHGATE_TIME_ZONE: 'Europe/Madrid'});
});
