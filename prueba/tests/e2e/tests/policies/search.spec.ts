import {expect, test} from '@playwright/test';
import {json, problem} from '../quotes/quotes';
import {issuePolicy} from './endorsements';
import {expectPolicy} from './policies';
import {found, isSearch, recordMoments, SearchPage, STATUS_TEXTS, SUMMARY, waits} from './search';

const UNAVAILABLE = 'The service is not available. Try again in a moment.';

// With the running API

test('R06_AC1 R06_AC5 an agent finds a policy, opens it and comes back to the same search', async ({page, request}) => {
  const name = `Browser Search ${Date.now()}`;
  const policyId = await issuePolicy(request, `${name} One`);
  await issuePolicy(request, `${name} Two`);
  const {number} = await (await request.get(`/api/v1/policies/${policyId}`)).json();
  const search = new SearchPage(page);
  const link = search.main.getByRole('link', {name: number, exact: true});
  const expectSearch = async () => {
    await expect(search.text).toHaveValue(`${name} one`);
    await search.expectStatus('Active');
    await search.expectAddress(`${name} one`, 'ACTIVE');
    await expect(link).toBeVisible();
    await expect(search.main.getByRole('link', {name: /^NC-/})).toHaveCount(1);
  };
  await page.goto('/policies');
  await expect(search.heading).toBeVisible();

  await search.text.pressSequentially(name);
  await expect(search.main.getByRole('link', {name: /^NC-/})).toHaveCount(2);
  await search.text.pressSequentially(' one');
  await search.status.selectOption({label: 'Active'});
  await expectSearch();
  await page.reload();
  await expectSearch();

  await link.click();
  await expect(page).toHaveURL(new RegExp(`/policies/${policyId}$`));
  await expectPolicy(page, number, {'Business name': `${name} One`});
  await page.goBack();
  await expectSearch();

  await search.status.selectOption({label: 'Cancelled'});
  await expect(search.nothing).toBeVisible();
  await search.text.fill(number);
  await search.status.selectOption({label: 'All'});
  await expect(link).toBeVisible();
});

// With answers of the test

test('R06_AC1 the search shows the data of each policy and has a link to create a quote', async ({page}) => {
  const items = Object.keys(STATUS_TEXTS).map((status, index) => ({
    ...SUMMARY, id: `${SUMMARY.id.slice(0, -1)}${index}`, number: `NC-00012${index}`, status,
  }));
  items[0].businessName = 'Bar <b>Pepe</b>';
  const search = new SearchPage(page);
  await search.answer(() => json({items, page: 0, size: 20, totalItems: 3, totalPages: 1}));
  await page.goto('/policies');

  await expect(search.main.getByRole('columnheader')).toHaveText(
    ['Policy number', 'Business name', 'Business type', 'Status', 'Term start', 'Term end']);
  const rows = search.main.getByRole('row').filter({has: page.getByRole('link')});
  await expect(rows).toHaveCount(3);
  for (const [index, text] of Object.values(STATUS_TEXTS).entries()) {
    await expect(rows.nth(index).getByRole('cell').or(rows.nth(index).getByRole('rowheader'))).toHaveText(
      [items[index].number, items[index].businessName, 'Retail shop', text, '23 Dec 2026', '22 Dec 2027']);
    await expect(rows.nth(index).getByRole('link', {name: items[index].number, exact: true}))
      .toHaveAttribute('href', `/policies/${items[index].id}`);
  }
  await expect(search.main.getByText('Page 1 of 1', {exact: true})).toBeVisible();
  await expect(search.previous).toBeDisabled();
  await expect(search.next).toBeDisabled();
  await expect(search.text).toHaveAttribute('maxlength', '200');
  const options = (await search.status.locator('option').allInnerTexts()).map((text) => text.trim());
  expect(options).toEqual(['All', 'Active', 'Cancelled', 'Expired']);

  await search.main.getByRole('link', {name: 'New quote', exact: true}).click();
  await expect(page).toHaveURL(/\/quotes\/new$/);
});

test('R06_AC5 the text goes to the address 300 ms after the last key, and the status at once', async ({page}) => {
  const search = new SearchPage(page);
  await search.answer();
  const moments = await recordMoments(page);
  await page.goto('/policies');
  await search.expectRows('');

  for (const [text, status, value] of [['corner', 'Active', 'ACTIVE'], ['harbour', 'Cancelled', 'CANCELLED'], ['bakery', 'Expired', 'EXPIRED']]) {
    await search.text.fill('');
    await search.text.pressSequentially(text, {delay: 50});
    await expect.poll(() => search.address('q')).toBe(text);
    await search.status.selectOption({label: status});
    await search.expectAddress(text, value);
    await search.expectRows(text, value);
  }

  const recorded = await moments();
  const ofText = waits(recorded, 'q');
  const ofStatus = waits(recorded, 'status');
  expect(ofText.length).toBeGreaterThanOrEqual(3);
  expect(ofStatus).toHaveLength(3);
  // A timer can end a fraction of a millisecond early.
  expect(Math.min(...ofText), `${ofText}`).toBeGreaterThanOrEqual(299);
  // The best of three: other tests use the same processor.
  expect(Math.min(...ofText), `${ofText}`).toBeLessThan(450);
  expect(Math.min(...ofStatus), `${ofStatus}`).toBeLessThan(150);
});

test('R06_AC5 pages are in the address and survive a reload and the back button', async ({page}) => {
  const search = new SearchPage(page);
  await search.answer();
  await page.goto('/policies?q=corner&status=EXPIRED');
  await search.expectRows('corner', 'EXPIRED');
  await expect(search.main.getByText('Page 1 of 3', {exact: true})).toBeVisible();
  await expect(search.previous).toBeDisabled();

  await search.next.click();
  await search.expectRows('corner', 'EXPIRED', 1);
  await expect(search.main.getByText('Page 2 of 3', {exact: true})).toBeVisible();
  await search.next.click();
  await search.expectRows('corner', 'EXPIRED', 2);
  await expect(search.main.getByText('Page 3 of 3', {exact: true})).toBeVisible();
  await expect(search.next).toBeDisabled();
  await search.expectAddress('corner', 'EXPIRED', 2);

  await page.reload();
  await search.expectRows('corner', 'EXPIRED', 2);
  await expect(search.text).toHaveValue('corner');
  await search.expectStatus('Expired');
  await page.goBack();
  await search.expectRows('corner', 'EXPIRED', 1);
  await search.previous.click();
  await search.expectRows('corner', 'EXPIRED');
});

test('R06_AC5 a new text or status starts at the first page and keeps the other filter', async ({page}) => {
  const search = new SearchPage(page);
  await search.answer();
  await page.goto('/policies?q=corner&status=ACTIVE&page=1');
  await search.expectRows('corner', 'ACTIVE', 1);
  expect(search.asked).toEqual([{q: 'corner', status: 'ACTIVE', page: 1}]);

  await search.text.fill('harbour');
  await search.expectRows('harbour', 'ACTIVE');
  await search.expectAddress('harbour', 'ACTIVE');
  await search.next.click();
  await search.expectRows('harbour', 'ACTIVE', 1);
  await search.status.selectOption({label: 'Expired'});
  await search.expectRows('harbour', 'EXPIRED');
  await search.expectAddress('harbour', 'EXPIRED');
  expect(search.asked).not.toContainEqual({q: 'harbour', status: 'EXPIRED', page: 1});

  await page.goBack();
  await search.expectRows('harbour', 'ACTIVE', 1);
  await expect(search.text).toHaveValue('harbour');
  await search.expectStatus('Active');
  await search.status.selectOption({label: 'All'});
  await search.expectRows('harbour');
  await search.text.fill('');
  await search.expectRows('');
  await search.expectAddress('');
});

test('R06_AC5 slow typing loses nothing, also with slow answers and a space at the end', async ({page}) => {
  test.slow();
  const search = new SearchPage(page);
  await search.answer(async (asked) => {
    await new Promise((done) => setTimeout(done, 500));
    return found(asked);
  });
  await page.goto('/policies');
  await search.text.focus();

  // The keyboard and not the field: the page must not take the focus away either.
  await page.keyboard.type('corner ', {delay: 400});
  await search.expectRows('corner');
  await expect(search.text).toHaveValue('corner ');
  await search.expectAddress('corner');
  await page.waitForTimeout(500);
  await expect(search.text).toHaveValue('corner ');

  await page.keyboard.type('sh', {delay: 400});
  await page.keyboard.type('op  ', {delay: 20});
  await search.expectRows('corner shop');
  await expect(search.text).toHaveValue('corner shop  ');
  await search.expectAddress('corner shop');
  expect(search.asked.map(({q}) => q).filter((q) => q !== q.trim())).toEqual([]);
});

test('R06_AC5 the back button does not go letter by letter', async ({page}) => {
  const search = new SearchPage(page);
  await search.answer();
  await page.goto('/quotes');
  await page.getByRole('navigation').getByRole('link', {name: 'Policies', exact: true}).click();
  await search.expectRows('');
  for (const text of ['c', 'co', 'cor']) {
    await search.text.fill(text);
    await search.expectRows(text);
  }

  await page.goBack();
  await expect(page).toHaveURL(/\/quotes$/);
});

test('R06_AC5 going back to another text while typing shows that text, and the late one never arrives', async ({page}) => {
  const search = new SearchPage(page);
  await search.answer();
  await page.goto('/policies?q=corner');
  await search.expectRows('corner');
  await search.status.selectOption({label: 'Active'});
  await search.expectRows('corner', 'ACTIVE');
  await search.text.fill('harbour');
  await search.expectRows('harbour', 'ACTIVE');

  await search.typeAndThen('harbour office', {back: true});
  await search.expectRows('corner');
  await expect(search.text).toHaveValue('corner');
  await search.expectStatus('All');
  await page.waitForTimeout(700);
  await expect(search.text).toHaveValue('corner');
  await search.expectAddress('corner');
  expect(search.asked.map(({q}) => q)).not.toContain('harbour office');
});

test('R06_AC5 going back to the same text while typing keeps what was typed', async ({page}) => {
  const search = new SearchPage(page);
  await search.answer();
  await page.goto('/policies?q=corner');
  await search.expectRows('corner');
  await search.status.selectOption({label: 'Active'});
  await search.expectRows('corner', 'ACTIVE');

  await search.typeAndThen('corner shop', {back: true});
  await search.expectRows('corner shop');
  await expect(search.text).toHaveValue('corner shop');
  await search.expectStatus('All');
  await search.expectAddress('corner shop');
});

test('R06_AC5 a status or a page chosen while typing does not lose the text', async ({page}) => {
  const search = new SearchPage(page);
  await search.answer();
  await page.goto('/policies?q=corner');
  await search.expectRows('corner');

  await search.typeAndThen('corner shop', {status: 'Expired'});
  await search.expectRows('corner shop', 'EXPIRED');
  await expect(search.text).toHaveValue('corner shop');
  await search.expectStatus('Expired');
  await search.expectAddress('corner shop', 'EXPIRED');

  await search.typeAndThen('corner shop two', {click: search.next});
  // A new text starts at the first page.
  await search.expectRows('corner shop two', 'EXPIRED');
  await expect(search.text).toHaveValue('corner shop two');
  await search.expectAddress('corner shop two', 'EXPIRED');
});

test('R06_AC5 a text typed just before leaving the page does not bring the agent back', async ({page}) => {
  const search = new SearchPage(page);
  await search.answer();
  await page.goto('/policies');
  await search.expectRows('');

  await search.typeAndThen('corner', {click: page.getByRole('navigation').getByRole('link', {name: 'Quotes', exact: true})});
  await expect(page.getByRole('heading', {name: 'Quotes', exact: true})).toBeVisible();
  await page.waitForTimeout(700);
  await expect(page).toHaveURL(/\/quotes$/);
});

test('R06_AC5 a slow older answer does not replace a newer one', async ({page}) => {
  let release = () => {};
  const held = new Promise<void>((done) => (release = done));
  const search = new SearchPage(page);
  await search.answer(async (asked) => {
    if (asked.q === 'corner') {
      await held;
    }
    return found(asked);
  });
  await page.goto('/policies');
  await search.expectRows('');
  await search.text.fill('corner');
  await expect.poll(() => search.asked).toContainEqual({q: 'corner', status: null, page: 0});
  await search.text.fill('harbour');
  await search.expectRows('harbour');

  release();
  await page.waitForTimeout(700);
  await search.expectRows('harbour');
  await expect(search.main.getByText(/^corner ALL/)).toHaveCount(0);
});

test('R06_AC6 the page shows that it loads, and the filters can be used meanwhile', async ({page}) => {
  const search = new SearchPage(page);
  let release = () => {};
  const held = new Promise<void>((done) => (release = done));
  await search.answer(async (asked) => {
    await held;
    return found(asked);
  });
  await page.goto('/policies');
  await expect(search.loading).toBeVisible();
  await expect(search.alert).toHaveCount(0);
  await expect(search.nothing).toHaveCount(0);

  await expectFiltersWork(search);
  await expect(search.loading).toBeVisible();
  release();
  await search.expectRows('used', 'CANCELLED');
  await expect(search.loading).toHaveCount(0);
  await expectFiltersWork(search, 'used again');
  await search.expectRows('used again', 'CANCELLED');
});

test('R06_AC6 a search without results says so, and a page after the last one leads to the first', async ({page}) => {
  const search = new SearchPage(page);
  await search.answer((asked) => found(asked, asked.q === 'corner' ? 45 : 0));
  await page.goto('/policies?q=nobody&status=EXPIRED');
  await expect(search.nothing).toBeVisible();
  await expect(search.firstPage).toHaveCount(0);
  await expect(search.alert).toHaveCount(0);
  await expectFiltersWork(search);

  await page.goto('/policies?q=corner&status=EXPIRED&page=7');
  await expect(search.nothing).toBeVisible();
  await expect(search.text).toHaveValue('corner');
  await search.firstPage.click();
  await search.expectRows('corner', 'EXPIRED');
  await search.expectAddress('corner', 'EXPIRED');
});

test('R06_AC6 after an error the page can ask again', async ({page}) => {
  const search = new SearchPage(page);
  let fails = true;
  await search.answer((asked) => (fails ? problem(503, 'SERVICE_UNAVAILABLE') : found(asked)));
  await page.goto('/policies?q=corner&status=EXPIRED');
  await expect(search.alert).toHaveText(UNAVAILABLE);
  await expect(search.nothing).toHaveCount(0);
  await expectFiltersWork(search);
  await expect(search.alert).toHaveText(UNAVAILABLE);

  fails = false;
  await search.tryAgain.click();
  await search.expectRows('used', 'CANCELLED');
  await expect(search.alert).toHaveCount(0);
  await expect(search.tryAgain).toHaveCount(0);
});

test('R06_AC6 the last search counts after an error, without a second press', async ({page}) => {
  const search = new SearchPage(page);
  await search.answer((asked) => (asked.q === 'corner' ? problem(503, 'SERVICE_UNAVAILABLE') : found(asked)));
  await page.goto('/policies?q=corner');
  await expect(search.alert).toHaveText(UNAVAILABLE);

  await search.text.fill('harbour');
  await search.expectRows('harbour');
  await expect(search.alert).toHaveCount(0);
});

test('R06_AC6 no answer at all gives the message too', async ({page}) => {
  await page.route(isSearch, (route) => route.abort('connectionrefused'));
  const search = new SearchPage(page);
  await page.goto('/policies');
  await expect(search.alert).toHaveText(UNAVAILABLE);
  await expect(search.text).toBeEnabled();
  await expect(search.status).toBeEnabled();
});

/** The page asks for what the agent types and chooses, whatever it shows. */
async function expectFiltersWork(search: SearchPage, text = 'used'): Promise<void> {
  await search.text.fill(text);
  await search.status.selectOption({label: 'Cancelled'});
  await search.expectAddress(text, 'CANCELLED');
  await expect.poll(() => search.asked.at(-1)).toEqual({q: text, status: 'CANCELLED', page: 0});
  await expect(search.text).toHaveValue(text);
  await search.expectStatus('Cancelled');
}
