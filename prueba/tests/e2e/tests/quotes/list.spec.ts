import {expect, type Locator, type Page} from '@playwright/test';
import {test} from '../login/login';
import {expectDetails, json, loading, problem, QUOTE_ID, SUMMARY} from './quotes';
import {createWaiting} from './review';

const TEXTS = {
  READY: 'Ready', PENDING_REVIEW: 'Waiting for review', REJECTED: 'Rejected', EXPIRED: 'Expired', START_DATE_PASSED: 'Start date passed',
  ISSUED: 'Issued',
};

const isList = (url: URL) => url.pathname === '/api/v1/quotes';
const statusFilter = (page: Page): Locator => page.getByRole('combobox', {name: 'Status', exact: true});
const previous = (page: Page): Locator => page.getByRole('button', {name: 'Previous', exact: true});
const next = (page: Page): Locator => page.getByRole('button', {name: 'Next', exact: true});
const search = (page: Page) => new URL(page.url()).searchParams;

type Asked = {status: string | null; page: number};

/** Answers the list in the browser. The name of each quote says what was asked, for example `PENDING_REVIEW 1 row 3`. */
async function answerList(page: Page, totalItems = 45): Promise<Asked[]> {
  const asked: Asked[] = [];
  await page.route(isList, (route) => {
    const parameters = new URL(route.request().url()).searchParams;
    const [status, number, size] = [parameters.get('status'), Number(parameters.get('page') ?? 0), Number(parameters.get('size') ?? 20)];
    asked.push({status, page: number});
    const rows = Math.max(0, Math.min(size, totalItems - number * size));
    return route.fulfill(json({
      items: Array.from({length: rows}, (_, row) => ({
        ...SUMMARY, id: `${QUOTE_ID.slice(0, -4)}${String(1000 + row)}`, businessName: `${status ?? 'ALL'} ${number} row ${row + 1}`,
        status: status ?? 'READY',
      })),
      page: number, size, totalItems, totalPages: Math.ceil(totalItems / size),
    }));
  });
  return asked;
}

const firstQuote = (page: Page, status: string, number: number): Locator =>
  page.getByRole('link', {name: `${status} ${number} row 1`, exact: true});

test('R07_AC8 the filter of the quotes waiting leads to the page of the quote', async ({page, request}) => {
  const name = `Browser Listed Bar ${Date.now()}`;
  const quoteId = await createWaiting(request, name);
  await page.goto('/');
  await page.getByRole('navigation').getByRole('link', {name: 'Quotes', exact: true}).click();
  await expect(page.getByRole('heading', {name: 'Quotes', exact: true})).toBeVisible();
  expect(new URL(page.url()).pathname).toBe('/quotes');

  await statusFilter(page).selectOption({label: 'Waiting for review'});
  await expect.poll(() => search(page).get('status')).toBe('PENDING_REVIEW');
  const row = page.getByRole('row').filter({hasText: name});
  await expect(row).toContainText('€600,000.00');
  await expect(row).toContainText('Waiting for review');
  await row.getByRole('link', {name, exact: true}).click();

  await expect(page).toHaveURL(new RegExp(`/quotes/${quoteId}$`));
  await expectDetails(page, {'Business name': name, Status: 'Waiting for review'});
});

test('R07_AC8 the list shows the data of each quote and has a link to create one', async ({page}) => {
  const items = Object.keys(TEXTS).map((status, index) => ({...SUMMARY, id: `${QUOTE_ID.slice(0, -1)}${index}`, status}));
  // A JavaScript number would round this amount.
  items[0] = {...items[0], businessName: 'Bar <b>Pepe</b>', insuredValue: '9007199254740993.01'};
  await page.route(isList, (route) => route.fulfill(json({items, page: 0, size: 20, totalItems: 6, totalPages: 1})));
  await page.goto('/quotes');

  await expect(page.getByRole('columnheader')).toHaveText(
    ['Business name', 'Business type', 'Insured value', 'Annual premium', 'Start date', 'Valid until', 'Status', 'Created by']);
  const rows = page.getByRole('row').filter({has: page.getByRole('link')});
  await expect(rows).toHaveCount(6);
  for (const [index, text] of Object.values(TEXTS).entries()) {
    const row = rows.nth(index);
    for (const value of [index === 0 ? '€9,007,199,254,740,993.01' : '€500,000.00', 'Retail shop', '€1,050.00', '5 Jan 2027',
      '22 Jan 2027', text]) {
      await expect(row.getByText(value, {exact: true})).toBeVisible();
    }
    await expect(row).toContainText('Agent B');
    await expect(row.getByRole('link', {name: index === 0 ? 'Bar <b>Pepe</b>' : 'Corner Shop', exact: true}))
      .toHaveAttribute('href', `/quotes/${items[index].id}`);
  }
  await expect(page.getByText('Page 1 of 1', {exact: true})).toBeVisible();
  await expect(previous(page)).toBeDisabled();
  await expect(next(page)).toBeDisabled();

  const options = (await statusFilter(page).locator('option').allInnerTexts()).map((text) => text.trim());
  expect(options[0]).toBe('All');
  expect(options.slice(1).sort()).toEqual(Object.values(TEXTS).sort());
  await page.getByRole('link', {name: 'New quote', exact: true}).click();
  await expect(page).toHaveURL(/\/quotes\/new$/);
});

test('R07_AC8 pages and filter are in the address and survive a reload and the back button', async ({page}) => {
  await answerList(page);
  await page.goto('/quotes');
  await expect(firstQuote(page, 'ALL', 0)).toBeVisible();
  await expect(page.getByText('Page 1 of 3', {exact: true})).toBeVisible();
  await expect(previous(page)).toBeDisabled();

  await next(page).click();
  await expect(firstQuote(page, 'ALL', 1)).toBeVisible();
  await expect(page.getByText('Page 2 of 3', {exact: true})).toBeVisible();
  await expect(previous(page)).toBeEnabled();
  await next(page).click();
  await expect(firstQuote(page, 'ALL', 2)).toBeVisible();
  await expect(page.getByText('Page 3 of 3', {exact: true})).toBeVisible();
  await expect(next(page)).toBeDisabled();
  // The values of the API: the first page is 0.
  expect(search(page).get('page')).toBe('2');

  await page.reload();
  await expect(firstQuote(page, 'ALL', 2)).toBeVisible();
  await page.goBack();
  await expect(firstQuote(page, 'ALL', 1)).toBeVisible();
  await previous(page).click();
  await expect(firstQuote(page, 'ALL', 0)).toBeVisible();
});

test('R07_AC8 a new filter starts at the first page, and the back button returns to the earlier one', async ({page}) => {
  const asked = await answerList(page);
  await page.goto('/quotes?status=EXPIRED&page=1');
  await expect(firstQuote(page, 'EXPIRED', 1)).toBeVisible();
  await expect(statusFilter(page).locator('option:checked')).toHaveText('Expired');
  expect(asked).toEqual([{status: 'EXPIRED', page: 1}]);

  await statusFilter(page).selectOption({label: 'Issued'});
  await expect(firstQuote(page, 'ISSUED', 0)).toBeVisible();
  await expect(page.getByText('Page 1 of 3', {exact: true})).toBeVisible();
  expect(search(page).get('status')).toBe('ISSUED');
  expect(search(page).get('page') ?? '0').toBe('0');
  expect(asked).not.toContainEqual({status: 'ISSUED', page: 1});

  await page.goBack();
  await expect(firstQuote(page, 'EXPIRED', 1)).toBeVisible();
  await expect(statusFilter(page).locator('option:checked')).toHaveText('Expired');
  await statusFilter(page).selectOption({label: 'All'});
  await expect(firstQuote(page, 'ALL', 0)).toBeVisible();
});

test('S31_AC1 the filter Start date passed asks the API for this status, and stays in the address', async ({page}) => {
  const asked = await answerList(page);
  await page.goto('/quotes');
  await expect(firstQuote(page, 'ALL', 0)).toBeVisible();
  await statusFilter(page).selectOption({label: 'Start date passed'});

  await expect(firstQuote(page, 'START_DATE_PASSED', 0)).toBeVisible();
  await expect(page.getByRole('row').filter({has: firstQuote(page, 'START_DATE_PASSED', 0)})).toContainText('Start date passed');
  await expect(page.getByText('Page 1 of 3', {exact: true})).toBeVisible();
  expect(search(page).get('status')).toBe('START_DATE_PASSED');
  expect(asked).toEqual([{status: null, page: 0}, {status: 'START_DATE_PASSED', page: 0}]);
  await page.reload();
  await expect(firstQuote(page, 'START_DATE_PASSED', 0)).toBeVisible();
  await expect(statusFilter(page).locator('option:checked')).toHaveText('Start date passed');
});

test('R07_AC8 a slow older answer does not replace a newer one', async ({page}) => {
  await answerList(page);
  let release = () => {};
  const held = new Promise<void>((done) => (release = done));
  let answered = () => {};
  const late = new Promise<void>((done) => (answered = done));
  await page.route((url) => isList(url) && url.searchParams.get('status') === 'REJECTED', async (route) => {
    await held;
    // The page may have cancelled it.
    await route.fulfill(json({items: [{...SUMMARY, businessName: 'Old answer', status: 'REJECTED'}], page: 0, size: 20, totalItems: 1,
      totalPages: 1})).catch(() => {});
    answered();
  });
  await page.goto('/quotes');
  await expect(firstQuote(page, 'ALL', 0)).toBeVisible();
  const slow = page.waitForRequest((request) => request.url().includes('status=REJECTED'));
  await statusFilter(page).selectOption({label: 'Rejected'});
  await slow;
  await statusFilter(page).selectOption({label: 'Issued'});
  await expect(firstQuote(page, 'ISSUED', 0)).toBeVisible();

  release();
  await late;
  await page.waitForTimeout(500);
  await expect(firstQuote(page, 'ISSUED', 0)).toBeVisible();
  await expect(page.getByText('Old answer')).toHaveCount(0);
});

test('R07_AC8 a list without quotes says so, and a page after the last one leads to the first', async ({page}) => {
  await answerList(page, 0);
  await page.goto('/quotes?status=REJECTED');
  await expect(page.getByText('No quotes found.', {exact: true})).toBeVisible();
  await expect(page.getByRole('link', {name: 'First page', exact: true})).toHaveCount(0);

  await page.unroute(isList);
  await answerList(page, 45);
  await page.goto('/quotes?status=REJECTED&page=7');
  await expect(page.getByText('No quotes found.', {exact: true})).toBeVisible();
  await page.getByRole('link', {name: 'First page', exact: true}).click();
  await expect(firstQuote(page, 'REJECTED', 0)).toBeVisible();
  expect(search(page).get('status')).toBe('REJECTED');
});

test('R07_AC8 the list waits for its answer, and can ask again after a failure', async ({page}) => {
  let release = () => {};
  const held = new Promise<void>((done) => (release = done));
  let fails = true;
  await page.route(isList, async (route) => {
    await held;
    await route.fulfill(fails ? problem(503, 'SERVICE_UNAVAILABLE')
      : json({items: [SUMMARY], page: 0, size: 20, totalItems: 1, totalPages: 1}));
  });
  await page.goto('/quotes');
  await expect(loading(page)).toBeVisible();
  await expect(page.getByRole('alert')).toHaveCount(0);
  await expect(page.getByText('No quotes found.')).toHaveCount(0);

  release();
  await expect(page.getByRole('alert')).toHaveText('The service is not available. Try again in a moment.');
  fails = false;
  await page.getByRole('button', {name: 'Try again', exact: true}).click();
  await expect(page.getByRole('link', {name: 'Corner Shop', exact: true})).toBeVisible();
  await expect(page.getByRole('alert')).toHaveCount(0);
});
