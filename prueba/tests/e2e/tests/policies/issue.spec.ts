import {expect, type APIRequestContext, type Page} from '@playwright/test';
import {test} from '../login/login';
import {day, detail, expectDetails, json, problem, QUOTE, QUOTE_ID, shown, withStatus} from '../quotes/quotes';
import {expectPolicy, isIssue, issueButton, ISSUED_QUOTE, POLICY, POLICY_ID, termEnd, UUID} from './policies';
import {expectFigure, IN_FORCE} from './summary';

const QUOTE_API = `**/api/v1/quotes/${QUOTE_ID}`;
const ISSUE_API = '**/api/v1/policies';

async function createQuote(request: APIRequestContext, businessName: string): Promise<string> {
  const created = await request.post('/api/v1/quotes', {
    data: {businessName, businessType: 'RETAIL_SHOP', insuredValue: '300000.00', startDate: day(0)},
  });
  expect(created.status(), await created.text()).toBe(201);
  return (await created.json()).id;
}

/** The panel `Policy` of an issued quote (S22_AC4). */
const policyLink = (page: Page) => page.getByRole('main').getByRole('link', {name: 'Open policy', exact: true});
const issuedSentence = (page: Page, number: string) =>
  page.getByRole('main').getByText(`Policy ${number} was issued from this quote.`, {exact: true});

/** Shows a quote that no API has. `current` is what the API answers now. */
async function showQuote(page: Page, current: () => object = () => QUOTE): Promise<void> {
  await page.route(QUOTE_API, (route) => route.fulfill(json(current())));
  await page.goto(`/quotes/${QUOTE_ID}`);
  await expect(issueButton(page)).toBeEnabled();
}

test('R02_AC1 an agent issues a policy from a quote and sees it', async ({page, request}) => {
  const quoteId = await createQuote(request, 'Browser Issue Shop');
  await page.goto(`/quotes/${quoteId}`);
  const answer = page.waitForResponse((response) => isIssue(response.request()));
  await issueButton(page).click();

  const response = await answer;
  expect(response.status()).toBe(201);
  expect(response.request().postDataJSON()).toEqual({quoteId});
  expect(response.request().headers()['idempotency-key']).toMatch(UUID);
  // Through Nginx too, Location has no host and the revision does not change.
  const location = response.headers()['location'];
  expect(location).toMatch(/^\/api\/v1\/policies\/[0-9a-f-]{36}$/);
  expect(response.headers()['etag']).toBe('"0"');
  const policy = await (await request.get(location)).json();

  await expect(page).toHaveURL(new RegExp(`/policies/${policy.id}$`));
  const details = {
    'Business name': 'Browser Issue Shop',
    'Business type': 'Retail shop',
    Status: 'Active',
    'Term start': shown(day(0)),
    'Term end': shown(termEnd()),
  };
  await expectPolicy(page, policy.number, details);
  await expectFigure(page, IN_FORCE, '€630.00', '€300,000.00');
  await page.reload();
  await expectPolicy(page, policy.number, details);
  await expectFigure(page, IN_FORCE, '€630.00', '€300,000.00');

  await detail(page, 'Quote').getByRole('link', {name: 'Open quote', exact: true}).click();
  await expect(page).toHaveURL(new RegExp(`/quotes/${quoteId}$`));
  await expectDetails(page, {Status: 'Issued'});
  await expect(issuedSentence(page, policy.number)).toBeVisible();
  await expect(issueButton(page)).toHaveCount(0);
  await policyLink(page).click();
  await expect(page).toHaveURL(new RegExp(`/policies/${policy.id}$`));
});

for (const status of ['PENDING_REVIEW', 'REJECTED', 'EXPIRED', 'ISSUED']) {
  test(`R02_AC3 a quote with status ${status} has no button to issue`, async ({page}) => {
    await page.route(QUOTE_API, (route) => route.fulfill(json(status === 'ISSUED' ? ISSUED_QUOTE : withStatus(QUOTE, status))));
    await page.goto(`/quotes/${QUOTE_ID}`);

    await expectDetails(page, {'Business name': 'Corner Shop'});
    await expect(issueButton(page)).toHaveCount(0);
    await expect(policyLink(page)).toHaveCount(status === 'ISSUED' ? 1 : 0);
    await expect(issuedSentence(page, 'NC-000123')).toHaveCount(status === 'ISSUED' ? 1 : 0);
  });
}

test('R02_AC4 the button is disabled while the policy is issued, so it is sent once', async ({page}) => {
  let release = () => {};
  const held = new Promise<void>((done) => (release = done));
  let requests = 0;
  await page.route(ISSUE_API, async (route) => {
    requests++;
    await held;
    await route.fulfill(json(POLICY, 201));
  });
  await page.route(`**/api/v1/policies/${POLICY_ID}`, (route) => route.fulfill(json(POLICY)));
  await showQuote(page);
  await issueButton(page).click();

  await expect(issueButton(page)).toBeDisabled();
  release();
  await expect(page).toHaveURL(new RegExp(`/policies/${POLICY_ID}$`));
  expect(requests).toBe(1);
});

test('R02_AC4 after a lost answer, the same key leads to the policy that was issued', async ({page, request}) => {
  const quoteId = await createQuote(request, 'Lost Answer Shop');
  const keys: string[] = [];
  let lost: {id: string} | undefined;
  await page.route(ISSUE_API, async (route) => {
    keys.push(route.request().headers()['idempotency-key']);
    if (lost) {
      return route.continue();
    }
    // The API issues the policy, but the browser never knows.
    const answer = await route.fetch();
    expect(answer.status()).toBe(201);
    lost = await answer.json();
    return route.abort();
  });
  await page.goto(`/quotes/${quoteId}`);
  await issueButton(page).click();
  await expect(page.getByRole('alert')).toHaveText('The service is not available. Try again in a moment.');
  await expect(issueButton(page)).toBeEnabled();

  const repeated = page.waitForResponse((response) => isIssue(response.request()));
  await issueButton(page).click();

  expect((await repeated).headers()['idempotency-replayed']).toBe('true');
  await expect(page).toHaveURL(new RegExp(`/policies/${lost?.id}$`));
  expect(keys).toHaveLength(2);
  expect(keys[0]).toMatch(UUID);
  expect(keys[1]).toBe(keys[0]);
});

test('R02_AC4 each opened quote has its own key', async ({page}) => {
  const keys = new Set<string>();
  await page.route(ISSUE_API, (route) => {
    keys.add(route.request().headers()['idempotency-key']);
    return route.fulfill(problem(503, 'SERVICE_UNAVAILABLE'));
  });
  for (let opened = 0; opened < 2; opened++) {
    await showQuote(page);
    await issueButton(page).click();
    await expect(page.getByRole('alert')).toBeVisible();
  }
  expect(keys.size).toBe(2);
});

test('R02_AC2 an expired quote shows its last valid day and its new status', async ({page}) => {
  let quote: object = QUOTE;
  await page.route(ISSUE_API, (route) => {
    quote = withStatus(QUOTE, 'EXPIRED');
    return route.fulfill(problem(422, 'QUOTE_EXPIRED', {validUntil: '2027-01-22'}));
  });
  await showQuote(page, () => quote);
  await issueButton(page).click();

  await expectDetails(page, {Status: 'Expired'});
  await expect(page.getByRole('alert')).toHaveText('The last valid day of this quote was 22 Jan 2027. Create a new quote.');
  await expect(issueButton(page)).toHaveCount(0);
  expect(new URL(page.url()).pathname).toBe(`/quotes/${QUOTE_ID}`);
});

test('R02_AC3 a quote that another agent issued shows a link to its policy', async ({page}) => {
  let quote: object = QUOTE;
  await page.route(ISSUE_API, (route) => {
    quote = ISSUED_QUOTE;
    return route.fulfill(problem(409, 'QUOTE_ALREADY_ISSUED'));
  });
  await showQuote(page, () => quote);
  await issueButton(page).click();

  await expectDetails(page, {Status: 'Issued'});
  await expect(page.getByRole('alert')).toHaveText('This quote already has a policy.');
  await expect(issuedSentence(page, 'NC-000123')).toBeVisible();
  await expect(policyLink(page)).toHaveAttribute('href', `/policies/${POLICY_ID}`);
  await expect(issueButton(page)).toHaveCount(0);
});

test('R02_AC5 S31_AC2 a passed start date is shown once with the new status, and the button is gone', async ({page}) => {
  const message = 'The start date 23 Dec 2026 has passed. Create a new quote.';
  const ready = {...QUOTE, startDate: '2026-12-23', issueBy: '2026-12-23'};
  let quote: object = ready;
  await page.route(ISSUE_API, (route) => {
    quote = withStatus(ready, 'START_DATE_PASSED');
    return route.fulfill(problem(422, 'QUOTE_START_DATE_PASSED', {startDate: '2026-12-23'}));
  });
  await showQuote(page, () => quote);
  await issueButton(page).click();

  await expectDetails(page, {Status: 'Start date passed'});
  await expect(page.getByRole('alert')).toHaveText(message);
  await expect(page.getByText(message)).toHaveCount(1);
  await expect(page.getByRole('heading', {name: 'Policy', exact: true})).toHaveCount(0);
  await expect(issueButton(page)).toHaveCount(0);
});

for (const [code, message] of Object.entries({
  QUOTE_EXPIRED: 'This quote has expired. Create a new quote.',
  QUOTE_START_DATE_PASSED: 'The start date of this quote has passed. Create a new quote.',
})) {
  test(`${code === 'QUOTE_EXPIRED' ? 'R02_AC2' : 'R02_AC5'} the message of ${code} is readable without params`, async ({page}) => {
    let quote: object = QUOTE;
    await page.route(ISSUE_API, (route) => {
      quote = code === 'QUOTE_START_DATE_PASSED' ? withStatus(QUOTE, 'START_DATE_PASSED') : QUOTE;
      return route.fulfill(problem(422, code));
    });
    await showQuote(page, () => quote);
    await issueButton(page).click();
    await expect(page.getByRole('alert')).toHaveText(message);
  });
}
