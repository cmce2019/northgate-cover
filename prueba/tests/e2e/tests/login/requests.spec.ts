import {expect, type Page, type Request} from '@playwright/test';
import {header, openView, SEARCH} from '../interface/pages';
import {CancelForm} from '../policies/cancellations';
import {EndorseForm, issuePolicy, POLICY_API, withETag} from '../policies/endorsements';
import {issueButton, POLICY, POLICY_ID} from '../policies/policies';
import {day, expectDetails, json, QuoteForm, REFERENCE_DATA} from '../quotes/quotes';
import {ReviewForm} from '../quotes/review';
import {test, testWithOwnSession} from './login';
import {isApi, requestWith, setClock, TokenAnswers, visitsOf} from './tokens';

const url = process.env['BASE_URL']!;
const heading = (page: Page, name: string) => page.getByRole('heading', {name, exact: true});

function requestsOf(page: Page): Request[] {
  const requests: Request[] = [];
  page.on('request', (request) => requests.push(request));
  return requests;
}

test('E19_AC3 every request to the API has the access token, and no other request has it', async ({page, request}) => {
  test.slow();
  const policy = await issuePolicy(request, 'Token Shop');
  const answers = await TokenAnswers.of(page);
  const requests = requestsOf(page);
  const quote = new QuoteForm(page);
  await quote.open();
  await quote.fill('Token Restaurant', 'Restaurant', '600000', day(0));
  await quote.create.click();
  await expectDetails(page, {'Business name': 'Token Restaurant', Status: 'Waiting for review'});
  const review = new ReviewForm(page);
  await review.comment.fill('Seen on site');
  await review.approve.click();
  // The API refuses it: the same agent created the quote.
  await expect(page.getByRole('alert')).toBeVisible();
  await header(page).getByRole('link', {name: 'Quotes', exact: true}).click();
  await expect(heading(page, 'Quotes')).toBeVisible();
  await header(page).getByRole('link', {name: 'Policies', exact: true}).click();
  await expect(heading(page, 'Policies')).toBeVisible();
  await quote.open();
  await quote.fill('Token Office', 'Office', '10000', day(0));
  await quote.create.click();
  await issueButton(page).click();
  await expect(page).toHaveURL(/\/policies\/[0-9a-f-]{36}$/);
  const form = new EndorseForm(page);
  await form.open(policy);
  await form.fill('600000.00', day(0), 'New stock');
  await form.send();
  await expect(form.saved).toBeVisible();
  const cancel = new CancelForm(page);
  await cancel.fill(day(0), 'Shop closed');
  await cancel.cancel.click();
  await cancel.confirm.click();
  await expect(cancel.saved).toBeVisible();
  await expect(page.getByText('Service: available')).toBeVisible();

  const seen = [...new Set(requests.map((one) => requestWith(one, answers.given)))];
  const api = [...new Set(requests.filter(isApi).map((one) => requestWith(one, answers.given)))];
  expect(api.filter((one) => !/: access token \d+$/.test(one)), 'requests to the API without the access token').toEqual([]);
  expect(seen.filter((one) => !api.includes(one) && !one.endsWith(': no token')), 'other requests with a token').toEqual([]);
  // The journey has every request that the pages can send.
  const policies = `${url}/api/v1/policies`;
  expect(new Set(api.map((one) => one.replace(/: .*/, '')))).toEqual(new Set([
    `GET ${url}/api/v1/reference-data`, `GET ${url}/api/v1/quotes`, `POST ${url}/api/v1/quotes`, `GET ${url}/api/v1/quotes/<id>`,
    `POST ${url}/api/v1/quotes/<id>/review`, `GET ${policies}`, `POST ${policies}`, `GET ${policies}/<id>`,
    `POST ${policies}/<id>/endorsements/preview`, `POST ${policies}/<id>/endorsements`, `POST ${policies}/<id>/cancellation/preview`,
    `POST ${policies}/<id>/cancellation`,
  ]));
  expect(seen).toContain(`GET ${url}/api/v1/health: no token`);
  expect(seen.some((one) => one.includes('/openid-connect/token: no token')), 'the request for the tokens').toBe(true);
  // Each page has the token of its own login, and not one from before.
  const last = requests.filter(isApi).at(-1)!;
  expect(requestWith(last, answers.given)).toMatch(new RegExp(`: access token ${answers.given.length}$`));
});

/** Opens a list whose policies and their pages are answered in the browser, with a clock that stands still. */
async function openAt(page: Page, start: Date): Promise<TokenAnswers> {
  await setClock(page, start);
  const answers = await TokenAnswers.of(page);
  await page.route(POLICY_API, (route) => route.fulfill(withETag(POLICY, '"0"')));
  await openView(page, SEARCH);
  expect(answers.asked).toEqual(['authorization_code']);
  return answers;
}

testWithOwnSession('E19_AC3 a token with 40 s left is used, and one with 20 s left is renewed before it is used, each time', async ({page}) => {
  const start = new Date();
  const answers = await openAt(page, start);
  const requests = requestsOf(page);
  const next = async (name: 'Policies' | 'Quotes'): Promise<string[]> => {
    const before = requests.length;
    await header(page).getByRole('link', {name, exact: true}).click();
    await expect(heading(page, name)).toBeVisible();
    await expect.poll(() => requests.slice(before).filter(isApi).length).toBeGreaterThan(0);
    return [...new Set(requests.slice(before).filter(isApi).map((one) => requestWith(one, answers.given).replace(/^.*: /, '')))];
  };
  await setClock(page, start, 260);
  expect(await next('Quotes')).toEqual(['access token 1']);
  expect(answers.renewals).toBe(0);

  await setClock(page, start, 280);
  expect(await next('Policies')).toEqual(['access token 2']);
  expect(answers.renewals).toBe(1);
  // The new one lasts as long as the first, and its renewal token works too: Keycloak takes each one only once.
  await setClock(page, start, 540);
  expect(await next('Quotes')).toEqual(['access token 2']);
  await setClock(page, start, 565);
  expect(await next('Policies')).toEqual(['access token 3']);
  expect(answers.renewals).toBe(2);
  await expect(page.getByRole('alert')).toHaveCount(0);
});

testWithOwnSession('E19_AC3 several requests that wait for a new token share one renewal', async ({page}) => {
  const start = new Date();
  const answers = await openAt(page, start);
  const requests = requestsOf(page);
  const visits = visitsOf(page);
  await setClock(page, start, 290);
  const release = answers.hold();
  // The page of a quote or a policy asks for two things at once, and the list that is opened then for more.
  await header(page).getByRole('link', {name: 'Quotes', exact: true}).click();
  await expect.poll(() => answers.renewals).toBe(1);
  await page.getByRole('main').getByRole('link', {name: 'New quote', exact: true}).first().click();
  await expect(heading(page, 'New quote')).toBeVisible();
  await header(page).getByRole('link', {name: 'Policies', exact: true}).click();
  await expect(heading(page, 'Policies')).toBeVisible();
  expect(requests.filter(isApi).length, 'requests before the new token').toBe(0);
  release();

  await expect.poll(() => requests.filter(isApi).length).toBeGreaterThan(0);
  await expect(page.getByRole('main').getByRole('link', {name: /^NC-/}).first()).toBeVisible();
  await page.getByRole('main').getByRole('link', {name: /^NC-/}).first().click();
  await expect(page.getByRole('heading', {level: 1})).toBeVisible();
  expect(answers.renewals, 'renewals').toBe(1);
  expect(requests.filter(isApi).map((one) => requestWith(one, answers.given)).filter((one) => !one.endsWith(': access token 2'))).toEqual([]);
  expect(visits.documents, 'pages that were loaded again').toBe(0);
  await expect(page.getByText('Your session has ended')).toHaveCount(0);
});

testWithOwnSession('E19_AC3 two requests of one page at the same moment share one renewal, and the agent notices nothing', async ({page}) => {
  const start = new Date();
  await setClock(page, start);
  const answers = await TokenAnswers.of(page);
  await page.route('**/api/v1/reference-data', (route) => route.fulfill(json(REFERENCE_DATA)));
  await page.route(POLICY_API, (route) => route.fulfill(withETag(POLICY, '"0"')));
  await page.route((address) => address.pathname === '/api/v1/policies', (route) => route.fulfill(json({
    items: [{id: POLICY_ID, number: POLICY.number, businessName: 'Corner Shop', businessType: 'RETAIL_SHOP', status: 'ACTIVE',
      termStart: POLICY.termStart, termEnd: POLICY.termEnd}], page: 0, size: 20, totalItems: 1, totalPages: 1,
  })));
  await page.goto('/policies');
  const link = page.getByRole('main').getByRole('link', {name: POLICY.number});
  await expect(link).toBeVisible();
  const requests = requestsOf(page);
  const visits = visitsOf(page);
  await setClock(page, start, 290);
  await link.click();

  const form = new EndorseForm(page);
  await expect(form.endorse).toBeEnabled();
  const api = requests.filter(isApi).map((one) => requestWith(one, answers.given));
  expect(api.length, 'requests of the page of a policy').toBeGreaterThanOrEqual(2);
  expect(api.filter((one) => !one.endsWith(': access token 2'))).toEqual([]);
  expect({renewals: answers.renewals, documents: visits.documents}).toEqual({renewals: 1, documents: 0});

  // Another renewal in the middle of the work.
  await form.answerPreview((body) => json({
    effectiveDate: body.effectiveDate, daysRemaining: 182, daysInTerm: 365, before: {insuredValue: '300000.00', annualPremium: '630.00'},
    after: {insuredValue: '600000.00', annualPremium: '1386.00'}, amount: '376.96',
  }));
  await form.fill('600000.00', '2027-06-24', 'New stock');
  await setClock(page, start, 580);
  await form.endorse.click();
  await expect(form.question).toContainText('€376.96');
  await form.back.click();
  await form.expectValues('600000.00', '2027-06-24', 'New stock');
  await expect(page.getByRole('alert')).toHaveCount(0);
  await expect(header(page)).toContainText('Alba Marsh');
  expect({renewals: answers.renewals, documents: visits.documents}).toEqual({renewals: 2, documents: 0});
});

for (const [name, wrong] of Object.entries({'five years ago': '2021-05-05T12:00:00Z', 'in five years': '2031-05-05T12:00:00Z'})) {
  testWithOwnSession(`E19_AC7 the login and the renewal work with the clock of the computer ${name}`, async ({page}) => {
    const start = new Date(wrong);
    await setClock(page, start);
    const answers = await TokenAnswers.of(page);
    const visits = visitsOf(page);
    await page.goto('/quotes');
    await expect(heading(page, 'Quotes')).toBeVisible();
    await expect(header(page)).toContainText('Alba Marsh');
    expect(await page.evaluate(() => new Date().getUTCFullYear())).toBe(start.getUTCFullYear());
    expect(visits.asked, 'visits to the login server').toBe(1);
    expect(answers.asked, 'a token that is valid is not renewed').toEqual(['authorization_code']);

    const requests = requestsOf(page);
    await setClock(page, start, 290);
    await header(page).getByRole('link', {name: 'Policies', exact: true}).click();
    await expect(heading(page, 'Policies')).toBeVisible();
    await expect.poll(() => requests.filter(isApi).map((one) => requestWith(one, answers.given).replace(/^.*: /, '')))
      .toContain('access token 2');
    await expect(page.getByRole('alert')).toHaveCount(0);
    expect(answers.renewals).toBe(1);
  });
}

test('E19_AC7 the settings of the login are never kept, because their answer has the time of the server', async ({request}) => {
  const response = await request.get('/login.json');
  expect(response.status()).toBe(200);
  expect(response.headers()['content-type']).toMatch(/^application\/json/);
  expect(response.headers()['cache-control']).toBe('no-store');
  expect(Math.abs(Date.parse(response.headers()['date']) - Date.now()), 'ms between both clocks').toBeLessThan(60_000);
  expect(await response.json()).toEqual({issuer: '/auth/realms/northgate', clientId: 'northgate-web', scope: 'openid profile'});
});
