import {expect, type Locator, type Page} from '@playwright/test';
import {outside, WHOLE} from '../interface/in-sight';
import {measure} from '../interface/measure';
import {PHONE, settled} from '../interface/pages';
import {cardOf, markCards} from '../interface/theme';
import {test} from '../login/login';
import {ISSUED_QUOTE, issueButton} from '../policies/policies';
import {summary} from '../policies/summary';
import {detail, expectDetails, json, problem, QUOTE, QUOTE_ID, REFERENCE_DATA, shown, withStatus} from './quotes';
import {
  APPROVED, createWaiting, createWaitingOfAnotherAgent, OWN_QUOTE_SENTENCE, PENDING, REVIEW, REVIEW_API, reviewHeading, ReviewForm,
  WAITING_SENTENCE,
} from './review';

/*
 * What the page says about the last day to issue a quote (S31). The API alone knows which day it is: `QuoteStartDateAcceptanceTest` moves its
 * clock over each midnight, and here the answers are invented, with dates that the page cannot confuse with today.
 */

const QUOTE_API = `**/api/v1/quotes/${QUOTE_ID}`;
const ISSUE_API = '**/api/v1/policies';
/** The dates of S31_AC1. */
const DATES = {startDate: '2026-12-24', validUntil: '2027-01-23'};
const PASSED_TEXT = 'The start date 24 Dec 2026 has passed. Create a new quote.';

const main = (page: Page): Locator => page.getByRole('main');
const policyHeading = (page: Page): Locator => main(page).getByRole('heading', {name: 'Policy', exact: true, level: 2});

/** Shows a quote that no API has. `current` is what the API answers now. */
async function showQuote(page: Page, current: () => object): Promise<void> {
  await page.route('**/api/v1/reference-data', (route) => route.fulfill(json(REFERENCE_DATA)));
  await page.route(QUOTE_API, (route) => route.fulfill(json(current())));
  await page.goto(`/quotes/${QUOTE_ID}`);
  await expectDetails(page, {'Business name': 'Corner Shop'});
}

/** Neither to review nor to issue, and no last day to do it. */
async function expectNothingToDo(page: Page): Promise<void> {
  await expect(main(page).getByRole('button')).toHaveCount(0);
  await expect(main(page).getByRole('textbox')).toHaveCount(0);
  await expect(detail(page, 'Issue by')).toHaveCount(0);
  await expect(page.getByText(WAITING_SENTENCE)).toHaveCount(0);
  await expect(page.getByText(OWN_QUOTE_SENTENCE)).toHaveCount(0);
}

const labels = async (page: Page) => (await summary(page)).map(({label}) => label);

test.describe('start date passed', () => {
  test.use({viewport: PHONE});

  for (const [name, quote] of Object.entries({
    'that needs no review': QUOTE, 'that nobody reviewed': PENDING, 'that was approved': APPROVED,
  })) {
    test(`S31_AC1 S31_AC2 a quote ${name} says once that its start date has passed, and offers nothing`, async ({page}) => {
      await showQuote(page, () => ({...withStatus(quote, 'START_DATE_PASSED'), ...DATES}));

      await expectDetails(page, {Status: 'Start date passed', 'Start date': '24 Dec 2026', 'Valid until': '23 Jan 2027'});
      await expect(policyHeading(page)).toHaveCount(1);
      await markCards(page);
      await expect(cardOf(policyHeading(page))).toContainText(PASSED_TEXT);
      await expect(page.getByText(PASSED_TEXT)).toHaveCount(1);
      await expect(page.getByRole('alert')).toHaveCount(0);
      await expectNothingToDo(page);
      await expect(reviewHeading(page)).toHaveCount(quote === QUOTE ? 0 : 1);
      await expect(detail(page, 'Decision')).toHaveCount(quote === APPROVED ? 1 : 0);
      await settled(page);
      expect(await measure(page)).toEqual({sideways: 0, hidden: [], overlaps: [], scrolled: []});
    });
  }

  for (const {action, name, quote} of [
    {action: 'Issue policy', name: 'a ready quote', quote: QUOTE},
    {action: 'Issue policy', name: 'an approved quote', quote: APPROVED},
    {action: 'Approve', name: 'a waiting quote', quote: PENDING},
    {action: 'Reject', name: 'a waiting quote', quote: PENDING},
  ]) {
    test(`S31_AC2 the page of ${name} from the day before says after ${action} that the start date has passed`, async ({page}) => {
      const dayBefore = {...quote, ...DATES, issueBy: DATES.startDate};
      let current: object = dayBefore;
      await page.route(action === 'Issue policy' ? ISSUE_API : REVIEW_API, (route) => {
        current = withStatus(dayBefore, 'START_DATE_PASSED');
        return route.fulfill(problem(422, 'QUOTE_START_DATE_PASSED', {startDate: DATES.startDate}));
      });
      await showQuote(page, () => current);
      await expectDetails(page, {'Issue by': '24 Dec 2026'});
      if (action !== 'Issue policy') {
        await new ReviewForm(page).comment.fill('Seen on site');
      }
      await main(page).getByRole('button', {name: action, exact: true}).click();

      await expectDetails(page, {Status: 'Start date passed'});
      const alert = page.getByRole('alert');
      await expect(alert).toHaveText(PASSED_TEXT);
      await expect(page.getByText(PASSED_TEXT)).toHaveCount(1);
      await expect(policyHeading(page)).toHaveCount(0);
      await expect(reviewHeading(page)).toHaveCount(quote === QUOTE ? 0 : 1);
      await expectNothingToDo(page);
      await settled(page);
      expect(await alert.evaluate(outside), 'px of the alert outside the window').toEqual(WHOLE);

      // Loaded again there is no error, so the card says it.
      await page.reload();
      await expect(policyHeading(page)).toHaveCount(1);
      await expectDetails(page, {Status: 'Start date passed'});
      await expect(page.getByText(PASSED_TEXT)).toHaveCount(1);
      await expect(alert).toHaveCount(0);
      await expectNothingToDo(page);
    });
  }

  test('S31_AC2 another error keeps the card: somebody approved the quote before its start date passed', async ({page}) => {
    let current: object = {...PENDING, ...DATES, issueBy: DATES.startDate};
    await page.route(REVIEW_API, (route) => {
      current = {...withStatus(APPROVED, 'START_DATE_PASSED'), ...DATES};
      return route.fulfill(problem(409, 'QUOTE_ALREADY_REVIEWED'));
    });
    await showQuote(page, () => current);
    const review = new ReviewForm(page);
    await review.comment.fill('Seen on site');
    await review.approve.click();

    await expectDetails(page, {Status: 'Start date passed', Decision: 'Approved'});
    await expect(page.getByRole('alert')).toHaveText('This quote has already been reviewed.');
    await expect(policyHeading(page)).toHaveCount(1);
    await expect(page.getByText(PASSED_TEXT)).toHaveCount(1);
    await expectNothingToDo(page);
  });
});

test('S31_AC1 S31_AC3 a start date far in the past is ready when the API says so', async ({page}) => {
  await showQuote(page, () => ({...QUOTE, startDate: '2020-01-02', validUntil: '2020-01-20', issueBy: '2020-01-02'}));

  await expectDetails(page, {Status: 'Ready', 'Issue by': '2 Jan 2020'});
  await expect(issueButton(page)).toBeEnabled();
  await expect(policyHeading(page)).toHaveCount(0);
});

test('S31_AC1 S31_AC2 a start date far in the future has passed when the API says so', async ({page}) => {
  await showQuote(page, () => ({...withStatus(QUOTE, 'START_DATE_PASSED'), startDate: '2999-12-30', validUntil: '2999-12-31'}));

  await expectDetails(page, {Status: 'Start date passed'});
  await expect(page.getByText('The start date 30 Dec 2999 has passed. Create a new quote.')).toHaveCount(1);
  await expect(issueButton(page)).toHaveCount(0);
});

// Neither of the two dates of the quote: the page shows the day that the API sends (ARC-10).
for (const [name, quote] of Object.entries({ready: QUOTE, approved: APPROVED, waiting: PENDING})) {
  test(`S31_AC3 the last value of a quote that is ${name} is Issue by, with the day of the API`, async ({page}) => {
    await showQuote(page, () => ({...quote, issueBy: '2027-01-03'}));

    await expectDetails(page, {'Issue by': '3 Jan 2027', 'Start date': '5 Jan 2027', 'Valid until': '22 Jan 2027'});
    expect((await labels(page)).slice(0, 7)).toEqual(
      ['Annual premium', 'Insured value', 'Business type', 'Start date', 'Valid until', 'Created by', 'Issue by']);
  });
}

for (const {action, answer, status, days} of [
  {action: 'Approve', answer: APPROVED, status: 'Ready', days: ['5 Jan 2027']},
  {action: 'Reject', answer: {...withStatus(PENDING, 'REJECTED'), review: {...REVIEW, decision: 'REJECTED'}}, status: 'Rejected', days: []},
]) {
  test(`S31_AC3 after ${action} the page has the last day of the answer`, async ({page}) => {
    await page.route(REVIEW_API, (route) => route.fulfill(json(answer)));
    await showQuote(page, () => PENDING);
    await expectDetails(page, {'Issue by': '5 Jan 2027'});
    await new ReviewForm(page).comment.fill('Seen on site');
    await main(page).getByRole('button', {name: action, exact: true}).click();

    await expectDetails(page, {Status: status});
    await expect(detail(page, 'Issue by')).toHaveText(days);
  });
}

for (const [name, quote] of Object.entries({
  expired: withStatus(PENDING, 'EXPIRED'), issued: ISSUED_QUOTE,
})) {
  test(`S31_AC3 S31_AC4 a quote that is ${name} has no Issue by, and nobody reads that they created it`, async ({page}) => {
    await showQuote(page, () => quote);

    await expect(detail(page, 'Created by')).toHaveText('Agent B');
    expect((await labels(page)).at(5)).toBe('Created by');
    await expect(detail(page, 'Issue by')).toHaveCount(0);
    await expect(page.getByText(OWN_QUOTE_SENTENCE)).toHaveCount(0);
  });
}

// The name of the creator says the opposite of `canReview`: the page never compares agents (ARC-10).
test('S31_AC4 who cannot review a waiting quote reads why, below the general sentence, and has no form', async ({page}) => {
  await showQuote(page, () => ({...PENDING, canReview: false, createdBy: {id: 'agent-z', name: 'Agent Z'}}));

  const own = page.getByText(OWN_QUOTE_SENTENCE, {exact: true});
  await expect(own).toBeVisible();
  const general = page.getByText(WAITING_SENTENCE, {exact: true});
  await expect(general).toBeVisible();
  expect((await own.boundingBox())!.y).toBeGreaterThan((await general.boundingBox())!.y);
  await markCards(page);
  await expect(cardOf(reviewHeading(page))).toContainText(OWN_QUOTE_SENTENCE);
  await new ReviewForm(page).expectAbsent();
  await expect(main(page).getByRole('button')).toHaveCount(0);
  await expect(page.getByText(/Your decision is final/)).toHaveCount(0);
  await expectDetails(page, {'Issue by': '5 Jan 2027'});
});

test('S31_AC4 who can review a waiting quote has the form, and does not read that they created it', async ({page}) => {
  await showQuote(page, () => ({...PENDING, createdBy: {id: 'agent-a', name: 'Alba Marsh'}}));

  const {comment, approve, reject} = new ReviewForm(page);
  await expect(comment).toBeVisible();
  await expect(approve).toBeEnabled();
  await expect(reject).toBeEnabled();
  await expect(page.getByText(WAITING_SENTENCE, {exact: true})).toBeVisible();
  await expect(page.getByText(OWN_QUOTE_SENTENCE)).toHaveCount(0);
});

test('S31_AC3 S31_AC4 the page shows the last day and the review that the running API gives to each agent', async ({page, request}) => {
  const [mine, other] = [await createWaiting(request, 'Issue By Own Bar'), await createWaitingOfAnotherAgent(request, 'Issue By Other Bar')];
  const review = new ReviewForm(page);
  for (const [id, name, canReview] of [[mine, 'Issue By Own Bar', false], [other, 'Issue By Other Bar', true]] as const) {
    const quote = (await (await request.get(`/api/v1/quotes/${id}`)).json()) as {startDate: string; issueBy: string; canReview: boolean};
    // It starts tomorrow, long before its last valid day.
    expect({issueBy: quote.issueBy, canReview: quote.canReview}).toEqual({issueBy: quote.startDate, canReview});
    await page.goto(`/quotes/${id}`);
    await expectDetails(page, {'Business name': name, Status: 'Waiting for review', 'Issue by': shown(quote.startDate)});
    await expect(page.getByText(OWN_QUOTE_SENTENCE, {exact: true})).toHaveCount(canReview ? 0 : 1);
    await expect(review.approve).toHaveCount(canReview ? 1 : 0);
  }
});
