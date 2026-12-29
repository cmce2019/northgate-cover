import {readFileSync} from 'node:fs';
import {join} from 'node:path';
import {expect, test as base, type Page, type Route} from '@playwright/test';
import {parse} from 'yaml';
import {execute} from '../checkout';
import {type HttpRequest, answersOf} from '../errors/many-requests';
import {type Answer, expectProblem} from '../errors/problem';
import {byName} from '../order';
import {git} from '../terraform/repository';
import {ADDRESS, atTheLogin, EntraId, LOGIN, logIn, LOGOUT, NAME} from './entra';
import {API, compose, configuration, FOLDER, type Host, HOSTS, ISSUER, PAGE, RemotePages, SHOP, SILENT, TENANT} from './remote-page';

/*
 * extras/infra/page: the page of this machine with a backend and a login server at other addresses (E13). Both are simulated, and no
 * request leaves this machine. So nothing here shows that it works with Azure: a person sees that (E13_AC6).
 */
const pages = new RemotePages();
const TIME_TO_START = 10 * 60_000;

const test = base.extend<{entra: EntraId}>({
  baseURL: async ({}, use) => use(pages.url()),
  // The first one: before a page asks for anything.
  entra: [async ({context, baseURL}, use) => use(await EntraId.of(context, baseURL!)), {auto: true}],
});
// A trace would keep the tokens.
test.use({trace: 'off'});

test.beforeAll(async () => {
  test.setTimeout(TIME_TO_START);
  await pages.start();
});

test.afterAll(async () => {
  test.setTimeout(2 * 60_000);
  await pages.delete();
});

const ask = async (host: Host | 'local', method: string, path: string, headers: Record<string, string> = {}, body?: string): Promise<Answer> =>
  (await answersOf(pages.url(host), [{method, path, headers, body}]))[0];

// E13_AC4: Compose

test('E13_AC4 Compose starts only web, with the image of the page, one port and no fixed name', async () => {
  const {services} = await configuration();
  expect(Object.keys(services)).toEqual(['web']);
  expect(services.web).toMatchObject({build: {context: join(FOLDER, '../../../prueba/src/frontend')}, read_only: true});
  expect(services.web.ports).toEqual([expect.objectContaining({target: 8080, published: '8080'})]);
  // Each question keeps the instance in Azure awake, which costs more.
  expect(services.web.healthcheck).toMatchObject({interval: '1m0s', start_interval: '1s'});

  const text = parse(readFileSync(join(FOLDER, 'compose.yaml'), 'utf8')) as {name?: string; services: Record<string, object>};
  expect(text.name).toBeUndefined();
  expect(Object.keys(text.services.web)).not.toEqual(expect.arrayContaining(['container_name']));
  expect(Object.keys(text.services.web)).not.toEqual(expect.arrayContaining(['image']));
});

const SETTINGS = {API_HOST: HOSTS.right, LOGIN_TENANT: TENANT, WEB_CLIENT_ID: PAGE, API_CLIENT_ID: API};

test('E13_AC4 Compose names each of the four settings that is missing or empty, and does not start', async () => {
  expect((await compose(['config', '--quiet'], SETTINGS)).code).toBe(0);
  for (const name of Object.keys(SETTINGS)) {
    const without = Object.fromEntries(Object.entries(SETTINGS).filter(([other]) => other !== name));
    for (const settings of [without, {...without, [name]: ''}]) {
      // `config` reads the settings as `up` does, but a wrong file would not start a page that stays.
      const result = await compose(['config', '--quiet'], settings);
      expect(result.code, result.output).not.toBe(0);
      expect(Object.keys(SETTINGS).filter((other) => result.output.includes(other)), result.output).toEqual([name]);
    }
  }
});

test('E13_AC4 Git ignores the file with the four settings', async () => {
  expect((await git(FOLDER, 'check-ignore', '--no-index', '.env')).code).toBe(0);
  expect((await git(FOLDER, 'check-ignore', '--no-index', 'compose.yaml')).code).toBe(1);
  // Nor does the image of extras/infra/check.sh get it.
  expect(readFileSync(join(FOLDER, '../.dockerignore'), 'utf8').split('\n')).toEqual(expect.arrayContaining([expect.stringMatching(/^(\*\*\/|page\/)\.env$/)]));
});

// E13_AC4: the way to the backend

test('E13_AC4 the API gets each request over TLS with its own name, the ID of Nginx and the token as it was sent', async () => {
  const token = 'Bearer invented.token-of_the.tests';
  const answer = await ask('right', 'GET', '/api/v1/policies?q=remote-text', {Authorization: token, 'X-Correlation-Id': 'chosen-by-the-client'});

  expect(answer.headers['x-correlation-id']).toMatch(/^[0-9a-f]{32}$/);
  const got = (await pages.received()).filter(({url}) => url === '/api/v1/policies?q=remote-text');
  expect(got).toHaveLength(1);
  expect(got[0]).toMatchObject({servername: HOSTS.right, method: 'GET', headers: {host: HOSTS.right, 'x-correlation-id': answer.headers['x-correlation-id'], authorization: token}});
  // Nothing in the API reads the address of the client or of the page, so it stays on this machine.
  expect(Object.keys(got[0].headers).filter((name) => ['x-forwarded-for', 'x-forwarded-proto'].includes(name))).toEqual([]);
  // The error of the API passes unchanged.
  expectProblem(answer, 401, 'UNAUTHENTICATED');
  expect((JSON.parse(answer.body) as {detail: string}).detail).toBe('From the simulated backend.');
});

for (const [host, reason] of [['wrongName', 'a certificate for another name'], ['wrongAuthority', 'a certificate of another authority'], ['closed', 'nobody who answers']] as const) {
  test(`E13_AC4 ${reason} gives 503 in the format of the API, and the server gets no request`, async () => {
    const path = `/api/v1/policies?from=${host}`;
    const answer = await ask(host, 'POST', path, {Authorization: 'Bearer invented', 'Content-Type': 'application/json'}, '{}');
    expectProblem(answer, 503, 'SERVICE_UNAVAILABLE');

    // The same request with the right certificate arrives, so what did not arrive would be here.
    await ask('right', 'POST', path, {Authorization: 'Bearer invented', 'Content-Type': 'application/json'}, '{}');
    expect((await pages.received()).filter(({url}) => url === path).map(({servername}) => servername)).toEqual([HOSTS.right]);
  });
}

const LARGE = {'X-Large': 'a'.repeat(60_000)};
const SAME_ERRORS: [string, HttpRequest, number, string][] = [
  ['a body over 64 KB', {method: 'POST', path: '/api/v1/quotes', body: 'a'.repeat(64 * 1024 + 1)}, 400, 'MALFORMED_REQUEST'],
  ['a header that is too large', {method: 'GET', path: '/api/v1/quotes', headers: LARGE}, 400, 'MALFORMED_REQUEST'],
  ['an address that is too long', {method: 'GET', path: `/api/v1/${'a'.repeat(40_000)}`}, 400, 'MALFORMED_REQUEST'],
  ['a method that Nginx does not know there', {method: 'TRACE', path: '/api/v1/quotes'}, 405, 'METHOD_NOT_ALLOWED'],
  ['a POST to the page', {method: 'POST', path: '/'}, 405, 'METHOD_NOT_ALLOWED'],
  ['/api', {method: 'GET', path: '/api'}, 404, 'NOT_FOUND'],
  ['a part of Keycloak that was never open', {method: 'GET', path: '/auth/admin'}, 404, 'NOT_FOUND'],
  ['no backend', {method: 'GET', path: '/api/v1/quotes'}, 503, 'SERVICE_UNAVAILABLE'],
  ['no backend, for an address with the end of a file', {method: 'GET', path: '/api/v1/quotes.css'}, 503, 'SERVICE_UNAVAILABLE'],
];

/** Everything that a client sees, without what is new in each answer. */
const seen = ({status, headers, body}: Answer) => {
  const {date, 'x-correlation-id': id, ...others} = headers;
  return {status, headers: others, body: body.replaceAll(id, '<id>')};
};

for (const [name, request, status, code] of SAME_ERRORS) {
  test(`E13_AC4 the error for ${name} is the one of ./run.sh`, async () => {
    // `closed` has no backend, as `local`.
    const [remote] = await answersOf(pages.url('closed'), [request]);
    const [local] = await answersOf(pages.url('local'), [request]);
    expectProblem(remote, status, code);
    expect(seen(remote)).toEqual(seen(local));
  });
}

test('E13_AC4 the error for too many requests is the one of ./run.sh', async () => {
  const refused: Answer[] = [];
  for (const host of ['closed', 'local'] as const) {
    const all = await answersOf(pages.url(host), Array.from({length: 400}, () => ({method: 'GET', path: '/api/v1/quotes'})));
    // The first ones are not refused.
    expect(all.filter(({status}) => status === 503).length, host).toBeGreaterThanOrEqual(100);
    refused.push(all.find(({status}) => status === 429)!);
  }
  expectProblem(refused[0], 429, 'RATE_LIMITED');
  expect(seen(refused[0])).toEqual(seen(refused[1]));
});

test('E13_AC4 there is no Keycloak: its addresses give the 404 of /api', async () => {
  for (const path of ['/auth', '/auth/realms/northgate/.well-known/openid-configuration', '/auth/realms/northgate/protocol/openid-connect/token']) {
    const answer = await ask('right', 'GET', path);
    expectProblem(answer, 404, 'NOT_FOUND');
    expect(seen(answer).body).toBe(seen(await ask('right', 'GET', '/api')).body);
  }
});

test('E13_AC4 the access log has the fields of ./run.sh, without the query, the token and the health', async () => {
  const lines: Record<string, unknown>[] = [];
  for (const host of ['right', 'local'] as const) {
    const answer = await ask(host, 'GET', '/api/v1/policies?q=text-of-a-search', {Authorization: 'Bearer invented-for-the-log', Referer: `${pages.url(host)}/?q=text-of-a-search`});
    let line: Record<string, unknown> | undefined;
    await expect.poll(async () => {
      line = (await pages.lines(host)).find(({correlationId}) => correlationId === answer.headers['x-correlation-id']);
      return line !== undefined;
    }, {message: `the line of ${host}`}).toBe(true);
    expect(line).toMatchObject({event: 'request', method: 'GET', path: '/api/v1/policies', status: answer.status});
    lines.push(line!);
  }
  expect(Object.keys(lines[0])).toEqual(Object.keys(lines[1]));
  const all = JSON.stringify(await pages.lines('right'));
  expect(all).not.toContain('text-of-a-search');
  expect(all).not.toContain('invented-for-the-log');
  // Docker has asked for the health since the start.
  expect((await pages.lines('right')).filter(({path, status}) => path === '/api/v1/health' && status === 200)).toEqual([]);
});

test('E13_AC4 nothing that Nginx writes has the text of a search when the backend cannot be reached', async () => {
  for (const host of ['closed', 'wrongName'] as const) {
    const asked = async (marker: string) => {
      const answer = await ask(host, 'GET', `/api/v1/policies?q=${marker}-asked`, {Referer: `${pages.url(host)}/policies?q=${marker}-referer`});
      expectProblem(answer, 503, 'SERVICE_UNAVAILABLE');
      return answer.headers['x-correlation-id'];
    };
    // Nginx writes the error of a request before its line. With the line of the second one, all of the first one is there.
    const ids = [await asked('text-of-a-search'), await asked('another-search')];
    let output = '';
    await expect.poll(async () => {
      output = await pages.output(host);
      return ids.map((id) => output.split('\n').some((line) => line.includes(id) && line.includes('"status":503')));
    }, {message: `the lines of ${host}`}).toEqual([true, true]);
    expect(output.split('\n').filter((line) => /text-of-a-search|another-search/.test(line)), `lines of ${host} with the text`).toEqual([]);
  }
});

test('E13_AC4 a backend that does not answer gives 503 after about 10 s', async () => {
  const start = Date.now();
  const answer = await ask('right', 'GET', SILENT);
  const seconds = (Date.now() - start) / 1000;
  expectProblem(answer, 503, 'SERVICE_UNAVAILABLE');
  expect(seconds).toBeGreaterThanOrEqual(9);
  expect(seconds).toBeLessThanOrEqual(15);
  // It was there and took the request, once.
  expect((await pages.received()).filter(({url}) => url === SILENT)).toHaveLength(1);
  // extras/infra/page/README.md says what this number means.
  await expect.poll(async () => (await pages.lines('right')).find(({correlationId}) => correlationId === answer.headers['x-correlation-id']))
    .toMatchObject({path: SILENT, status: 503, upstreamStatus: '504'});
});

test('E13_AC4 the command of the README names why the backend cannot be reached, without a token', async () => {
  const command = /compose\.yaml exec (?:-T )?web \\\n\s*sh -c '([^']+)'/.exec(readFileSync(join(FOLDER, 'README.md'), 'utf8'))?.[1];
  expect(command, 'the command in extras/infra/page/README.md').toBeDefined();
  expect(command).not.toMatch(/authorization|bearer/i);
  const run = async (host: Host) => execute('docker', ['exec', await pages.containerOf(host), 'sh', '-c', command!]);

  expect(await run('right')).toMatchObject({code: 0, output: ''});
  for (const [host, reason] of [['wrongName', /certificate/i], ['wrongAuthority', /certificate/i], ['closed', /connect/i]] as const) {
    const {code, output} = await run(host);
    expect(code, host).not.toBe(0);
    expect(output, host).toMatch(reason);
  }
});

// E13_AC9: the settings of the login and the headers of the page

test('E13_AC9 the page gets the settings of the login, which nobody keeps', async () => {
  const answer = await ask('right', 'GET', '/login.json');
  expect(answer.status).toBe(200);
  expect(answer.headers['content-type']).toMatch(/^application\/json/);
  expect(answer.headers['cache-control']).toBe('no-store');
  expect(Object.keys(answer.headers)).toContain('date');
  expect(JSON.parse(answer.body)).toEqual({issuer: ISSUER, clientId: PAGE, scope: `openid profile offline_access api://${API}/access`});
});

test('E13_AC9 the page has the security headers of ./run.sh, and may also ask the login server', async () => {
  const policyOf = (answer: Answer) => (answer.headers['content-security-policy'] ?? 'none').split(';').map((part) => part.trim()).filter((part) => part !== '').toSorted(byName);
  const script = /<script\b[^>]*\ssrc="([^"]+\.js)"/.exec((await ask('right', 'GET', '/')).body)?.[1];
  for (const path of ['/', '/policies', '/login.json', '/favicon.ico', `/${script}`]) {
    const [remote, local] = [await ask('right', 'GET', path), await ask('local', 'GET', path)];
    expect(remote.status, path).toBe(200);
    expect(policyOf(remote), path).toEqual([...policyOf(local), `connect-src 'self' ${LOGIN}`].toSorted(byName));
    for (const name of ['x-content-type-options', 'referrer-policy']) {
      expect(remote.headers[name], `${name} of ${path}`).toBe(local.headers[name]);
      expect(remote.headers[name], `${name} of ${path}`).toBeDefined();
    }
  }
});

// E13_AC9: the login

const inHeader = (page: Page, name: string) => page.getByRole('banner').getByText(name, {exact: true});
const logOutButton = (page: Page) => page.getByRole('button', {name: 'Log out', exact: true});
const shop = (page: Page) => page.getByText(SHOP).first();

/** What the browser refuses because of the Content-Security-Policy of the page, and errors of the page. */
async function watch(page: Page): Promise<string[]> {
  const blocked: string[] = [];
  await page.exposeFunction('blockedByThePolicy', (text: string) => blocked.push(text));
  await page.addInitScript(() => document.addEventListener('securitypolicyviolation', (event) =>
    (window as unknown as {blockedByThePolicy: (text: string) => void}).blockedByThePolicy(`${event.violatedDirective} ${event.blockedURI}`)));
  return blocked;
}

/** The requests of the page, and whether one that is not for the API has the access token. */
function tokensSent(page: Page, entra: EntraId): {toTheApi: boolean[]; elsewhere: string[]} {
  const sent = {toTheApi: [] as boolean[], elsewhere: [] as string[]};
  page.on('request', (request) => {
    const url = new URL(request.url());
    const headers = request.headers();
    if (url.origin === pages.url() && url.pathname.startsWith('/api/')) {
      // The health is asked without a login.
      if (url.pathname !== '/api/v1/health') {
        sent.toTheApi.push(headers['authorization'] === `Bearer ${entra.newest}`);
      }
      return;
    }
    const all = request.url() + JSON.stringify(headers) + (request.postData() ?? '');
    if (entra.access.some((token) => all.includes(token)) || headers['authorization'] !== undefined) {
      sent.elsewhere.push(url.origin + url.pathname);
    }
  });
  return sent;
}

test('E13_AC9 after a click at the login server the page shows the name and the wanted page, and only the API gets the token', async ({page, entra}) => {
  const blocked = await watch(page);
  const sent = tokensSent(page, entra);
  await page.goto('/policies?q=remote');
  await atTheLogin(page);
  expect(entra.grants, 'tokens before the click').toEqual([]);

  await page.getByRole('link', {name: 'Sign in to your account'}).click();

  await expect(inHeader(page, NAME)).toBeVisible({timeout: 15_000});
  await expect(shop(page)).toBeVisible();
  expect(await page.evaluate(() => location.pathname + location.search)).toBe('/policies?q=remote');
  expect(entra.grants).toEqual(['authorization_code']);

  expect(sent.toTheApi.length, 'requests to the API').toBeGreaterThan(0);
  expect(sent.toTheApi.every((right) => right), 'each one has the access token').toBe(true);
  expect(sent.elsewhere, 'other addresses that got it').toEqual([]);
  const arrived = (await pages.received()).filter(({url}) => url.startsWith('/api/v1/policies?') && url.includes('q=remote') && !url.includes('remote-text'));
  expect(arrived.length).toBeGreaterThan(0);
  expect(arrived.every(({headers}) => headers.authorization === `Bearer ${entra.newest}`), 'the backend got the same token').toBe(true);
  expect(entra.elsewhere, 'other servers').toEqual([]);
  expect(blocked, 'blocked by the Content-Security-Policy').toEqual([]);

  // The address of the person is in both tokens. No page shows it.
  await expect(page.getByText(ADDRESS.split('@')[0])).toHaveCount(0);
});

test('E13_AC9 no token is in localStorage, sessionStorage, a cookie or the address', async ({page, entra}) => {
  await logIn(page, '/policies');
  await expect(shop(page)).toBeVisible({timeout: 15_000});

  const kept = await page.evaluate(() => ({local: {...localStorage} as Record<string, string>, session: {...sessionStorage} as Record<string, string>, address: location.href, state: JSON.stringify(history.state)}));
  expect(Object.keys(kept.local)).toEqual([]);
  expect(Object.keys(kept.session).filter((name) => !['nonce', 'PKCE_verifier'].includes(name))).toEqual([]);
  const all = JSON.stringify(kept) + JSON.stringify(await page.context().cookies());
  expect(entra.secrets.length).toBe(3);
  expect(entra.secrets.some((secret) => all.includes(secret)), 'a token is kept').toBe(false);
});

test('E13_AC9 after 75 minutes the page renews the token without a new login', async ({page, entra}) => {
  await page.clock.install();
  await logIn(page, '/policies');
  await expect(shop(page)).toBeVisible({timeout: 15_000});
  const first = entra.newest;
  const logins = entra.asked.filter((one) => one.includes('/authorize')).length;

  await page.clock.fastForward('01:15:00');
  await page.getByRole('link', {name: 'Quotes', exact: true}).click();
  await expect.poll(() => entra.grants).toEqual(['authorization_code', 'refresh_token']);
  expect(entra.newest !== first, 'another token').toBe(true);
  await expect.poll(async () => (await pages.received()).some(({url, headers}) => url.startsWith('/api/v1/quotes') && headers.authorization === `Bearer ${entra.newest}`),
    {message: 'the API gets the new token'}).toBe(true);
  await expect(inHeader(page, NAME)).toBeVisible();
  expect(entra.asked.filter((one) => one.includes('/authorize')).length).toBe(logins);
});

test('E13_AC9 when the login server refuses the renewal, the page says that the session has ended', async ({page, entra}) => {
  await page.clock.install();
  await logIn(page, '/policies');
  await expect(shop(page)).toBeVisible({timeout: 15_000});
  entra.refusesRenewals = true;

  await page.clock.fastForward('01:15:00');
  await page.getByRole('link', {name: 'Quotes', exact: true}).click();
  await expect(page.getByText('Your session has ended. Log in again to continue.').first()).toBeVisible();
  await expect(inHeader(page, NAME)).toHaveCount(0);
  expect(entra.grants).toEqual(['authorization_code', 'refresh_token']);
});

const FALSE_ISSUERS: [string, string][] = [
  ['another tenant', ISSUER.replace(TENANT, '00000000-0000-0000-0000-00000000000d')],
  ['every tenant', ISSUER.replace(TENANT, '{tenantid}')],
  ['version 1.0', `https://sts.windows.net/${TENANT}/`],
];

/** The error of the login, without a name and without data. */
async function expectNoLogin(page: Page, before: number): Promise<void> {
  await expect(page.getByRole('main').getByRole('alert')).toHaveText('The service is not available. Try again in a moment.', {timeout: 15_000});
  await expect(shop(page)).toHaveCount(0);
  await expect(inHeader(page, NAME)).toHaveCount(0);
  await expect(logOutButton(page)).toHaveCount(0);
  await page.waitForLoadState('networkidle');
  expect(await policiesAsked(), 'requests for data').toBe(before);
}

const policiesAsked = async () => (await pages.received()).filter(({url}) => url.startsWith('/api/v1/policies')).length;

for (const [name, issuer] of FALSE_ISSUERS) {
  test(`E13_AC9 a document with the issuer of ${name} is the error of the login, and nobody is asked to log in`, async ({page, entra}) => {
    const before = await policiesAsked();
    entra.document = {issuer};
    await page.goto('/policies');
    await expectNoLogin(page, before);
    expect(entra.asked.filter((one) => one.includes('/authorize'))).toEqual([]);

    entra.document = {};
    await logIn(page, '/policies');
    await expect(shop(page)).toBeVisible({timeout: 15_000});
  });
}

const LOGIN_SERVER = '/auth/realms/northgate';

/** Requests to a login server at the address of the page, which only `./run.sh` has. */
function askedAtOurAddress(page: Page): string[] {
  const asked: string[] = [];
  page.on('request', (request) => {
    const {origin, pathname} = new URL(request.url());
    if (origin === pages.url() && pathname.startsWith('/auth')) {
      asked.push(pathname);
    }
  });
  return asked;
}

test('E13_AC9 while the settings of the login are late, the page asks no login server and shows no data, and then the login starts', async ({page, entra}) => {
  const before = await policiesAsked();
  const own = askedAtOurAddress(page);
  let late: Route | undefined;
  await page.route('**/login.json', (route) => void (late = route));
  await page.goto('/policies');
  await expect.poll(() => late !== undefined, {message: 'the page asks for the settings'}).toBe(true);
  // Something else that the page asks now has its answer, so a page that does not wait had its time too.
  expect(await page.evaluate(async () => (await fetch('/api/v1/health')).status)).toBe(200);
  await expect(shop(page)).toHaveCount(0);
  await expect(logOutButton(page)).toHaveCount(0);
  expect(entra.asked).toEqual([]);

  await late!.continue();
  await atTheLogin(page);
  expect(entra.asked.at(-1)).toBe(`GET page /${TENANT}/oauth2/v2.0/authorize`);
  expect(own, 'a login server at the address of the page').toEqual([]);
  expect(await policiesAsked(), 'requests for data').toBe(before);
});

test('E13_AC9 settings of the login that never come are the error of the login, also when they come after it', async ({page, entra}) => {
  const before = await policiesAsked();
  let late: Route | undefined;
  await page.route('**/login.json', (route) => void (late = route));
  await page.clock.install();
  await page.goto('/policies');
  await expect.poll(() => late !== undefined, {message: 'the page asks for the settings'}).toBe(true);
  // As in login-fails.spec.ts: the limit of the login is 12 s, and the page needs its clock to draw too.
  await page.clock.pauseAt(new Date(Date.now() + 12_000));
  await expect(async () => {
    await page.clock.runFor(10);
    await expect(page.getByRole('main').getByRole('alert')).toBeVisible({timeout: 100});
  }).toPass({timeout: 15_000});
  await page.clock.resume();

  // The page may have given up the request.
  await late!.continue().catch(() => undefined);
  await expectNoLogin(page, before);
  expect(entra.asked.filter((one) => one.includes('/authorize'))).toEqual([]);
});

const settings = (issuer: unknown) => (route: Route) => route.fulfill({json: {issuer, clientId: PAGE, scope: 'openid'}});
const BROKEN_SETTINGS: [string, (route: Route) => Promise<void>][] = [
  ['missing', (route) => route.fulfill({status: 404, contentType: 'text/html', body: 'Not found'})],
  ['without an answer', (route) => route.abort('connectionrefused')],
  ['a page of HTML', (route) => route.fulfill({contentType: 'text/html', body: '<!doctype html><p>Another page</p>'})],
  ['empty', (route) => route.fulfill({json: {}})],
  ['with an issuer that is no text', settings(7)],
  ['with an issuer without https', settings(ISSUER.replace('https:', 'http:'))],
];

for (const [name, answer] of BROKEN_SETTINGS) {
  test(`E13_AC9 settings of the login that are ${name} are the error of the login, and no login server is asked`, async ({page, entra}) => {
    const before = await policiesAsked();
    const own = askedAtOurAddress(page);
    await page.route('**/login.json', answer);
    await page.goto('/policies');
    await expectNoLogin(page, before);
    expect(entra.asked).toEqual([]);
    expect(entra.elsewhere).toEqual([]);
    expect(own, 'a login server at the address of the page').toEqual([]);

    await page.unroute('**/login.json');
    await logIn(page, '/policies');
    await expect(shop(page)).toBeVisible({timeout: 15_000});
  });
}

test('E13_AC9 an endpoint of the login server without https is the error of the login', async ({page, entra}) => {
  const before = await policiesAsked();
  const {origin} = new URL(ISSUER);
  for (const [name, path] of [['authorization_endpoint', 'oauth2/v2.0/authorize'], ['end_session_endpoint', 'oauth2/v2.0/logout'], ['jwks_uri', 'discovery/v2.0/keys']]) {
    entra.document = {[name]: `${origin.replace('https:', 'http:')}/${TENANT}/${path}`};
    await page.goto('/policies');
    await expectNoLogin(page, before);
  }
  expect(entra.asked.filter((one) => one.includes('/authorize'))).toEqual([]);
  expect(entra.elsewhere).toEqual([]);

  entra.document = {};
  await page.goto('/policies');
  await atTheLogin(page);
});

/*
 * For this address the library only writes an error and goes on. So the Content-Security-Policy alone keeps the code of the login and its
 * PKCE verifier from another server.
 */
test('E13_AC9 a document that sends the code of the login to a third address, or without https, is the error of the login, and the code goes nowhere', async ({page, entra}) => {
  const blocked = await watch(page);
  const before = await policiesAsked();
  for (const address of ['https://third.example.com/token', `http://${new URL(LOGIN).host}/${TENANT}/oauth2/v2.0/token`]) {
    entra.document = {token_endpoint: address};
    await logIn(page, '/policies');
    await expectNoLogin(page, before);
    expect(entra.grants, `requests for a token, with ${address}`).toEqual([]);
    expect(entra.elsewhere, `other servers, with ${address}`).toEqual([]);
    // The library refuses the second one before it sends anything, so the browser has nothing more to block.
    await expect.poll(() => blocked, {message: `blocked by the Content-Security-Policy, with ${address}`}).toEqual(['connect-src https://third.example.com/token']);
  }

  entra.document = {};
  await logIn(page, '/policies');
  await expect(shop(page)).toBeVisible({timeout: 15_000});
  expect(entra.grants).toEqual(['authorization_code']);
});

/*
 * The endpoints of Entra ID do not start with its issuer, so the page does not check that for it. For a login server at the address of
 * the page the check stays. `local` has the settings of ./run.sh, and this test answers for Keycloak.
 */
test.describe('with a login server at the address of the page', () => {
  test.use({baseURL: async ({}, use) => use(pages.url('local'))});

  for (const [name, issuerOf] of [['a path', undefined], ['a whole address', (origin: string) => origin + LOGIN_SERVER]] as const) {
    test(`E13_AC9 with the issuer as ${name}, an endpoint at another address is the error of the login, and nobody is asked to log in there`, async ({page, entra}) => {
      const before = await policiesAsked();
      const issuer = pages.url('local') + LOGIN_SERVER;
      if (issuerOf !== undefined) {
        await page.route('**/login.json', (route) => route.fulfill({json: {issuer: issuerOf(pages.url('local')), clientId: 'northgate-web', scope: 'openid'}}));
      }
      let changes: Record<string, string> = {};
      await page.route(`${issuer}/.well-known/openid-configuration`, (route) => route.fulfill({json: {
        issuer, authorization_endpoint: `${issuer}/protocol/openid-connect/auth`, token_endpoint: `${issuer}/protocol/openid-connect/token`,
        jwks_uri: `${issuer}/protocol/openid-connect/certs`, end_session_endpoint: `${issuer}/protocol/openid-connect/logout`, ...changes,
      }}));
      await page.route(`${issuer}/protocol/openid-connect/certs`, (route) => route.fulfill({json: {keys: []}}));
      let logins = 0;
      await page.route(`${issuer}/protocol/openid-connect/auth?**`, (route) => {
        logins++;
        return route.fulfill({contentType: 'text/html', body: '<!doctype html><title>Sign in</title><a href="/">Sign in to your account</a>'});
      });

      // Not token_endpoint: the library only writes an error about it, see the test above.
      for (const endpoint of ['authorization_endpoint', 'end_session_endpoint', 'jwks_uri']) {
        for (const other of ['https://third.example.com/endpoint', `${LOGIN}/${TENANT}/oauth2/v2.0/endpoint`]) {
          changes = {[endpoint]: other};
          await page.goto('/policies');
          await expectNoLogin(page, before);
        }
      }
      expect(logins).toBe(0);
      expect(entra.asked).toEqual([]);
      expect(entra.elsewhere).toEqual([]);

      changes = {};
      await page.goto('/policies');
      await atTheLogin(page);
      expect(logins).toBe(1);
    });
  }
});

for (const [name, claims] of [...FALSE_ISSUERS.map(([name, iss]) => [`the issuer of ${name}`, {iss}] as const), ['the ID of another application', {aud: API}] as const]) {
  test(`E13_AC9 an ID token with ${name} is the error of the login and shows no data`, async ({page, entra}) => {
    const before = await policiesAsked();
    entra.idToken = claims;
    await logIn(page, '/policies');
    await expectNoLogin(page, before);
    expect(entra.grants).toEqual(['authorization_code']);

    entra.idToken = {};
    await logIn(page, '/policies');
    await expect(shop(page)).toBeVisible({timeout: 15_000});
  });
}

test('E13_AC9 a person without the role sees the message and can log out', async ({page, entra}) => {
  entra.roles = undefined;
  await logIn(page, '/policies');
  await expect(page.getByText('Your account cannot use Northgate Cover. Ask for access or log in as another agent.')).toBeVisible({timeout: 15_000});
  await expect(shop(page)).toHaveCount(0);

  await logOutButton(page).click();
  await expect(page.getByRole('heading', {name: 'You signed out of your account'})).toBeVisible();
});

test('E13_AC9 Log out goes to the login server with two values and no token, and the page never opens by itself', async ({page, entra}) => {
  const blocked = await watch(page);
  await logIn(page, '/policies');
  await expect(shop(page)).toBeVisible({timeout: 15_000});
  const sent = tokensSent(page, entra);
  const before = entra.asked.length;

  await logOutButton(page).click();

  await expect(page.getByRole('heading', {name: 'You signed out of your account'})).toBeVisible();
  expect(entra.asked.slice(before), 'the only request to the login server').toEqual([`GET page ${new URL(LOGOUT).pathname}`]);
  expect([...entra.logoutAddress!.searchParams.keys()].toSorted(byName)).toEqual(['client_id', 'post_logout_redirect_uri']);
  expect(Object.fromEntries(entra.logoutAddress!.searchParams)).toEqual({client_id: PAGE, post_logout_redirect_uri: `${pages.url()}/`});
  expect(entra.logoutAddress!.hash).toBe('');
  expect(sent.elsewhere).toEqual([]);
  expect(blocked).toEqual([]);

  // Neither Back nor the address opens the application: both end at the login, which waits for a click.
  await page.goBack({waitUntil: 'commit'}).catch(() => null);
  await page.goto('/policies');
  await atTheLogin(page);
  expect(entra.grants, 'no token after the logout').toEqual(['authorization_code']);
});

test('E13_AC9 the session of the page ends at once, before the login server answers the logout', async ({page, entra}) => {
  // The page tells what it shows. While a navigation waits for its answer, Playwright cannot ask it.
  let shown = '';
  await page.exposeFunction('pageShows', (text: string) => (shown = text));
  await page.addInitScript(() => new MutationObserver(() =>
    (window as unknown as {pageShows: (text: string) => void}).pageShows(document.body?.innerText ?? '')).observe(document, {childList: true, subtree: true, characterData: true}));
  await logIn(page, '/policies');
  await expect(shop(page)).toBeVisible({timeout: 15_000});
  const stillThere = () => [NAME, SHOP, 'Log out'].filter((text) => shown.includes(text));
  await expect.poll(stillThere).toEqual([NAME, SHOP, 'Log out']);
  let release = () => {};
  const held = new Promise<void>((done) => (release = done));
  let asked = false;
  await page.route(`${LOGOUT}?**`, async (route) => {
    asked = true;
    await held;
    await route.fallback();
  });

  await logOutButton(page).click({noWaitAfter: true});
  await expect.poll(() => asked).toBe(true);
  await expect.poll(stillThere).toEqual([]);

  release();
  await expect(page.getByRole('heading', {name: 'You signed out of your account'})).toBeVisible();
  expect(entra.grants).toEqual(['authorization_code']);
});

test('E13_AC9 the browser still blocks a script and a request to a third address', async ({page, entra}) => {
  const blocked = await watch(page);
  await logIn(page, '/policies');
  await expect(shop(page)).toBeVisible({timeout: 15_000});
  expect(blocked).toEqual([]);

  const answers = await page.evaluate(async (allowed) => {
    const get = (url: string) => fetch(url).then((answer) => answer.status, () => 'blocked');
    const script = document.createElement('script');
    script.src = 'https://third.example.com/script.js';
    document.head.append(script);
    return [await get(allowed), await get('https://third.example.com/data'), await get('https://graph.microsoft.com/oidc/userinfo')];
  }, `${ISSUER}/.well-known/openid-configuration`);

  expect(answers).toEqual([200, 'blocked', 'blocked']);
  await expect.poll(() => blocked.toSorted(byName)).toEqual([
    'connect-src https://graph.microsoft.com/oidc/userinfo', 'connect-src https://third.example.com/data', 'script-src-elem https://third.example.com/script.js',
  ]);
  expect(entra.elsewhere, 'nothing left the browser').toEqual([]);
});
