import {expect, type Page, type Request} from '@playwright/test';
import {header} from '../interface/pages';
import {CancelForm} from '../policies/cancellations';
import {EndorseForm, issuePolicy} from '../policies/endorsements';
import {issueButton} from '../policies/policies';
import {day, expectDetails, QuoteForm} from '../quotes/quotes';
import {createWaitingOfAnotherAgent, ReviewForm} from '../quotes/review';
import {test} from './login';
import {isApi, requestWith, TokenAnswers} from './tokens';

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
  const waiting = await createWaitingOfAnotherAgent(request, 'Token Restaurant');
  const answers = await TokenAnswers.of(page);
  const requests = requestsOf(page);
  const quote = new QuoteForm(page);
  await page.goto(`/quotes/${waiting}`);
  await expectDetails(page, {'Business name': 'Token Restaurant', Status: 'Waiting for review'});
  const review = new ReviewForm(page);
  await review.comment.fill('Seen on site');
  await review.approve.click();
  await expectDetails(page, {Status: 'Ready', Decision: 'Approved'});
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
