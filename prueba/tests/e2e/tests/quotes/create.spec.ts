import {expect, type Locator, type Page} from '@playwright/test';
import {test} from '../login/login';
import {day, expectDetails, json, loading, problem, QUOTE, QUOTE_ID, QuoteForm, REFERENCE_DATA, shown} from './quotes';

const QUOTE_URL = /\/quotes\/[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[0-9a-f]{4}-[0-9a-f]{12}$/;

const isCreate = (request: {method(): string; url(): string}) =>
  request.method() === 'POST' && new URL(request.url()).pathname === '/api/v1/quotes';

/** Answers `POST /quotes` in the browser and keeps what the page sent. */
async function answerCreate(page: Page, answer: ReturnType<typeof json>): Promise<unknown[]> {
  const sent: unknown[] = [];
  await page.unroute('**/api/v1/quotes');
  await page.route('**/api/v1/quotes', (route) => {
    sent.push(route.request().postDataJSON());
    return route.fulfill(answer);
  });
  return sent;
}

async function expectWrong(field: Locator, before: string): Promise<void> {
  await expect(field).toHaveAttribute('aria-invalid', 'true');
  // The error is joined to the field, so its description changes. A hint may be there from the start.
  await expect.poll(() => description(field)).not.toBe(before);
  expect(await description(field)).toMatch(/\w+ \w+/);
  expect(await description(field)).not.toMatch(/undefined|null|NaN|\[object|[A-Z]+_[A-Z]+|for other clients/);
}

/** The visible text of the elements that `aria-describedby` names. */
function description(field: Locator): Promise<string> {
  return field.evaluate((element) =>
    (element.getAttribute('aria-describedby') ?? '').split(/\s+/).filter(Boolean)
      .map((id) => document.getElementById(id)?.innerText.trim() ?? '').filter(Boolean).join(' '));
}

/** The box above the form is the only alert, has the focus and names this many fields (S22_AC7). */
async function expectBox(form: QuoteForm, fields: number): Promise<void> {
  const text = `Correct ${fields} field${fields === 1 ? '' : 's'} to create the quote.`;
  await expect(form.alert).toHaveCount(1);
  await expect(form.alert).toContainText(text);
  await expect(form.page.locator(':focus').filter({hasText: text}), 'the box has the focus').toHaveCount(1);
}

test('R01_AC1 the form leads to the quote with its premium and last valid day', async ({page}) => {
  const form = new QuoteForm(page);
  await form.open();
  await form.fill('Browser Shop', 'Retail shop', '300000.00', day(0));
  const answer = page.waitForResponse((response) => isCreate(response.request()));
  await form.create.click();

  const response = await answer;
  expect(response.status()).toBe(201);
  await expect(page).toHaveURL(QUOTE_URL);
  // Through Nginx too, Location has no host.
  expect(response.headers()['location']).toBe(`/api/v1${new URL(page.url()).pathname}`);
  const details = {
    'Business name': 'Browser Shop',
    'Business type': 'Retail shop',
    'Insured value': '€300,000.00',
    'Start date': shown(day(0)),
    'Annual premium': '€630.00',
    'Valid until': shown(day(30)),
    Status: 'Ready',
  };
  await expectDetails(page, details);

  await page.reload();
  await expectDetails(page, details);
});

test('R01_AC1 the button is disabled while the quote is saved, so it is sent once', async ({page}) => {
  let release = () => {};
  const held = new Promise<void>((done) => (release = done));
  let requests = 0;
  await page.route('**/api/v1/quotes', async (route) => {
    requests++;
    await held;
    await route.fulfill(json(QUOTE, 201));
  });
  await page.route(`**/api/v1/quotes/${QUOTE_ID}`, (route) => route.fulfill(json(QUOTE)));
  const form = new QuoteForm(page);
  await form.open();
  await form.fill('Slow Shop', 'Retail shop', '500000.00', '2027-01-05');
  await form.create.click();

  await expect(form.create).toBeDisabled();
  await form.name.press('Enter');
  release();
  await expect(page).toHaveURL(new RegExp(`/quotes/${QUOTE_ID}$`));
  expect(requests).toBe(1);
});

test('R01_AC3 a value outside the limits shows both limits, keeps the form and can be corrected', async ({page}) => {
  const form = new QuoteForm(page);
  await form.open();
  await form.fill('Small Office', 'Office', '9999.99', day(1));
  const before = await description(form.value);
  await form.create.click();

  await expectBox(form, 1);
  await expectWrong(form.value, before);
  expect(await description(form.value)).toContain('The insured value must be from €10,000.00 to €2,000,000.00.');
  expect(new URL(page.url()).pathname).toBe('/quotes/new');
  await expect(form.name).toHaveValue('Small Office');
  await expect(form.type.locator('option:checked')).toHaveText('Office');
  await expect(form.value).toHaveValue('9999.99');
  await expect(form.startDate).toHaveValue(day(1));
  await expect(form.name).not.toHaveAttribute('aria-invalid', 'true');

  await form.value.fill('10000.00');
  await expect(form.create).toBeEnabled();
  await form.create.click();
  await expect(page).toHaveURL(QUOTE_URL);
  await expectDetails(page, {'Business name': 'Small Office', 'Annual premium': '€150.00', 'Start date': shown(day(1))});
});

test('R01_AC4 a start date outside the limits shows the first and the last day', async ({page}) => {
  const form = new QuoteForm(page);
  await form.open();
  for (const wrong of [day(-1), day(61)]) {
    await form.open();
    await form.fill('Date Shop', 'Retail shop', '300000.00', wrong);
    const before = await description(form.startDate);
    await form.create.click();

    await expectBox(form, 1);
    await expectWrong(form.startDate, before);
    expect(await description(form.startDate)).toContain(`The start date must be from ${shown(day(0))} to ${shown(day(60))}.`);
    await expect(form.startDate).toHaveValue(wrong);
    await expect(form.create).toBeEnabled();
  }
});

test('R01_AC3 R01_AC4 the messages use the limits of the answer and are readable without them', async ({page}) => {
  const form = new QuoteForm(page);
  const cases = [
    {code: 'INSURED_VALUE_OUT_OF_RANGE', field: 'insuredValue', params: {min: '25000.00', max: '1234567.89'},
      message: 'The insured value must be from €25,000.00 to €1,234,567.89.'},
    {code: 'START_DATE_OUT_OF_RANGE', field: 'startDate', params: {min: '2026-12-23', max: '2027-02-21'},
      message: 'The start date must be from 23 Dec 2026 to 21 Feb 2027.'},
  ];
  for (const {code, field, params, message} of cases) {
    const wrong = field === 'startDate' ? form.startDate : form.value;
    await answerCreate(page, problem(422, code, params, {[field]: 'OUT_OF_RANGE'}));
    await form.open();
    await form.create.click();
    await expectBox(form, 1);
    expect(await description(wrong)).toContain(message);

    await answerCreate(page, problem(422, code, {}, {[field]: 'OUT_OF_RANGE'}));
    await form.open();
    const before = await description(wrong);
    await form.create.click();
    await expectBox(form, 1);
    await expectWrong(wrong, before);
    expect(await description(wrong)).not.toMatch(/[{}]|€/);
  }
});

test('R01_AC5 every empty field shows its error, and a corrected one stops showing it', async ({page}) => {
  const form = new QuoteForm(page);
  await form.open();
  const fields = [form.name, form.type, form.value, form.startDate];
  const before = await Promise.all(fields.map(description));
  const answer = page.waitForResponse((response) => isCreate(response.request()));
  await form.create.click();

  expect((await answer).status()).toBe(400);
  await expectBox(form, 4);
  for (const [index, field] of fields.entries()) {
    await expectWrong(field, before[index]);
  }

  await form.name.fill('Corrected Shop');
  await form.create.click();
  await expectBox(form, 3);
  await expect(form.name).not.toHaveAttribute('aria-invalid', 'true');
  await expect(form.type).toHaveAttribute('aria-invalid', 'true');
  await expect(form.name).toHaveValue('Corrected Shop');
});

test('R01_AC5 the page sends what the agent typed and the API checks it', async ({page}) => {
  const form = new QuoteForm(page);
  const longName = 'n'.repeat(201);
  await form.open();
  await form.fill(longName, 'Workshop', '300,000', day(1));
  const before = [await description(form.name), await description(form.value)];
  const answer = page.waitForResponse((response) => isCreate(response.request()));
  await form.create.click();

  const response = await answer;
  expect(response.status()).toBe(400);
  expect(response.request().postDataJSON()).toEqual(
    {businessName: longName, businessType: 'WORKSHOP', insuredValue: '300,000', startDate: day(1)});
  await expectWrong(form.name, before[0]);
  await expectWrong(form.value, before[1]);
  await expectBox(form, 2);
  await expect(form.name).toHaveValue(longName);
  await expect(form.value).toHaveValue('300,000');
  await expect(form.type).not.toHaveAttribute('aria-invalid', 'true');
  await expect(form.startDate).not.toHaveAttribute('aria-invalid', 'true');
});

test('R01_AC5 each code of a field has its own text', async ({page}) => {
  const form = new QuoteForm(page);
  const texts = new Set<string>();
  for (const code of ['REQUIRED', 'TOO_LONG', 'INVALID_FORMAT']) {
    await answerCreate(page, problem(400, 'VALIDATION_FAILED', {}, {businessName: code}));
    await form.open();
    const before = await description(form.name);
    await form.create.click();
    await expectWrong(form.name, before);
    texts.add(await description(form.name));
  }
  expect(texts.size).toBe(3);
});

test('R01_AC7 the form starts empty and shows the types and limits of the API', async ({page}) => {
  const form = new QuoteForm(page);
  await form.open();

  for (const field of [form.name, form.value, form.startDate]) {
    await expect(field).toHaveValue('');
    for (const attribute of ['maxlength', 'min', 'max']) {
      expect(await field.getAttribute(attribute), attribute).toBeNull();
    }
  }
  await expect(form.value).toHaveAttribute('inputmode', 'decimal');
  await expect(form.startDate).toHaveAttribute('type', 'date');
  const options = await form.type.locator('option').allInnerTexts();
  expect(options.slice(-4)).toEqual(['Office', 'Retail shop', 'Restaurant', 'Workshop']);
  // Nothing is chosen for the agent.
  expect(['Office', 'Retail shop', 'Restaurant', 'Workshop'])
    .not.toContain((await form.type.locator('option:checked').allInnerTexts()).join());
  await expect(page.getByText('From 10,000.00 to 2,000,000.00 euros, without thousands separators')).toBeVisible();
  await expect(page.getByText('Today or up to 60 days ahead (Europe/Madrid)')).toBeVisible();
});

test('R01_AC7 the form shows other types and limits when the API answers with them', async ({page}) => {
  await page.route('**/api/v1/reference-data', (route) => route.fulfill(json({
    ...REFERENCE_DATA,
    businessTypes: [
      {code: 'WORKSHOP', name: 'Garage', ratePerThousand: '9.99'},
      {code: 'OFFICE', name: 'Consulting room', ratePerThousand: '0.10'},
    ],
    minInsuredValue: '25000.00',
    maxInsuredValue: '1234567.89',
    maxStartDaysAhead: 45,
    businessTimeZone: 'Atlantic/Canary',
  })));
  const sent = await answerCreate(page, problem(400, 'VALIDATION_FAILED', {}, {businessName: 'REQUIRED'}));
  const form = new QuoteForm(page);
  await form.open();

  const options = await form.type.locator('option').allInnerTexts();
  expect(options.slice(-2)).toEqual(['Garage', 'Consulting room']);
  expect(options).not.toContain('Restaurant');
  await expect(page.getByText('From 25,000.00 to 1,234,567.89 euros, without thousands separators')).toBeVisible();
  await expect(page.getByText('Today or up to 45 days ahead (Atlantic/Canary)')).toBeVisible();

  await form.fill('Other Shop', 'Garage', '1', '2020-02-29');
  await form.create.click();
  await expect(form.alert).toBeVisible();
  expect(sent).toEqual([{businessName: 'Other Shop', businessType: 'WORKSHOP', insuredValue: '1', startDate: '2020-02-29'}]);
});

test('R01_AC7 the form waits for the reference data, and can ask again after a failure', async ({page}) => {
  let release = () => {};
  const held = new Promise<void>((done) => (release = done));
  let fails = true;
  await page.route('**/api/v1/reference-data', async (route) => {
    await held;
    await (fails ? route.fulfill(problem(503, 'SERVICE_UNAVAILABLE')) : route.continue());
  });
  const form = new QuoteForm(page);
  await page.goto('/quotes/new');
  await expect(loading(page)).toBeVisible();
  await expect(form.alert).toHaveCount(0);

  release();
  await expect(form.alert).toHaveText('The service is not available. Try again in a moment.');
  fails = false;
  await page.getByRole('button', {name: 'Try again', exact: true}).click();
  await expect(form.create).toBeEnabled();
  await expect(form.type.locator('option').filter({hasText: 'Workshop'})).toHaveCount(1);
  await expect(form.alert).toHaveCount(0);
});

test('R01_AC7 only the reference data may be cached, also through Nginx', async ({request}) => {
  const cache = async (path: string) => (await request.get(path)).headers()['cache-control'];

  expect(await cache('/api/v1/reference-data')).toBe('max-age=300');
  expect(await cache(`/api/v1/quotes/${QUOTE_ID}`)).toBe('no-store');
  const created = await request.post('/api/v1/quotes', {
    data: {businessName: 'Cache Shop', businessType: 'OFFICE', insuredValue: '10000.00', startDate: day(1)},
  });
  expect(created.status()).toBe(201);
  expect(created.headers()['cache-control']).toBe('no-store');
  expect(await cache(created.headers()['location'])).toBe('no-store');
});
