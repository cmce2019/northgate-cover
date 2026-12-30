import {expect, type APIRequestContext, type Page} from '@playwright/test';
import {test} from '../login/login';
import {day, detail, expectDetails, shown} from '../quotes/quotes';
import {expectPolicy, isIssue, issueButton, termEnd, UUID} from './policies';
import {expectFigure, IN_FORCE} from './summary';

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
