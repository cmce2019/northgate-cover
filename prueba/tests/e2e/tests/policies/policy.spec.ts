import {expect} from '@playwright/test';
import {test} from '../login/login';
import {detail, json, loading, problem, QUOTE_ID} from '../quotes/quotes';
import {expectPolicy, POLICY, POLICY_ID} from './policies';
import {expectFigure, IN_FORCE, scheduledFrom} from './summary';

const POLICY_API = `**/api/v1/policies/${POLICY_ID}`;

for (const [status, text] of Object.entries({ACTIVE: 'Active', CANCELLED: 'Cancelled', EXPIRED: 'Expired'})) {
  test(`R02_AC1 a policy with status ${status} is shown as ${text}`, async ({page}) => {
    await page.route(POLICY_API, (route) => route.fulfill(json({...POLICY, status})));
    await page.goto(`/policies/${POLICY_ID}`);

    await expectPolicy(page, 'NC-000123', {
      'Business name': 'Corner Shop',
      'Business type': 'Retail shop',
      Status: text,
      'Term start': '23 Dec 2026',
      'Term end': '22 Dec 2027',
    });
    await expectFigure(page, IN_FORCE, '€630.00', '€300,000.00');
    await expect(detail(page, 'Quote').getByRole('link', {name: 'Open quote', exact: true})).toHaveAttribute('href', `/quotes/${QUOTE_ID}`);
  });
}

test('R02_AC1 the page shows the premium of the newest version, also before the term starts', async ({page}) => {
  const [first] = POLICY.versions;
  await page.route(POLICY_API, (route) => route.fulfill(json({
    ...POLICY,
    premiumInForce: null,
    versions: [
      {...first, state: 'NOT_IN_FORCE'},
      {...first, number: 2, insuredValue: '600000.00', annualPremium: '1386.00', state: 'SCHEDULED'},
    ],
  })));
  await page.goto(`/policies/${POLICY_ID}`);

  await expectPolicy(page, 'NC-000123', {});
  await expectFigure(page, scheduledFrom('2026-12-23'), '€1,386.00', '€600,000.00');
});

test('R02_AC1 an unknown policy shows its message and a link to create a quote', async ({page}) => {
  const answer = page.waitForResponse(POLICY_API);
  await page.goto(`/policies/${POLICY_ID}`);

  expect((await answer).status()).toBe(404);
  await expect(page.getByRole('alert')).toHaveText('This policy does not exist.');
  await expect(page.getByRole('button', {name: 'Try again'})).toHaveCount(0);
  await expect(page.getByRole('term')).toHaveCount(0);
  await page.getByRole('link', {name: 'New quote', exact: true}).click();
  await expect(page).toHaveURL(/\/quotes\/new$/);
});

test('R02_AC1 the page waits for the policy, and can ask again after a failure', async ({page}) => {
  let release = () => {};
  const held = new Promise<void>((done) => (release = done));
  let fails = true;
  await page.route(POLICY_API, async (route) => {
    await held;
    await route.fulfill(fails ? problem(503, 'SERVICE_UNAVAILABLE') : json(POLICY));
  });
  await page.goto(`/policies/${POLICY_ID}`);
  await expect(loading(page)).toBeVisible();
  await expect(page.getByRole('alert')).toHaveCount(0);
  await expect(page.getByRole('term')).toHaveCount(0);

  release();
  await expect(page.getByRole('alert')).toHaveText('The service is not available. Try again in a moment.');
  fails = false;
  await page.getByRole('button', {name: 'Try again', exact: true}).click();
  await expectPolicy(page, 'NC-000123', {});
  await expectFigure(page, IN_FORCE, '€630.00', '€300,000.00');
  await expect(page.getByRole('alert')).toHaveCount(0);
});
