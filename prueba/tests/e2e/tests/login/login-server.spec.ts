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
  // The answer and not the address of the page: the application changes that one at once.
  const back = page.waitForResponse((response) => response.request().isNavigationRequest() && new URL(response.url()).pathname === '/');
  // Not `fill`, whose failure shows the text, and both at once, so that no failure shows a page with the password in it.
  await page.locator('input[type=password]').evaluate((field, value) => {
    (field as HTMLInputElement).value = value;
    (field as HTMLInputElement).form!.querySelector<HTMLElement>('[type=submit]')!.click();
  }, passwords['agent-a']);

  const address = new URL((await back).url());
  await expect(page.getByText('Service: available'), 'the application').toBeVisible({timeout: 10_000});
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

// Keycloak adds the first six to every realm that does not name them, and _system when it needs one for its own pages.
const NAMED_IN_THE_REALM = ['account', 'account-console', 'admin-cli', 'broker', 'realm-management', 'security-admin-console'];
const CLIENTS_OF_KEYCLOAK = [...NAMED_IN_THE_REALM, '_system'];
const WITHOUT_PKCE = {code_challenge: undefined, code_challenge_method: undefined};
// Where these clients lead back to, when they are open, and our own address.
const THEIR_ADDRESSES = [`${url}${REALM}/account/`, `${url}/auth/admin/northgate/console/`, `${url}/`];

/** Keycloak makes the client _system when it needs one, for example for this page. */
async function makeSystemClient(): Promise<void> {
  expect((await new LoginPage(url).logout()).status, 'the page that asks before a logout').toBe(200);
}

/** Before each of many requests to the login: fewer than its 50 per second, so that they leave the limit to the other tests. */
const slowly = () => new Promise((resolve) => setTimeout(resolve, 25));

/** What a client of Keycloak gets for a login at each address. The page has a session or not. */
async function loginsOf(client: string, pageOf: () => LoginPage, addresses = THEIR_ADDRESSES): Promise<Record<string, unknown>> {
  const answers: Record<string, unknown> = {};
  for (const address of addresses) {
    for (const [name, changes] of Object.entries({'with PKCE': {}, 'without PKCE': WITHOUT_PKCE})) {
      await slowly();
      const {status, location, hasForm} = await pageOf().ask({client_id: client, redirect_uri: address, ...changes});
      // Not the location itself: it can have a code.
      answers[`${address.replace(url, '<url>')} ${name}`] = {status, redirects: location !== undefined, hasForm};
    }
  }
  return answers;
}

const allRefused = (addresses = THEIR_ADDRESSES) => Object.fromEntries(addresses.flatMap((address) => ['with PKCE', 'without PKCE'].map(
  (name) => [`${address.replace(url, '<url>')} ${name}`, {status: 400, redirects: false, hasForm: false}])));

for (const client of CLIENTS_OF_KEYCLOAK) {
  test(`E18_AC3 the grant password of the client ${client} gives no token with the correct password`, async () => {
    const password = (await passwordsOf(url))['agent-a'];
    if (client === '_system') {
      await makeSystemClient();
    }
    expect(await refusal(url, {grant_type: 'password', client_id: client, username: 'agent-a', password, scope: 'openid'}))
      .toEqual({status: 401, hasToken: false});
  });

  test(`E18_AC3 the client ${client} shows no login page and leads nowhere, with PKCE and without it`, async () => {
    if (client === '_system') {
      await makeSystemClient();
    }
    expect(await loginsOf(client, () => new LoginPage(url))).toEqual(allRefused());
  });
}

test('E18_AC3 a session that is open gives no code to the clients of Keycloak', async () => {
  const page = new LoginPage(url);
  await page.codeFor('agent-a', (await passwordsOf(url))['agent-a']);
  // The three that have a login page, each with its own address.
  const [account, console] = THEIR_ADDRESSES;
  for (const [client, address] of [['account', account], ['account-console', account], ['security-admin-console', console]]) {
    expect(await loginsOf(client, () => page, [address]), client).toEqual(allRefused([address]));
  }
  // The session is still open: our client gets a code without a password.
  expect((await page.ask()).location?.searchParams.has('code'), 'a code for the application').toBe(true);
});

test('E18_AC3 a session that is open gives no code without PKCE, and no token in the address', async () => {
  const page = new LoginPage(url);
  await page.codeFor('agent-b', (await passwordsOf(url))['agent-b']);
  const plain = {code_challenge: 'a'.repeat(43), code_challenge_method: 'plain'};
  const attempts: Record<string, Record<string, string | undefined>> = {
    'without PKCE': WITHOUT_PKCE, 'method plain': plain, 'another redirect_uri': {redirect_uri: `${url}/other`},
  };
  for (const type of ['token', 'id_token token', 'code id_token token']) {
    attempts[`response_type ${type}`] = {response_type: type, nonce: 'nonce-of-the-test', ...WITHOUT_PKCE};
  }
  const given: string[] = [];
  for (const [name, changes] of Object.entries(attempts)) {
    await slowly();
    const {location, hasForm} = await page.ask(changes);
    const names = [...(location?.searchParams.keys() ?? []), ...new URLSearchParams(location?.hash.slice(1)).keys()];
    given.push(...names.filter((one) => ['code', 'access_token', 'id_token'].includes(one)).map((one) => `${name}: ${one}`));
    expect(hasForm, `${name}: a form`).toBe(false);
  }
  expect(given).toEqual([]);
  expect((await page.ask()).location?.searchParams.has('code'), 'the same request with PKCE gives a code').toBe(true);
});

test('E18_AC3 the realm names the six clients of Keycloak, and only the one of the application is on', async () => {
  const {ids} = await Containers.of(Number(new URL(url).port));
  const realm = JSON.parse(await docker('exec', ids.keycloak[0], 'cat', '/opt/keycloak/data/import/northgate-realm.json')) as {
    clients: {clientId: string; enabled?: boolean}[];
  };
  expect(Object.fromEntries(realm.clients.map(({clientId, enabled}) => [clientId, enabled])))
    .toEqual({[CLIENT]: true, ...Object.fromEntries(NAMED_IN_THE_REALM.map((client) => [client, false]))});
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

/** What a renewal token of a session that ended gives. */
async function expectEnded(tokens: Tokens): Promise<void> {
  const {answer, tokens: next} = await renew(url, tokens);
  expect({status: answer.status, error: answer.error, hasTokens: next !== undefined}, 'a renewal after the logout')
    .toEqual({status: 400, error: 'invalid_grant', hasTokens: false});
}

test('E18_AC5 a logout with id_token_hint ends the session and leads back to the application', async () => {
  const page = new LoginPage(url);
  const tokens = await login(url, 'agent-a', (await passwordsOf(url))['agent-a'], page);
  const {status, location} = await page.logout({id_token_hint: tokens.id, post_logout_redirect_uri: `${url}/`});
  expect({status, address: `${location?.origin}${location?.pathname}`}).toEqual({status: 302, address: `${url}/`});
  await expectEnded(tokens);
});

test('E19_AC1 at http://localhost no cookie of the login server is marked Secure, which Safari would not keep, and all are SameSite=Lax', async () => {
  expect(new URL(url).protocol + new URL(url).hostname).toBe('http:localhost');
  const page = new LoginPage(url);
  const tokens = await login(url, 'agent-a', (await passwordsOf(url))['agent-a'], page);
  expect((await page.logout({id_token_hint: tokens.id, post_logout_redirect_uri: `${url}/`})).status, 'status of the logout').toBe(302);
  expect(page.cookiesSet.length, 'answers of the login page, the login and the logout').toBe(3);
  const [ofThePage, ofTheLogin] = page.cookiesSet;
  expect(ofThePage.length, 'cookies of the login page').toBeGreaterThan(0);
  expect(ofTheLogin.length, 'cookies of the login').toBeGreaterThan(0);
  const all = page.cookiesSet.flat();
  expect(all).toEqual(all.map((cookie) => `${cookie.split(';')[0]}; samesite=lax`));
});

test('E18_AC5 a logout without id_token_hint asks first, and its form ends the session', async () => {
  const page = new LoginPage(url);
  const tokens = await login(url, 'agent-b', (await passwordsOf(url))['agent-b'], page);
  expect(await page.logout()).toEqual({status: 200, location: undefined, hasForm: true});
  // Only the question does not end it.
  const newest = await renewed(tokens);
  expect(await page.confirmLogout()).toEqual({status: 200, location: undefined, hasForm: false});
  await expectEnded(newest);
});

test('E18_AC3 E18_AC5 after a login in one tab the login page of another tab goes to the application by itself', async ({page, context}) => {
  const password = (await passwordsOf(url))['agent-a'];
  const other = await context.newPage();
  for (const tab of [page, other]) {
    await tab.goto(new LoginPage(url).address());
    await expect(tab.getByRole('button', {name: 'Sign In'})).toBeEnabled();
  }
  await page.getByLabel('Username').fill('agent-a');
  // The request and not the address of the tab: the application changes that one at once.
  const back = [page, other].map(async (tab) => {
    const request = await tab.waitForRequest((one) => one.isNavigationRequest() && one.url().startsWith(`${url}/?`), {timeout: 20_000});
    return new URL(request.url()).searchParams.has('code');
  });
  // Not `fill`, whose failure shows the text, and both at once, so that no failure shows a page with the password in it.
  await page.locator('input[type=password]').evaluate((field, value) => {
    (field as HTMLInputElement).value = value;
    (field as HTMLInputElement).form!.querySelector<HTMLElement>('[type=submit]')!.click();
  }, password);
  expect(await Promise.all(back), 'both tabs come back with a code').toEqual([true, true]);
});

const CLOSED = [
  '/auth', '/auth/', '/auth/admin/', '/auth/admin/master/console/',
  '/auth/realms/master/.well-known/openid-configuration', '/auth/realms/master/protocol/openid-connect/token',
  REALM, `${REALM}/account`, `${REALM}/clients-registrations/openid-connect`, '/auth/metrics', '/auth/health',
  // Keycloak could read `..;` as `..`.
  '/auth/resources/..;/admin/', '/auth/resources/%2e%2e;/admin/', '/auth/resources/..%3b/admin/', `${REALM}/login-actions/..;/account`,
  // Addresses of the realm that no login needs, also next to the ones that it needs.
  ...['action-token', 'required-action', 'reset-credentials', 'registration', 'first-broker-login', 'authenticate/', 'authenticate/x', 'restart;x']
    .map((name) => `${REALM}/login-actions/${name}`),
  ...['uma2-configuration', 'oauth-authorization-server', 'openid-configuration/', 'openid-configuration%0a'].map((name) => `${REALM}/.well-known/${name}`),
  ...[
    'oauth/oob', 'userinfo', 'revoke', 'token/introspect', 'auth/device', 'login-status-iframe.html', 'token/', 'token;x', 'token%0a',
    'registrations', 'forgot-credentials', 'ext/par/request', 'ext/ciba/auth', '3p-cookies/step1.html', 'certs/', 'logout/backchannel-logout',
  ].map((name) => `${OIDC}/${name}`),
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

test('E18_AC5 of the addresses that the configuration names only the ones of a login are there', async () => {
  const configuration = JSON.parse((await send(DISCOVERY)).body) as Record<string, unknown>;
  const addresses = JSON.stringify(configuration).match(/https?:[^"]+/g)!.map((address) => new URL(address).pathname);
  const open = ['auth', 'token', 'certs', 'logout'].map((name) => `${OIDC}/${name}`);
  expect(addresses).toEqual(expect.arrayContaining(open));
  const closed = [...new Set(addresses)].filter((path) => !open.includes(path));
  expect(closed.length).toBeGreaterThan(0);
  const answers = await Promise.all(closed.map(async (path) => [path, (await send(path)).headers['content-type']]));
  expect(Object.fromEntries(answers)).toEqual(Object.fromEntries(closed.map((path) => [path, 'application/problem+json'])));
  for (const path of closed) {
    expectProblem(await send(path), 404, 'NOT_FOUND');
  }
});

for (const path of [`/auth/realms/master/..%2fnorthgate/.well-known/openid-configuration`, `/auth/admin/..%2frealms/northgate/.well-known/openid-configuration`]) {
  test(`E18_AC5 ${path} never arrives at Keycloak as it was sent`, async () => {
    const answer = await send(path);
    // Closed, or the address that Nginx checked.
    if (answer.status === 200) {
      expect((JSON.parse(answer.body) as {issuer: string}).issuer).toBe(`${url}${REALM}`);
    } else {
      expectProblem(answer, 404, 'NOT_FOUND');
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
