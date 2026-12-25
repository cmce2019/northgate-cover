import {expect, test} from '@playwright/test';
import {request as httpRequest} from 'node:http';
import {docker, execute} from '../checkout';
import {Containers} from '../errors/container-logs';
import {expectProblem, type Answer} from '../errors/problem';
import {
  AGENT_NAMES, CLIENT, codeGrant, DISCOVERY, expectAccessToken, login, loginWithAnswer, LoginPage, OIDC, passwordsOf, REALM, refusal, renew,
  type TokenAnswer, type Tokens,
} from './login';

// The copy that every test shares: nothing here stops a container. The tests of Keycloak that do are in own-copy-login.ts.
const url = process.env['BASE_URL']!;

// The trace of a failed test would have the password that it wrote.
test.use({trace: 'off'});

/** Node sends the path and the headers as they are. `fetch` would remove `..` and replace Host. */
function send(path: string, {method = 'GET', headers = {}}: {method?: string; headers?: Record<string, string>} = {}): Promise<Answer> {
  return new Promise((resolve, reject) => {
    const {hostname, port} = new URL(url);
    httpRequest({hostname, port, path, method, headers}, (response) => {
      let body = '';
      response.setEncoding('utf8');
      response.on('data', (chunk: string) => (body += chunk));
      response.on('end', () => resolve({status: response.statusCode ?? 0, headers: response.headers as Record<string, string>, body}));
    }).on('error', reject).end();
  });
}

for (const [sent, headers] of Object.entries<Record<string, string>>({
  'the usual Host': {},
  'another Host': {Host: 'other.example.com'},
  'another Host and port': {Host: 'localhost:1'},
  'the headers of a proxy': {'X-Forwarded-Host': 'other.example.com', 'X-Forwarded-Proto': 'https', 'X-Forwarded-Port': '1', Forwarded: 'host=other.example.com;proto=https'},
})) {
  test(`E18_AC1 the login server names the address of the application with ${sent}`, async () => {
    const answer = await send(DISCOVERY, {headers});
    expect(answer.status, answer.body).toBe(200);
    const configuration = JSON.parse(answer.body) as Record<string, string>;
    expect(configuration['issuer']).toBe(`${url}${REALM}`);
    for (const name of ['authorization_endpoint', 'token_endpoint', 'jwks_uri', 'end_session_endpoint']) {
      expect(configuration[name], name).toMatch(new RegExp(`^${url}${OIDC}/`));
    }
  });
}

for (const agent of AGENT_NAMES) {
  test(`E18_AC2 ${agent} logs in with Authorization Code and PKCE and gets an access token with its exact values`, async () => {
    const tokens = await login(url, agent, (await passwordsOf(url))[agent]);
    await expectAccessToken(url, agent, tokens);
  });
}

test('E18_AC2 the login page works in a browser and leads back to the application', async ({page}) => {
  const passwords = await passwordsOf(url);
  const login = new LoginPage(url);
  const failed: string[] = [];
  let ofTheLogin = 0;
  page.on('response', (response) => {
    const {origin, pathname} = new URL(response.url());
    if (origin !== url || response.status() >= 400) {
      failed.push(`${response.status()} ${origin}${pathname}`);
    }
    ofTheLogin += pathname.startsWith('/auth/resources/') ? 1 : 0;
  });
  await page.goto(login.address());
  await page.getByLabel('Username').fill('agent-a');
  await expect(page.getByRole('button', {name: 'Sign In'})).toBeEnabled();
  // Not `fill`, whose failure shows the text, and both at once, so that no failure shows a page with the password in it.
  await page.locator('input[type=password]').evaluate((field, value) => {
    (field as HTMLInputElement).value = value;
    (field as HTMLInputElement).form!.querySelector<HTMLElement>('[type=submit]')!.click();
  }, passwords['agent-a']);
  await page.waitForURL((address) => address.pathname === '/');

  const address = new URL(page.url());
  expect(address.origin).toBe(url);
  expect(address.searchParams.has('code'), 'the address has a code').toBe(true);
  expect(ofTheLogin, 'styles and scripts of the login page').toBeGreaterThan(0);
  expect(failed).toEqual([]);
});

test('E18_AC3 a wrong password gives no code, and the correct one in the same page does', async () => {
  const password = (await passwordsOf(url))['agent-b'];
  const page = new LoginPage(url);
  await page.open();
  // Once: two failures in one second block the agent for a minute, also for the other tests.
  const refused = await page.submit('agent-b', 'not-the-password');
  expect(refused).toEqual({status: 200, location: undefined, hasForm: true});
  await page.submitForCode('agent-b', password);
});

for (const [name, changes] of Object.entries({
  'without PKCE': {code_challenge: undefined, code_challenge_method: undefined},
  'with the PKCE method plain': {code_challenge: 'a'.repeat(43), code_challenge_method: 'plain'},
  // Without a method, the standard says plain.
  'with a PKCE challenge without its method': {code_challenge: 'a'.repeat(43), code_challenge_method: undefined},
})) {
  test(`E18_AC3 a login ${name} shows no login page and gives no code`, async () => {
    const page = new LoginPage(url);
    const {location, hasForm} = await page.ask(changes);
    expect(hasForm, 'the page asks for a password').toBe(false);
    expect(location?.searchParams.has('code') ?? false, 'it gives a code').toBe(false);
    expect(location?.searchParams.get('error')).toBe('invalid_request');
    // The same request with PKCE works.
    await page.open();
  });
}

for (const [name, verifier] of Object.entries({'without the secret of PKCE': undefined, 'with another secret of PKCE': 'b'.repeat(64)})) {
  test(`E18_AC3 a code ${name} gives no token`, async () => {
    const page = new LoginPage(url);
    const code = await page.codeFor('agent-a', (await passwordsOf(url))['agent-a']);
    expect(await refusal(url, {...codeGrant(url, code, page.verifier), code_verifier: verifier})).toEqual({status: 400, hasToken: false});
  });
}

for (const other of [`${url}/other`, `${url}/?next=1`, `${url}/../`, 'https://other.example.com/', url.replace('localhost', '127.0.0.1') + '/']) {
  test(`E18_AC3 the redirect_uri ${other.replace(url, '<url>')} gets no login page and no redirect`, async () => {
    const page = new LoginPage(url);
    expect(await page.ask({redirect_uri: other})).toEqual({status: 400, location: undefined, hasForm: false});
    await page.open();
  });
}

test('E18_AC3 a code gives no token for another redirect_uri', async () => {
  const page = new LoginPage(url);
  const code = await page.codeFor('agent-a', (await passwordsOf(url))['agent-a']);
  expect(await refusal(url, {...codeGrant(url, code, page.verifier), redirect_uri: `${url}/other`})).toEqual({status: 400, hasToken: false});
});

test('E18_AC3 the grant password gives no token with the correct password', async () => {
  const password = (await passwordsOf(url))['agent-a'];
  const {status, hasToken} = await refusal(url, {grant_type: 'password', client_id: CLIENT, username: 'agent-a', password, scope: 'openid'});
  expect(hasToken).toBe(false);
  expect([400, 401]).toContain(status);
  // The password is correct.
  await new LoginPage(url).codeFor('agent-a', password);
});

/** E18_AC7. Keycloak counts whole seconds, and one can end between the token and the answer. E18_AC2 checks the exact 300 in the token. */
function expectTimes({status, expiresIn, refreshExpiresIn}: TokenAnswer): void {
  expect(status, 'status of the answer with the tokens').toBe(200);
  expect([299, 300], 'expires_in').toContain(expiresIn);
  expect(refreshExpiresIn, 'refresh_expires_in').toBeGreaterThanOrEqual(1795);
  expect(refreshExpiresIn, 'refresh_expires_in').toBeLessThanOrEqual(1800);
}

async function renewed(tokens: Tokens): Promise<Tokens> {
  const {answer, tokens: next} = await renew(url, tokens);
  expectTimes(answer);
  expect(next !== undefined && next.refresh !== tokens.refresh, 'a new renewal token').toBe(true);
  return next!;
}

test('E18_AC7 a session is valid for 30 minutes from the login and from each renewal, which gives a new renewal token', async () => {
  const first = await loginWithAnswer(url, 'agent-b', (await passwordsOf(url))['agent-b']);
  expectTimes(first.answer);
  const second = await renewed(first.tokens);
  await expectAccessToken(url, 'agent-b', second);
  await expectAccessToken(url, 'agent-b', await renewed(second));
});

test('E18_AC7 a renewal token that was already used gives invalid_grant and ends the session', async () => {
  const password = (await passwordsOf(url))['agent-a'];
  const [first, other] = [await login(url, 'agent-a', password), await login(url, 'agent-a', password)];
  // The last one that was used: a server that lets a token be used twice still refuses the ones before it.
  const used = await renewed(first);
  const newest = await renewed(used);
  const refused = {answer: {status: 400, error: 'invalid_grant', expiresIn: undefined, refreshExpiresIn: undefined}, hasTokens: false};
  for (const [name, tokens] of [['the used one', used], ['the newest one, which nobody used', newest]] as const) {
    const {answer, tokens: next} = await renew(url, tokens);
    expect({answer, hasTokens: next !== undefined}, name).toEqual(refused);
  }
  // Only this session ended: the agent has another one, from its own login.
  await renewed(other);
});

test('E18_AC7 a session ends after at most 10 hours', async () => {
  const {ids} = await Containers.of(Number(new URL(url).port));
  // No test can wait for them. This is the file that the server reads at each start, with names in the place of the passwords.
  const realm = JSON.parse(await docker('exec', ids.keycloak[0], 'cat', '/opt/keycloak/data/import/northgate-realm.json')) as Record<string, unknown>;
  expect(realm['realm']).toBe('northgate');
  expect(realm['ssoSessionMaxLifespan'], 'seconds').toBe(36_000);
});

const CLOSED = [
  '/auth', '/auth/', '/auth/admin/', '/auth/admin/master/console/',
  '/auth/realms/master/.well-known/openid-configuration', '/auth/realms/master/protocol/openid-connect/token',
  REALM, `${REALM}/account`, `${REALM}/clients-registrations/openid-connect`, '/auth/metrics', '/auth/health',
];
// From an address that is open to one that is not.
const UP = [
  [`${OIDC}/`, 2, 'account'], [`${OIDC}/`, 2, 'clients-registrations/openid-connect'], [`${OIDC}/`, 3, 'master/protocol/openid-connect/certs'],
  [`${OIDC}/`, 4, 'admin/'], ['/auth/resources/', 1, 'admin/'], ['/auth/resources/', 1, 'metrics'], ['/auth/resources/', 1, 'health'],
  ['/auth/resources/', 1, ''], [`${REALM}/login-actions/`, 1, 'account'], [`${REALM}/.well-known/`, 1, ''],
] as const;
for (const path of [
  ...CLOSED,
  ...['..', '%2e%2e', '%2E.'].flatMap((up) => UP.map(([open, levels, closed]) => open + `${up}/`.repeat(levels) + closed)),
]) {
  test(`E18_AC5 ${path} is not there`, async () => {
    for (const method of ['GET', 'POST']) {
      expectProblem(await send(path, {method}), 404, 'NOT_FOUND');
    }
  });
}

test('E18_AC5 Keycloak has no administrator, also for the other containers', async () => {
  const {ids} = await Containers.of(Number(new URL(url).port));
  const [keycloak] = ids.keycloak;
  const variables = JSON.parse(await docker('inspect', '--format', '{{json .Config.Env}}', keycloak)) as string[];
  // Only the names: two of the values are passwords.
  const names = variables.map((variable) => variable.split('=')[0]);
  expect(names).toContain('AGENT_A_PASSWORD');
  expect(names.filter((name) => /ADMIN/i.test(name)), 'variables that create an administrator').toEqual([]);

  // Without Nginx in between.
  const ask = async (path: string) => (await execute('docker', [
    'exec', ids.api[0], 'wget', '-S', '-T', '5', '-O', '/dev/null', `http://keycloak:8080${path}`,
  ])).output;
  expect(await ask(DISCOVERY)).toMatch(/HTTP\/1\.1 200/);
  for (const path of ['/auth/admin/', '/auth/admin/master/console/', '/auth/admin/realms', '/auth/admin/realms/northgate/users']) {
    expect(await ask(path), path).toMatch(/HTTP\/1\.1 404/);
  }
});
