import {expect, type BrowserContext, type Page, type Route} from '@playwright/test';
import {Containers} from '../errors/container-logs';
import {COMPUTER, doubleText, header, openView, PHONE, SEARCH, settled} from '../interface/pages';
import {look, seen} from '../interface/theme';
import {problem, QuoteForm} from '../quotes/quotes';
import {AGENTS, expectLoginForm, passwordsOf, renew, takeTurn, test, testWithKeptPages, testWithOwnSession, testWithoutSession, typeLogin, userName} from './login';
import {
  documentsOf, expectAfterLogOut, expectQuestion, hasToken, isApi, isLogout, KeptPages, LOG_OUT_FAILED, LOGGING_OUT, logOutAgain, LOGOUT_FAILED,
  logoutOfTheQuestion, place, placesWithTokens, setClock, TokenAnswers, visitsOf,
} from './tokens';

const url = process.env['BASE_URL']!;
const heading = (page: Page, name: string) => page.getByRole('heading', {name, exact: true});

async function expectLoginPage(page: Page): Promise<void> {
  await expectLoginForm(page);
  expect(new URL(page.url()).origin).toBe(url);
}

testWithoutSession('E19_AC1 without a session a page leads to the login, then to the same address with its query, and Back does not ask again', async ({page}) => {
  const visits = visitsOf(page);
  await page.goto('/policies?q=Smith%20%26%20Sons%25&status=ACTIVE');
  await expectLoginPage(page);
  await expect(heading(page, 'Policies'), 'nothing of the application before the login').toHaveCount(0);
  await typeLogin(page, 'agent-a', (await passwordsOf(url))['agent-a']);

  await expect(heading(page, 'Policies')).toBeVisible();
  await expect(page.getByLabel('Policy number or business name')).toHaveValue('Smith & Sons%');
  const {pathname, searchParams, origin} = new URL(page.url());
  expect({origin, pathname, query: Object.fromEntries(searchParams)})
    .toEqual({origin: url, pathname: '/policies', query: {q: 'Smith & Sons%', status: 'ACTIVE'}});
  expect(visits.asked, 'visits to the login server').toBe(1);

  await page.goBack({waitUntil: 'commit'});
  // Chromium can leave the application here. Either way nobody is asked again.
  if (new URL(page.url()).origin === url) {
    await expect(heading(page, 'Policies')).toBeVisible();
  }
  await expect(userName(page)).toHaveCount(0);
  // The form can be a second page of the login server only once.
  expect(visits.loginPages, 'login pages').toBe(1);
});

testWithoutSession('E19_AC1 with two tabs at the login page each one goes to its own address after one login', async ({page, context}) => {
  testWithoutSession.slow();
  const other = await context.newPage();
  await page.goto('/quotes?status=EXPIRED');
  await expectLoginPage(page);
  await other.goto('/policies?status=ACTIVE');
  await expectLoginPage(other);
  await typeLogin(page, 'agent-b', (await passwordsOf(url))['agent-b']);
  await expect(heading(page, 'Quotes')).toBeVisible();
  expect(place(page)).toBe('/quotes?status=EXPIRED');
  // The login page of Keycloak notices it by itself.
  await expect(heading(other, 'Policies')).toBeVisible({timeout: 20_000});
  expect(place(other)).toBe('/policies?status=ACTIVE');
});

for (const [path, title] of [
  ['/policies?status=ACTIVE', 'Policies'], ['/quotes?status=EXPIRED&page=1', 'Quotes'], ['/quotes/new', 'New quote'], ['/any/page?x=1', 'Page not found'],
] as const) {
  test(`E19_AC1 with a session ${path} opens and reloads without a question, and Back goes to the page before`, async ({page}) => {
    await page.goto('/quotes/new');
    await expect(heading(page, 'New quote')).toBeVisible();
    const visits = visitsOf(page);
    await page.goto(path);
    await expect(heading(page, title)).toBeVisible();
    expect(place(page)).toBe(path);
    await page.reload();
    await expect(heading(page, title)).toBeVisible();
    expect(place(page)).toBe(path);
    await expect(header(page), 'the agent is logged in').toContainText('Alba Marsh');
    expect(visits.loginPages, 'login pages').toBe(0);

    if (path !== '/quotes/new') {
      await page.goBack();
      await expect(heading(page, 'New quote')).toBeVisible();
      expect(place(page)).toBe('/quotes/new');
      expect(visits.loginPages, 'login pages').toBe(0);
    }
  });
}

test('E19_AC1 the first page is still the search, and an address with // stays in the application', async ({page}) => {
  const others: string[] = [];
  page.on('request', (request) => new URL(request.url()).origin !== url && others.push(new URL(request.url()).origin));
  await page.goto('/');
  await expect(heading(page, 'Policies')).toBeVisible();
  expect(place(page)).toBe('/policies');
  await expect(header(page), 'the agent is logged in').toContainText('Alba Marsh');
  // The address comes back from the login server, so it must not become one of another server.
  await page.goto(`${url}//other.example.com/x?y=1`);
  await expect(heading(page, 'Page not found')).toBeVisible();
  expect(new URL(page.url()).origin).toBe(url);
  expect(others).toEqual([]);
});

/** The longest searches that the API accepts. It counts UTF-16 units, so an emoji is two. */
const LONG_SEARCHES = {'200 Cyrillic': 'я'.repeat(200), '200 Chinese': '漢'.repeat(200), '200 accented': 'é'.repeat(200), '100 emoji': '😀'.repeat(100)};
for (const [name, text] of Object.entries(LONG_SEARCHES)) {
  const address = `/policies?q=${encodeURIComponent(text)}&status=ACTIVE`;
  const expectSearch = async (page: Page, open: () => Promise<unknown>) => {
    const answer = page.waitForResponse((response) => new URL(response.url()).pathname === '/api/v1/policies', {timeout: 15_000});
    await open();
    // First what a person sees: a failure of the login never asks the API.
    await expect(heading(page, 'Policies')).toBeVisible();
    await expect(header(page), 'the agent is logged in').toContainText('Alba Marsh');
    expect((await answer).status(), 'status of the search').toBe(200);
    expect((await page.getByLabel('Policy number or business name').inputValue()) === text, 'the field has the whole text').toBe(true);
    const {pathname, searchParams} = new URL(page.url());
    expect({pathname, sameText: searchParams.get('q') === text, status: searchParams.get('status'), parameters: searchParams.size})
      .toEqual({pathname: '/policies', sameText: true, status: 'ACTIVE', parameters: 2});
  };

  test(`E19_AC1 a search of ${name} characters opens and reloads with a session`, async ({page}) => {
    const visits = visitsOf(page);
    await expectSearch(page, () => page.goto(address));
    await expectSearch(page, () => page.reload());
    expect(visits.loginPages, 'login pages').toBe(0);
  });

  testWithoutSession(`E19_AC1 a search of ${name} characters is there after the login`, async ({page}) => {
    await page.goto(address);
    await expectLoginPage(page);
    await expectSearch(page, async () => typeLogin(page, 'agent-a', (await passwordsOf(url))['agent-a']));
  });
}

testWithoutSession('E19_AC2 no token is stored, in the address or in a log after a login, a renewal and a reload', async ({page}) => {
  testWithoutSession.slow();
  const start = new Date();
  await setClock(page, start);
  const answers = await TokenAnswers.of(page);
  const addresses: string[] = [];
  const written: string[] = [];
  page.on('framenavigated', (frame) => addresses.push(frame.url()));
  page.on('request', (request) => addresses.push(request.url(), request.headers()['referer'] ?? ''));
  page.on('console', (message) => written.push(message.text()));
  const expectNoToken = async (when: string) => {
    expect(await placesWithTokens(page, answers.given), `places with a token after ${when}`).toEqual([]);
    expect(addresses.filter((one) => hasToken(one, answers.given)).length, `addresses with a token after ${when}`).toBe(0);
    expect(written.filter((one) => hasToken(one, answers.given)).length, `lines of the console with a token after ${when}`).toBe(0);
  };
  await page.goto('/policies');
  await typeLogin(page, 'agent-b', (await passwordsOf(url))['agent-b']);
  await expect(heading(page, 'Policies')).toBeVisible();
  await expect(header(page)).toContainText(AGENTS['agent-b'].name);
  expect(answers.asked).toEqual(['authorization_code']);
  await expectNoToken('the login');

  await setClock(page, start, 290);
  await header(page).getByRole('link', {name: 'Quotes', exact: true}).click();
  await expect(heading(page, 'Quotes')).toBeVisible();
  await expect.poll(() => answers.given.length, 'answers with tokens after the renewal').toBe(2);
  expect(answers.renewals).toBe(1);
  await expectNoToken('the renewal');

  await page.reload();
  await expect(heading(page, 'Quotes')).toBeVisible();
  await expect.poll(() => answers.given.length, 'answers with tokens after the reload').toBe(3);
  await expectNoToken('the reload');

  // The search proves itself: it finds a token that is there, also in Base64.
  const [{access}] = answers.given;
  await page.evaluate((token) => sessionStorage.setItem('probe', btoa(token)), access);
  expect(await placesWithTokens(page, answers.given)).toEqual(['sessionStorage probe']);

  const containers = await Containers.of(Number(new URL(url).port));
  const logs = await containers.complete();
  for (const service of ['db', 'api', 'web', 'keycloak'] as const) {
    expect(logs.text(service).length, `size of the log of ${service}`).toBeGreaterThan(0);
    expect(logs.text(service).includes('eyJ'), `the log of ${service} has something like a token`).toBe(false);
    expect(answers.given.some((one) => Object.values(one).some((token) => logs.text(service).includes(token))), `a token in the log of ${service}`)
      .toBe(false);
  }
});

testWithOwnSession('E19_AC4 after Log out every tab asks for the password, and another agent can log in', async ({page, context}) => {
  testWithOwnSession.slow();
  const answers = await TokenAnswers.of(page);
  // Only whether an address has a token, never the address.
  const withToken: boolean[] = [];
  page.on('request', (request) => withToken.push(request.url().includes('id_token_hint') || hasToken(request.url(), answers.given)));
  await page.goto('/quotes');
  await expect(heading(page, 'Quotes')).toBeVisible();
  await expect(header(page)).toContainText('Alba Marsh');
  await header(page).getByRole('button', {name: 'Log out', exact: true}).click();
  await expectLoginPage(page);
  expect(withToken.length, 'requests of the page').toBeGreaterThan(0);
  expect(withToken.includes(true), 'a request of the page has a token in its address').toBe(false);

  // Only the status: the session has ended in the login server too, and not only in the page.
  const newest = answers.newest;
  expect((await renew(url, {code: '', ...newest})).answer.status, 'a renewal after the logout').toBe(400);
  const other = await context.newPage();
  for (const tab of [other, page]) {
    await tab.goto('/policies');
    await expectLoginPage(tab);
  }

  await typeLogin(page, 'agent-b', (await passwordsOf(url))['agent-b']);
  await expect(heading(page, 'Policies')).toBeVisible();
  await expect(header(page).getByText('Working as Bruno Field', {exact: true})).toBeVisible();
  await expect(header(page)).not.toContainText('Alba');
});

const logOut = (page: Page) => header(page).getByRole('button', {name: 'Log out', exact: true});

testWithKeptPages('E19_AC4 after Log out, Back to a page that the browser kept shows nothing of it and asks for the password', async ({page}) => {
  const kept = await KeptPages.of(page);
  await page.goto('/policies');
  await expect(heading(page, 'Policies')).toBeVisible();
  await page.goto('/quotes');
  await expect(heading(page, 'Quotes')).toBeVisible();
  await logOut(page).click();
  await expectLoginPage(page);

  const visits = visitsOf(page);
  const sent: string[] = [];
  page.on('request', (request) => isApi(request) && sent.push(new URL(request.url()).pathname));
  await takeTurn();
  await KeptPages.go(page, -1);
  await expect.poll(() => kept.shown, 'pages from the memory of the browser').toEqual([{path: '/policies', visible: false}]);
  await expectLoginPage(page);
  await expect(page.getByText(/Alba Marsh|Working as|Policies/)).toHaveCount(0);
  // The visit also proves that the test still sees the requests of this page.
  expect({sent, asked: visits.asked}).toEqual({sent: [], asked: 1});
});

testWithKeptPages('E19_AC4 after the login of another agent, Back to a page that the browser kept opens it as that agent', async ({page}) => {
  testWithKeptPages.slow();
  const kept = await KeptPages.of(page);
  const authorizations: string[] = [];
  page.on('request', (request) => isApi(request) && authorizations.push(request.headers()['authorization'] ?? ''));
  await page.goto('/policies');
  await expect(header(page).getByText('Working as Alba Marsh', {exact: true})).toBeVisible();
  await expect.poll(() => authorizations.length, 'requests of the first agent').toBeGreaterThan(0);
  await page.goto('/quotes');
  await expect(heading(page, 'Quotes')).toBeVisible();
  await logOut(page).click();
  await expectLoginPage(page);
  const ofTheFirst = new Set(authorizations.splice(0));
  await typeLogin(page, 'agent-b', (await passwordsOf(url))['agent-b']);
  await expect(header(page).getByText('Working as Bruno Field', {exact: true})).toBeVisible();
  await expect(heading(page, 'Policies')).toBeVisible();
  await page.waitForLoadState('networkidle');
  authorizations.length = 0;

  // The page of the second agent is one step after the login page, so the kept one is two steps back.
  await takeTurn();
  await KeptPages.go(page, -2);
  await expect.poll(() => kept.shown, 'pages from the memory of the browser').toEqual([{path: '/policies', visible: false}]);
  await expect(header(page).getByText('Working as Bruno Field', {exact: true})).toBeVisible({timeout: 15_000});
  await expect(heading(page, 'Policies')).toBeVisible();
  await expect(page.getByText('Alba Marsh')).toHaveCount(0);
  await expect.poll(() => authorizations.length, 'requests of the second agent').toBeGreaterThan(0);
  expect(authorizations.filter((one) => ofTheFirst.has(one)).length, 'requests with a token of the first agent').toBe(0);
});

testWithKeptPages('E19_AC4 after Log out in another tab, Back and Forward to pages that the browser kept ask for the password', async ({page, context}) => {
  testWithKeptPages.slow();
  // This tab never runs its own Log out, so nothing but the return of the page can end its session.
  const kept = await KeptPages.of(page);
  await page.goto('/policies');
  await expect(heading(page, 'Policies')).toBeVisible();
  await page.goto('/quotes');
  await expect(heading(page, 'Quotes')).toBeVisible();
  const other = await context.newPage();
  await takeTurn();
  await other.goto('/policies');
  await logOut(other).click();
  await expectLoginPage(other);

  await page.waitForLoadState('networkidle');
  const sent: string[] = [];
  page.on('request', (request) => isApi(request) && sent.push(new URL(request.url()).pathname));
  await takeTurn();
  await KeptPages.go(page, -1);
  await expect.poll(() => kept.shown, 'pages from the memory of the browser').toEqual([{path: '/policies', visible: false}]);
  await expectLoginPage(page);
  await takeTurn();
  await KeptPages.go(page, 1);
  await expect.poll(() => kept.shown, 'pages from the memory of the browser')
    .toEqual([{path: '/policies', visible: false}, {path: '/quotes', visible: false}]);
  await expectLoginPage(page);
  expect(sent, 'requests to the API').toEqual([]);
});

test('E19_AC4 a page that is left shows and sends nothing more, and starts again when the browser shows it from its memory', async ({page}) => {
  await page.goto('/policies');
  await expect(heading(page, 'Policies')).toBeVisible();
  await page.waitForLoadState('networkidle');
  const everything = page.locator('html');
  expect(await seen(everything)).toContain('Working as Alba Marsh');
  const visits = visitsOf(page);
  const sent: string[] = [];
  page.on('request', (request) => {
    if (isApi(request) || new URL(request.url()).pathname.startsWith('/auth/')) {
      sent.push(new URL(request.url()).pathname);
    }
  });
  // The events alone, as while a slow server does not answer the new load: the old page is there all that time.
  const send = (type: string) => page.evaluate((name) => void dispatchEvent(new PageTransitionEvent(name, {persisted: true})), type);
  await send('pagehide');
  expect(await seen(everything), 'what can be seen').toBe('');
  // Not by its role: a hidden element has none.
  await page.locator('header nav a', {hasText: 'Quotes'}).evaluate((link: HTMLElement) => link.click());
  // The page of the quotes is there, and has the answer to its request: nothing was sent for it.
  await expect(page.locator('main h1')).toHaveText('Quotes');
  await expect(page.locator('main [role=alert]')).toHaveCount(1);
  expect(await seen(everything), 'what can be seen after the click').toBe('');
  expect({sent, documents: visits.documents}).toEqual({sent: [], documents: 0});

  await takeTurn();
  await send('pageshow');
  await expect(heading(page, 'Quotes')).toBeVisible({timeout: 15_000});
  await expect(header(page).getByText('Working as Alba Marsh', {exact: true})).toBeVisible();
  await expect(page.getByRole('main').getByRole('alert')).toHaveCount(0);
  await page.waitForLoadState('networkidle');
  expect({asked: visits.asked, loginPages: visits.loginPages}, 'one new start').toEqual({asked: 1, loginPages: 0});
  expect(sent.filter((path) => path === '/api/v1/quotes').length, 'the page works').toBeGreaterThan(0);
});

testWithOwnSession('E19_AC4 a double click on Log out leads to the login page and ends the session', async ({page}) => {
  await page.goto('/quotes');
  await expect(heading(page, 'Quotes')).toBeVisible();
  await logOut(page).dblclick();
  await expectLoginPage(page);
  await page.goto('/quotes');
  await expectLoginPage(page);
});

/** Before a step that ends at the login page. Its styles, fonts and scripts are 10 more requests to the login, so it counts as two addresses. */
async function takeTurnForTheLoginPage(): Promise<void> {
  await takeTurn();
  await takeTurn();
}

/** Opening the application again asks for the password. */
async function expectNewTabAsks(context: BrowserContext): Promise<void> {
  const tab = await context.newPage();
  await takeTurnForTheLoginPage();
  await tab.goto('/policies');
  await expectLoginPage(tab);
  await tab.close();
}

/** A new tab works without a password: the session in the login server lives. */
async function expectNewTabWorksAs(context: BrowserContext, name: string): Promise<void> {
  const tab = await context.newPage();
  await takeTurn();
  await tab.goto('/policies');
  await expect(header(tab).getByText(`Working as ${name}`, {exact: true})).toBeVisible({timeout: 15_000});
  await tab.close();
}

async function openQuotes(page: Page): Promise<void> {
  await page.goto('/quotes');
  await expect(heading(page, 'Quotes')).toBeVisible();
  await expect(header(page).getByText('Working as Alba Marsh', {exact: true})).toBeVisible();
  await page.waitForLoadState('networkidle');
}

testWithOwnSession('E19_AC4 Log out ends the session when only this tab can no longer renew its token', async ({page, context}) => {
  testWithOwnSession.slow();
  const answers = await TokenAnswers.of(page);
  await openQuotes(page);
  // Each renewal token works once, and a second use makes the ones of this tab useless.
  const tokens = {code: '', ...answers.newest};
  const useTwice = async () => [(await renew(url, tokens)).answer.status, (await renew(url, tokens)).answer.status];
  expect(await useTwice(), 'the two uses of the renewal token').toEqual([200, 400]);
  // The login server still knows the agent after it.
  await expectNewTabWorksAs(context, 'Alba Marsh');
  // For about a second a new tab makes the token of this one work again, so it is used twice again. Only the last answer is always the same.
  expect((await useTwice())[1], 'the last use of the renewal token').toBe(400);

  await takeTurnForTheLoginPage();
  await logOut(page).click();
  await expectLoginPage(page);
  await expectNewTabAsks(context);
});

testWithOwnSession('E19_AC4 Log out leads to the login page when another tab has already ended the session', async ({page, context}) => {
  testWithOwnSession.slow();
  await openQuotes(page);
  const other = await context.newPage();
  await takeTurn();
  await other.goto('/policies');
  await takeTurnForTheLoginPage();
  await logOut(other).click();
  await expectLoginPage(other);

  await takeTurnForTheLoginPage();
  await logOut(page).click();
  await expectLoginPage(page);
  await expectNewTabAsks(context);
});

testWithOwnSession('E19_AC4 while Log out waits for its answer the page is gone, and neither a 401 of the API nor a click changes that', async ({page}) => {
  testWithOwnSession.slow();
  await page.goto('/policies');
  await expect(heading(page, 'Policies')).toBeVisible();
  await page.waitForLoadState('networkidle');
  const [lists, logouts]: [Route[], Route[]] = [[], []];
  await page.route((address) => address.pathname === '/api/v1/quotes', (route) => void lists.push(route));
  // Only the logout itself. The page then opens the same address, where the login server gives the last answer.
  await page.route(isLogout, (route) => route.request().method() === 'POST' ? void logouts.push(route) : route.continue());
  await header(page).getByRole('link', {name: 'Quotes', exact: true}).click();
  await expect.poll(() => lists.length, 'requests for the list of quotes that wait').toBe(1);
  const sent: string[] = [];
  page.on('request', (request) => isApi(request) && sent.push(new URL(request.url()).pathname));

  await logOut(page).click();
  await expectAfterLogOut(page, LOGGING_OUT);
  await expect.poll(() => logouts.length, 'logouts that wait').toBe(1);

  // The page may have given up this request already, and then nobody gets the answer.
  await lists[0].fulfill(problem(401, 'UNAUTHENTICATED')).catch(() => undefined);
  await settled(page);
  await expectAfterLogOut(page, LOGGING_OUT);
  await header(page).getByRole('link', {name: 'Policies', exact: true}).click();
  await settled(page);
  await expectAfterLogOut(page, LOGGING_OUT);
  expect({sent, logouts: logouts.length}).toEqual({sent: [], logouts: 1});

  await takeTurnForTheLoginPage();
  await logouts[0].continue();
  await expectLoginPage(page);
  expect(sent, 'requests to the API after Log out').toEqual([]);
});

const FAILED_LOGOUTS: Record<string, (route: Route) => Promise<void>> = {
  '503': (route) => route.fulfill(problem(503, 'SERVICE_UNAVAILABLE')),
  '429': (route) => route.fulfill(problem(429, 'RATE_LIMITED')),
  '500 with a page of HTML': (route) => route.fulfill({status: 500, contentType: 'text/html', body: '<!doctype html><h1>We are sorry</h1>'}),
  'a page that is not there': (route) => route.fulfill({status: 404, contentType: 'text/html', body: '<!doctype html><h1>Not Found</h1>'}),
  'no connection': (route) => route.abort('internetdisconnected'),
};
for (const [name, answer] of Object.entries(FAILED_LOGOUTS)) {
  testWithOwnSession(`E19_AC4 when Log out gets ${name} the page says that it did not work, and Log out again does it`, async ({page, context}) => {
    testWithOwnSession.slow();
    await openQuotes(page);
    await page.route(isLogout, answer);
    await logOut(page).click();
    await expectAfterLogOut(page, LOG_OUT_FAILED);
    // The message is true: the login server got nothing.
    await expectNewTabWorksAs(context, 'Alba Marsh');

    await page.unroute(isLogout, answer);
    await takeTurnForTheLoginPage();
    await logOutAgain(page).click();
    await expectLoginPage(page);
    await expectNewTabAsks(context);
  });
}

testWithOwnSession('E19_AC4 the message of a Log out that did not work and its button are in sight at 360 px', async ({page}) => {
  await page.setViewportSize(PHONE);
  await openQuotes(page);
  await page.route(isLogout, FAILED_LOGOUTS['503']);
  await logOut(page).click();
  await expectAfterLogOut(page, LOG_OUT_FAILED);
  await settled(page);
  const [message, button] = [await look(page.getByRole('main').getByText(LOGOUT_FAILED)), await look(logOutAgain(page))];
  const inSight = ({x, y, right, bottom}: typeof button) => x >= 0 && y >= 0 && right <= PHONE.width && bottom <= PHONE.height;
  expect({message: inSight(message), button: inSight(button)}, 'in sight').toEqual({message: true, button: true});
  expect(button.height, 'height of the button').toBeGreaterThanOrEqual(44);
  expect(await page.evaluate(() => document.documentElement.scrollWidth), 'width of the page').toBeLessThanOrEqual(PHONE.width);
});

/** From the design of E19, as the one of the login in login-fails.spec.ts: the message must be there in 15 s. */
const LOGOUT_LIMIT_MS = 12_000;
testWithOwnSession('E19_AC4 a Log out that never gets an answer says after 12 s that it did not work, and Log out again does it', async ({page, context}) => {
  testWithOwnSession.slow();
  // The test moves the clock of the page, and does not wait for it.
  await page.clock.install();
  await openQuotes(page);
  const logouts: Route[] = [];
  const hold = (route: Route) => void logouts.push(route);
  await page.route(isLogout, hold);
  await logOut(page).click();
  await expect.poll(() => logouts.length, 'logouts that wait').toBe(1);
  await expectAfterLogOut(page, LOGGING_OUT);
  await page.clock.pauseAt(new Date(Date.now() + LOGOUT_LIMIT_MS));
  // The page needs its clock to draw too. In steps of 10 ms, so that a much longer limit is not reached.
  await expect(async () => {
    await page.clock.runFor(10);
    await expectAfterLogOut(page, LOG_OUT_FAILED, 100);
  }).toPass({timeout: 15_000});
  await page.clock.resume();

  await page.unroute(isLogout, hold);
  await takeTurnForTheLoginPage();
  await logOutAgain(page).click();
  await expectLoginPage(page);
  await expectNewTabAsks(context);
});

testWithOwnSession('E19_AC4 after the login of another agent in this browser, Log out asks first, and Logout ends that session', async ({page, context}) => {
  testWithOwnSession.slow();
  const withToken: boolean[] = [];
  page.on('request', (request) => withToken.push(request.url().includes('id_token_hint')));
  await openQuotes(page);
  const other = await context.newPage();
  await takeTurn();
  await other.goto('/policies');
  await takeTurnForTheLoginPage();
  await logOut(other).click();
  await expectLoginPage(other);
  await typeLogin(other, 'agent-b', (await passwordsOf(url))['agent-b']);
  await expect(header(other).getByText('Working as Bruno Field', {exact: true})).toBeVisible({timeout: 15_000});

  await takeTurnForTheLoginPage();
  await logOut(page).click();
  await expect.poll(() => page.getByText('Do you want to log out?').isVisible().catch(() => false), {message: 'the question of the login server', timeout: 15_000})
    .toBe(true);
  await takeTurnForTheLoginPage();
  await page.getByRole('button', {name: 'Logout', exact: true}).click();
  await expectLoginPage(page);
  await expectNewTabAsks(context);
  expect(withToken.length, 'requests of the page').toBeGreaterThan(0);
  expect(withToken.includes(true), 'a request of the page has a token in its address').toBe(false);
});

/** Answers yes to the question of the login server, which ends the session of this browser. */
async function expectLogoutEndsTheSession(page: Page, context: BrowserContext): Promise<void> {
  await takeTurnForTheLoginPage();
  await logoutOfTheQuestion(page).click();
  await expectLoginPage(page);
  await expectNewTabAsks(context);
}

async function logInAsBruno(tab: Page): Promise<void> {
  await expectLoginPage(tab);
  await typeLogin(tab, 'agent-b', (await passwordsOf(url))['agent-b']);
  await expect(header(tab).getByText('Working as Bruno Field', {exact: true})).toBeVisible({timeout: 15_000});
}

/** Answers that look like the end of the session, from somebody who is not the login server: its session lives. */
const FALSE_ENDS: Record<string, (route: Route) => Promise<void>> = {
  // A small file of our own. The page does not follow the redirect.
  'a redirect': (route) => route.fulfill({status: 302, headers: {Location: '/login.json'}}),
  '400': (route) => route.fulfill({status: 400, contentType: 'text/html', body: '<!doctype html><h1>We are sorry</h1>'}),
};
for (const [name, answer] of Object.entries(FALSE_ENDS)) {
  testWithOwnSession(`E19_AC4 when Log out gets ${name} and the session lives, the login server asks and the application does not open`, async ({page, context}) => {
    testWithOwnSession.slow();
    await openQuotes(page);
    let answered = 0;
    await page.route(isLogout, (route) => {
      if (route.request().method() !== 'POST') {
        return route.continue();
      }
      answered++;
      return answer(route);
    });
    const documents = documentsOf(page);
    await takeTurnForTheLoginPage();
    await logOut(page).click();
    await expectQuestion(page, documents);
    expect(answered, 'logouts that the test answered').toBe(1);
    await expectLogoutEndsTheSession(page, context);
  });
}

testWithOwnSession('E19_AC4 when another agent logs in after the answer to Log out, the login server asks and the application does not open', async ({page, context}) => {
  testWithOwnSession.slow();
  await openQuotes(page);
  const lastSteps: Route[] = [];
  await page.route(isLogout, (route) => route.request().method() === 'GET' ? void lastSteps.push(route) : route.continue());
  const documents = documentsOf(page);
  await takeTurnForTheLoginPage();
  // The click would sometimes wait for the visit that this test holds, until the time limit. The next line waits for that visit.
  await logOut(page).click({noWaitAfter: true});
  await expect.poll(() => lastSteps.length, {message: 'visits to the logout address that wait', timeout: 15_000}).toBe(1);
  // Until this request goes on, Playwright cannot look into the page. Its documents say below that nothing else was opened.
  expect(place(page), 'the page that waits').toBe('/quotes');

  const other = await context.newPage();
  await takeTurnForTheLoginPage();
  await other.goto('/policies');
  await logInAsBruno(other);

  await lastSteps[0].continue();
  await expectQuestion(page, documents);
  await expectLogoutEndsTheSession(page, context);
});

testWithOwnSession('E19_AC4 when the application is opened before the answer to the question, Logout failed has a link back to it, and Log out there works', async ({page, context}) => {
  testWithOwnSession.slow();
  const backToApplication = page.getByRole('link', {name: 'Back to Application'});
  await openQuotes(page);
  const other = await context.newPage();
  await takeTurn();
  await other.goto('/policies');
  await takeTurnForTheLoginPage();
  await logOut(other).click();
  await logInAsBruno(other);

  const documents = documentsOf(page);
  await takeTurnForTheLoginPage();
  await logOut(page).click();
  await expectQuestion(page, documents);
  await expect(backToApplication, 'the link next to the question').toBeVisible();

  await expectNewTabWorksAs(context, 'Bruno Field');
  await logoutOfTheQuestion(page).click();
  await expect(page.getByText('Logout failed')).toBeVisible({timeout: 15_000});
  await takeTurn();
  await backToApplication.click();
  await expect(header(page).getByText('Working as Bruno Field', {exact: true})).toBeVisible({timeout: 15_000});
  await expect(heading(page, 'Policies')).toBeVisible();

  await takeTurnForTheLoginPage();
  await logOut(page).click();
  await expectLoginPage(page);
  await expectNewTabAsks(context);
});

for (const text of [100, 200]) {
  test(`E19_AC4 from 600 px the name and Log out are in one row, at the right end of the content, with text at ${text}%`, async ({page}) => {
    if (text === 200) {
      await doubleText(page);
    }
    await page.setViewportSize({width: 1280, height: 800});
    await openView(page, SEARCH);
    const places: Record<string, object> = {};
    const right = {oneRow: true, nameFirst: true, close: true, atTheEnd: true};
    const widths = [600, 640, 680, 768, 1280];
    for (const width of widths) {
      await page.setViewportSize({width, height: 800});
      await settled(page);
      const [name, button] = [await look(header(page).getByText(/Alba Marsh\s*$/).last()), await look(logOut(page))];
      const end = await page.getByRole('main')
        .evaluate((main) => main.getBoundingClientRect().right - parseFloat(getComputedStyle(main).paddingRight));
      places[width] = {
        oneRow: Math.abs(name.y + name.height / 2 - button.y - button.height / 2) < 4, nameFirst: button.x >= name.right,
        close: button.x - name.right < 60, atTheEnd: Math.abs(button.right - end) < 1,
      };
    }
    expect(places).toEqual(Object.fromEntries(widths.map((width) => [width, right])));
  });
}

for (const size of [COMPUTER, PHONE]) {
  test(`E19_AC4 name, links and Log out do not overlap and stay in their rows, ${size.width} px`, async ({page}) => {
    await page.setViewportSize(size);
    await page.goto('/policies');
    const parts = {
      brand: header(page).getByText('Northgate Cover', {exact: true}), name: header(page).getByText('Alba Marsh').last(),
      ...Object.fromEntries(['Policies', 'Quotes'].map((name) => [name, header(page).getByRole('link', {name, exact: true})])),
      'Log out': header(page).getByRole('button', {name: 'Log out', exact: true}),
    };
    const boxes: {name: string; x: number; right: number; y: number; bottom: number}[] = [];
    for (const [name, part] of Object.entries(parts)) {
      await expect(part).toBeVisible();
      const {x, right, y, bottom} = await look(part);
      boxes.push({name, x, right, y, bottom});
    }
    const overlaps = boxes.flatMap((a, index) => boxes.slice(index + 1)
      .filter((b) => a.x < b.right - 0.5 && b.x < a.right - 0.5 && a.y < b.bottom - 0.5 && b.y < a.bottom - 0.5)
      .map((b) => `${a.name} and ${b.name}`));
    expect(overlaps).toEqual([]);
    const rowOf = ({y, bottom}: {y: number; bottom: number}) => Math.floor((y + bottom) / 2 / 56);
    expect(Object.fromEntries(boxes.map((box) => [box.name, rowOf(box)]))).toEqual(size === PHONE
      ? {brand: 0, name: 0, Policies: 1, Quotes: 1, 'Log out': 1} : {brand: 0, name: 0, Policies: 0, Quotes: 0, 'Log out': 0});
    expect((await look(header(page))).height).toBe(size === PHONE ? 112 : 56);
  });
}

testWithOwnSession('E19_AC4 E19_AC5 after Log out in one tab the other one sends nothing more and says that the session has ended', async ({page, context}) => {
  testWithOwnSession.slow();
  const start = new Date();
  await setClock(page, start);
  const answers = await TokenAnswers.of(page);
  const form = new QuoteForm(page);
  await form.open();
  await form.name.fill('Kept Shop');
  const visits = visitsOf(page);
  const sent: string[] = [];
  page.on('request', (request) => isApi(request) && sent.push(`${request.method()} ${new URL(request.url()).pathname}`));

  const other = await context.newPage();
  await other.goto('/policies');
  await header(other).getByRole('button', {name: 'Log out', exact: true}).click();
  await expectLoginPage(other);
  // The clock of the context is the one of both tabs.
  await setClock(page, start, 290);
  await form.create.click();

  await expect(page.getByText('Your session has ended. Log in again to continue.')).toBeVisible();
  await expect(form.name).toHaveValue('Kept Shop');
  expect({sent, renewals: answers.renewals, documents: visits.documents}).toEqual({sent: [], renewals: 1, documents: 0});

  await page.getByRole('button', {name: 'Log in again', exact: true}).click();
  await expectLoginPage(page);
  await typeLogin(page, 'agent-a', (await passwordsOf(url))['agent-a']);
  await expect(heading(page, 'New quote')).toBeVisible();
  expect(place(page)).toBe('/quotes/new');
});
