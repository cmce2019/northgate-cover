import {expect, test} from '@playwright/test';
import {execFileSync} from 'node:child_process';
import {resolve} from 'node:path';

const FILE = resolve(__dirname, '../../../../../compose.yaml');

type Service = {environment: Record<string, string>; depends_on?: Record<string, unknown>};

/** What Compose would give to the API. It starts nothing. */
function api(chosen: Record<string, string | undefined>): Service {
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
  return (JSON.parse(compose(env, '--format', 'json')) as {services: {api: Service}}).services.api;
}

test('R01_AC1 Compose gives the configured time zone to the API', () => {
  expect(api({NORTHGATE_TIME_ZONE: 'Atlantic/Canary'}).environment).toMatchObject({NORTHGATE_TIME_ZONE: 'Atlantic/Canary'});
  expect(api({NORTHGATE_TIME_ZONE: undefined}).environment).toMatchObject({NORTHGATE_TIME_ZONE: 'Europe/Madrid'});
});

test('E04_AC2 NFR1_AC3 the API of a copy accepts the tokens of its own login, and has no configured agent', () => {
  const {environment} = api({WEB_PORT: '18123', NORTHGATE_AGENT_ID: 'agent-b', NORTHGATE_AGENT_NAME: 'Agent B'});

  // The issuer is the address that the browser uses. The API reads the keys inside the network of the copy.
  expect(environment).toMatchObject({
    OIDC_ISSUER_URI: 'http://localhost:18123/auth/realms/northgate',
    OIDC_JWK_SET_URI: 'http://keycloak:8080/auth/realms/northgate/protocol/openid-connect/certs',
  });
  expect(Object.keys(environment).filter((name) => /agent/i.test(name)), 'variables of an agent').toEqual([]);
});

test('E04_AC8 the API does not wait for Keycloak to start', () => {
  expect(Object.keys(api({}).depends_on ?? {})).not.toContain('keycloak');
});
