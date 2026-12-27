import {expect, type Page} from '@playwright/test';
import {header} from '../interface/pages';
import {expectRows, movementsTable} from '../policies/history';
import {issueButton} from '../policies/policies';
import {day, detail, expectDetails, QuoteForm} from '../quotes/quotes';
import {OWN_QUOTE_SENTENCE, ReviewForm} from '../quotes/review';
import {AGENTS, sessionOf, takeTurn, test, type Agent} from './login';

/** Its own browser window, where this agent has logged in. */
async function pageOf(first: Page, agent: Agent): Promise<Page> {
  const baseURL = process.env['BASE_URL']!;
  const context = await first.context().browser()!.newContext({baseURL, storageState: await sessionOf(baseURL, agent)});
  return context.newPage();
}

async function open(page: Page, path: string, agent: Agent): Promise<void> {
  await takeTurn();
  await page.goto(path);
  await expect(header(page).getByText(`Working as ${AGENTS[agent].name}`, {exact: true})).toBeVisible();
}

test('E04_AC5 NFR1_AC3 Alba cannot approve her own quote, Bruno approves it, and the page shows who did what', async ({page: alba, request}) => {
  test.slow();
  const form = new QuoteForm(alba);
  await form.open();
  await expect(header(alba).getByText('Working as Alba Marsh', {exact: true})).toBeVisible();
  await form.fill('Two Agents Bar', 'Restaurant', '600000', day(0));
  await form.create.click();
  await expectDetails(alba, {'Business name': 'Two Agents Bar', Status: 'Waiting for review'});
  await expect(detail(alba, 'Created by')).toContainText('Alba Marsh');
  const path = new URL(alba.url()).pathname;

  await expect(alba.getByText(OWN_QUOTE_SENTENCE, {exact: true})).toBeVisible();
  await new ReviewForm(alba).expectAbsent();
  // The page offers no review, so the test asks the API with the token of Alba.
  const refused = await request.post(`/api/v1${path}/review`, {data: {decision: 'APPROVED', comment: 'I like my own quote'}});
  expect(refused.status(), await refused.text()).toBe(422);
  expect(((await refused.json()) as {code: string}).code).toBe('REVIEWER_IS_CREATOR');
  expect(((await (await request.get(`/api/v1${path}`)).json()) as {status: string}).status).toBe('PENDING_REVIEW');

  const bruno = await pageOf(alba, 'agent-b');
  try {
    await open(bruno, path, 'agent-b');
    await expect(detail(bruno, 'Created by')).toContainText('Alba Marsh');
    const review = new ReviewForm(bruno);
    await review.comment.fill('Seen on site');
    await review.approve.click();
    await expectDetails(bruno, {Status: 'Ready', Decision: 'Approved'});
    await expect(detail(bruno, 'Reviewed by')).toContainText('Bruno Field');

    // Alba sees the same after she opens the quote again, and the policy has her name.
    await open(alba, path, 'agent-a');
    await expectDetails(alba, {Status: 'Ready', Decision: 'Approved'});
    await expect(detail(alba, 'Created by')).toContainText('Alba Marsh');
    await expect(detail(alba, 'Reviewed by')).toContainText('Bruno Field');
    await issueButton(alba).click();
    await expect(alba).toHaveURL(/\/policies\/[0-9a-f-]{36}$/);
    await expectRows(movementsTable(alba), ['Type', 'Amount'], [['Issue', '€2,244.00']]);
    await expect(movementsTable(alba)).toContainText('Alba Marsh');
  } finally {
    await bruno.context().close();
  }
});
