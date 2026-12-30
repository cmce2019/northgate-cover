import {expect} from '@playwright/test';
import {test} from '../login/login';
import {day, expectDetails, QuoteForm, shown} from './quotes';

const QUOTE_URL = /\/quotes\/[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[0-9a-f]{4}-[0-9a-f]{12}$/;

const isCreate = (request: {method(): string; url(): string}) =>
  request.method() === 'POST' && new URL(request.url()).pathname === '/api/v1/quotes';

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

