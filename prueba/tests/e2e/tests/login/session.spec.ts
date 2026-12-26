import {expect, type Page} from '@playwright/test';
import {Containers} from '../errors/container-logs';
import {COMPUTER, header, PHONE} from '../interface/pages';
import {look} from '../interface/theme';
import {QuoteForm} from '../quotes/quotes';
import {AGENTS, passwordsOf, renew, test, testWithOwnSession, testWithoutSession, typeLogin, userName} from './login';
import {hasToken, isApi, place, placesWithTokens, setClock, TokenAnswers, visitsOf} from './tokens';

const url = process.env['BASE_URL']!;
const heading = (page: Page, name: string) => page.getByRole('heading', {name, exact: true});

async function expectLoginPage(page: Page): Promise<void> {
  await expect(userName(page)).toBeVisible({timeout: 15_000});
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
  await page.goto('/quotes');
  await expect(heading(page, 'Quotes')).toBeVisible();
  await expect(header(page)).toContainText('Alba Marsh');
  await header(page).getByRole('button', {name: 'Log out', exact: true}).click();
  await expectLoginPage(page);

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
