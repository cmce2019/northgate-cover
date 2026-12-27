import {expect} from '@playwright/test';
import {test} from '../login/login';
import {day, detail, expectDetails, json, loading, problem, QUOTE, QUOTE_ID, shown, withStatus} from './quotes';

const QUOTE_API = `**/api/v1/quotes/${QUOTE_ID}`;

test('R01_AC6 a quote opened by its address shows its data', async ({page, request}) => {
  const created = await request.post('/api/v1/quotes', {
    data: {businessName: 'Bar <b>Pepe</b> & Söhne', businessType: 'RESTAURANT', insuredValue: '500007.00', startDate: day(60)},
  });
  expect(created.status(), await created.text()).toBe(201);
  const quote = await created.json();

  await page.goto(`/quotes/${quote.id}`);

  await expectDetails(page, {
    'Business name': 'Bar <b>Pepe</b> & Söhne',
    'Business type': 'Restaurant',
    'Insured value': '€500,007.00',
    'Start date': shown(day(60)),
    'Annual premium': '€1,870.03',
    'Valid until': shown(day(30)),
    Status: 'Waiting for review',
  });
  await expect(detail(page, 'Created by')).toContainText(quote.createdBy.name);
  await expect(page.getByRole('link', {name: 'New quote', exact: true})).toHaveCount(0);
  await page.getByRole('navigation').getByRole('link', {name: 'Quotes', exact: true}).click();
  await page.getByRole('link', {name: 'New quote', exact: true}).click();
  await expect(page).toHaveURL(/\/quotes\/new$/);
});

for (const [status, text] of Object.entries({
  READY: 'Ready', PENDING_REVIEW: 'Waiting for review', REJECTED: 'Rejected', EXPIRED: 'Expired', START_DATE_PASSED: 'Start date passed',
  ISSUED: 'Issued',
})) {
  test(`R01_AC6 the status ${status} is shown as ${text}`, async ({page}) => {
    await page.route(QUOTE_API, (route) => route.fulfill(json(withStatus(QUOTE, status))));
    await page.goto(`/quotes/${QUOTE_ID}`);

    await expectDetails(page, {Status: text, 'Valid until': '22 Jan 2027', 'Start date': '5 Jan 2027'});
    await expect(detail(page, 'Created by')).toContainText('Agent B');
  });
}

test('R01_AC6 amounts are shown exactly as the API sends them', async ({page}) => {
  // A JavaScript number would round both.
  await page.route(QUOTE_API, (route) =>
    route.fulfill(json({...QUOTE, insuredValue: '9007199254740993.01', annualPremium: '1234567890123456.79'})));
  await page.goto(`/quotes/${QUOTE_ID}`);

  await expectDetails(page, {
    'Insured value': '€9,007,199,254,740,993.01', 'Annual premium': '€1,234,567,890,123,456.79',
  });
});

test('R01_AC6 dates do not depend on the time zone of the browser', async ({browser, baseURL}) => {
  for (const timezoneId of ['Pacific/Honolulu', 'Pacific/Auckland']) {
    const context = await browser.newContext({baseURL, timezoneId});
    const page = await context.newPage();
    await page.route(QUOTE_API, (route) => route.fulfill(json(QUOTE)));
    await page.goto(`/quotes/${QUOTE_ID}`);
    await expectDetails(page, {'Start date': '5 Jan 2027', 'Valid until': '22 Jan 2027'});
    await context.close();
  }
});

test('R01_AC6 an unknown quote shows its message and a link to create one', async ({page}) => {
  const answer = page.waitForResponse(QUOTE_API);
  await page.goto(`/quotes/${QUOTE_ID}`);

  expect((await answer).status()).toBe(404);
  await expect(page.getByRole('alert')).toHaveText(/quote/i);
  await expect(page.getByRole('button', {name: 'Try again'})).toHaveCount(0);
  await expect(page.getByRole('term')).toHaveCount(0);
  await page.locator('a[href="/quotes/new"]').first().click();
  await expect(page.getByRole('heading', {name: 'New quote', exact: true})).toBeVisible();
});

test('R01_AC6 the page waits for the quote, and can ask again after a failure', async ({page}) => {
  let release = () => {};
  const held = new Promise<void>((done) => (release = done));
  let fails = true;
  await page.route(QUOTE_API, async (route) => {
    await held;
    await route.fulfill(fails ? problem(503, 'SERVICE_UNAVAILABLE') : json(QUOTE));
  });
  await page.goto(`/quotes/${QUOTE_ID}`);
  await expect(loading(page)).toBeVisible();
  await expect(page.getByRole('alert')).toHaveCount(0);
  await expect(page.getByRole('term')).toHaveCount(0);

  release();
  await expect(page.getByRole('alert')).toHaveText('The service is not available. Try again in a moment.');
  fails = false;
  await page.getByRole('button', {name: 'Try again', exact: true}).click();
  await expectDetails(page, {'Business name': 'Corner Shop', 'Annual premium': '€1,050.00'});
  await expect(page.getByRole('alert')).toHaveCount(0);
});

test('R01_AC6 every page has a link to the quotes', async ({page}) => {
  for (const path of ['/', '/quotes/new', `/quotes/${QUOTE_ID}`]) {
    await page.goto(path);
    await expect(page.getByRole('navigation').getByRole('link', {name: 'Quotes', exact: true})).toHaveAttribute('href', '/quotes');
  }
});
