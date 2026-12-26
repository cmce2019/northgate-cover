import {expect, type Page, type Route} from '@playwright/test';
import {header} from '../interface/pages';
import {seen} from '../interface/theme';
import {problem} from '../quotes/quotes';
import {DISCOVERY, login, passwordsOf, test, testWithoutSession, userName} from './login';
import {answerWithClaims, AUTH_PATH, TOKEN_API, visitsOf, type Visits} from './tokens';

/*
 * The login that comes back with an error, or with an answer that cannot be used (E19_AC6). A login server that is stopped or frozen is in
 * errors/own-copy.spec.ts.
 */
const url = process.env['BASE_URL']!;
const main = (page: Page) => page.getByRole('main');
const tryAgain = (page: Page) => main(page).getByRole('link', {name: 'Try again', exact: true});

/** The message with its link, in 15 s, and nobody in the header. The page is not at the login, and has not gone there `asked` times or more. */
async function expectNoLogin(page: Page, visits: Visits, asked: number): Promise<void> {
  await expect(main(page).getByRole('alert')).toHaveText('The service is not available. Try again in a moment.', {timeout: 15_000});
  await expect(tryAgain(page)).toBeVisible();
  expect(await seen(header(page))).toBe('Northgate Cover Policies Quotes');
  await expect(header(page).getByRole('button', {name: 'Log out'})).toHaveCount(0);
  await expect(userName(page)).toHaveCount(0);
  // The state of the service is asked after the login. When it is here, the page has done everything that it does by itself.
  await expect(page.getByText('Service: available')).toBeVisible();
  await page.waitForLoadState('networkidle');
  expect(visits.asked, 'visits to the login server').toBe(asked);
  await expect(main(page).getByRole('alert')).toBeVisible();
}

for (const address of ['/?error=access_denied&state=x', '/?error=login_required&error_description=%3Cb%3EText%20of%20others%3C%2Fb%3E&state=x', '/?code=x&state=x']) {
  for (const [name, one] of [['with a session', test], ['without one', testWithoutSession]] as const) {
    one(`E19_AC6 ${address.replace(/&error_d.*%3E/, '&…')} says that the service is not available, ${name}`, async ({page}) => {
      const visits = visitsOf(page);
      const asked: string[] = [];
      page.on('request', (request) => request.method() === 'POST' && asked.push(new URL(request.url()).pathname));
      await page.goto(address);
      await expectNoLogin(page, visits, 0);
      await expect(page.getByText('Text of others')).toHaveCount(0);
      // An answer that this browser did not ask for: its code is never used.
      expect(asked, 'requests for tokens').toEqual([]);

      await tryAgain(page).click();
      await expect(one === test ? page.getByRole('heading', {name: 'Policies', exact: true}) : userName(page)).toBeVisible({timeout: 15_000});
    });
  }
}

testWithoutSession('E19_AC6 a code that comes with another state than the one of this browser is not used', async ({page}) => {
  // With somebody else's code the page would work as that agent, who would then see everything that is typed.
  await page.goto('/policies');
  // Now the browser waits for its own answer.
  await expect(userName(page)).toBeVisible({timeout: 15_000});
  const visits = visitsOf(page);
  const asked: string[] = [];
  page.on('request', (request) => request.method() === 'POST' && asked.push(new URL(request.url()).pathname));
  await page.goto('/?code=code-of-somebody-else&state=state-of-somebody-else');
  await expectNoLogin(page, visits, 0);
  expect(asked, 'requests for tokens').toEqual([]);
});

const html = (route: Route) => route.fulfill({contentType: 'text/html', body: '<!doctype html><p>Another page</p>'});
const without = (...names: string[]) => async (route: Route) => {
  const response = await route.fetch();
  const body = Object.entries((await response.json()) as Record<string, unknown>).filter(([name]) => !names.includes(name));
  await route.fulfill({response, json: Object.fromEntries(body)});
};

const TOKEN_ANSWERS: Record<string, (route: Route) => Promise<void>> = {
  '400 for the code': (route) => route.fulfill({status: 400, contentType: 'application/json', body: '{"error":"invalid_grant"}'}),
  '429 for the code': (route) => route.fulfill(problem(429, 'RATE_LIMITED')),
  '503 for the code': (route) => route.fulfill(problem(503, 'SERVICE_UNAVAILABLE')),
  'no answer for the code': (route) => route.abort('connectionrefused'),
  'a page of HTML for the code': html,
  'an empty answer for the code': (route) => route.fulfill({contentType: 'application/json', body: '{}'}),
  'no access token': without('access_token'),
  'no ID token': without('id_token'),
};
for (const [name, answer] of Object.entries(TOKEN_ANSWERS)) {
  test(`E19_AC6 a login that gives ${name} says that the service is not available and does not start again`, async ({page}) => {
    const visits = visitsOf(page);
    await page.route(TOKEN_API, answer);
    await page.goto('/policies?status=ACTIVE');
    await expectNoLogin(page, visits, 1);

    await page.unroute(TOKEN_API);
    await tryAgain(page).click();
    await expect(page.getByRole('heading', {name: 'Policies', exact: true})).toBeVisible();
    await expect(header(page)).toContainText('Alba Marsh');
    expect(visits.asked, 'visits to the login server').toBe(2);
  });
}

const DISCOVERY_ANSWERS: Record<string, (route: Route) => Promise<void>> = {
  '503': (route) => route.fulfill(problem(503, 'SERVICE_UNAVAILABLE')),
  'no answer': (route) => route.abort('connectionrefused'),
  'a page of HTML': html,
  'another issuer': async (route) => {
    const response = await route.fetch();
    await route.fulfill({response, json: {...(await response.json()) as object, issuer: 'http://localhost:1/auth/realms/northgate'}});
  },
};
for (const [name, answer] of Object.entries(DISCOVERY_ANSWERS)) {
  test(`E19_AC6 a login server whose configuration gives ${name} says that the service is not available`, async ({page}) => {
    const visits = visitsOf(page);
    await page.route(`**${DISCOVERY}`, answer);
    await page.goto('/quotes/new');
    await expectNoLogin(page, visits, 0);
    await page.unroute(`**${DISCOVERY}`);
    await tryAgain(page).click();
    await expect(header(page)).toContainText('Alba Marsh');
  });
}

test('E19_AC6 a login server that always sends the browser back with an error is asked only once', async ({page}) => {
  const visits = visitsOf(page);
  await page.route((address) => address.pathname === AUTH_PATH, (route) => {
    const state = new URL(route.request().url()).searchParams.get('state') ?? '';
    return route.fulfill({status: 302, headers: {Location: `${url}/?${new URLSearchParams({error: 'temporarily_unavailable', state})}`}});
  });
  await page.goto('/policies?status=ACTIVE');
  await expectNoLogin(page, visits, 1);
});

const WRONG_CLAIMS: Record<string, Record<string, unknown>> = {
  'another nonce': {nonce: 'nonce-of-another-login'}, 'another issuer': {iss: 'http://localhost:1/auth/realms/northgate'},
  'another audience': {aud: 'another-client', azp: 'another-client'},
};
for (const [name, changes] of Object.entries(WRONG_CLAIMS)) {
  test(`E19_AC6 a login whose ID token has ${name} is not used`, async ({page}) => {
    const visits = visitsOf(page);
    await answerWithClaims(page, changes);
    const api: string[] = [];
    page.on('request', (request) => request.headers()['authorization'] !== undefined && api.push(new URL(request.url()).pathname));
    await page.goto('/policies');
    await expectNoLogin(page, visits, 1);
    expect(api, 'requests with the token').toEqual([]);
  });
}

test('E19_AC6 the ID token of another agent is not used', async ({page}) => {
  // A real one, with a correct signature, from a login that this browser did not ask for.
  const {id} = await login(url, 'agent-b', (await passwordsOf(url))['agent-b']);
  const visits = visitsOf(page);
  await page.route(TOKEN_API, async (route) => {
    const response = await route.fetch();
    await route.fulfill({response, json: {...(await response.json()) as object, id_token: id}});
  });
  await page.goto('/policies');
  await expectNoLogin(page, visits, 1);
});
