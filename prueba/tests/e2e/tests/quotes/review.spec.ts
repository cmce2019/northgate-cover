import {expect, type Locator, type Page} from '@playwright/test';
import {test} from '../login/login';
import {ISSUED_QUOTE, issueButton} from '../policies/policies';
import {day, detail, expectDetails, json, problem, QUOTE, QUOTE_ID, QuoteForm, withStatus} from './quotes';
import {
  APPROVED, createWaiting, createWaitingOfAnotherAgent, OWN_QUOTE_SENTENCE, PENDING, REVIEW, REVIEW_API, reviewHeading, ReviewForm,
  WAITING_SENTENCE,
} from './review';

const QUOTE_API = `**/api/v1/quotes/${QUOTE_ID}`;

/** Shows a quote that no API has. `current` is what the API answers now. */
async function showQuote(page: Page, current: () => object): Promise<void> {
  await page.route(QUOTE_API, (route) => route.fulfill(json(current())));
  await page.goto(`/quotes/${QUOTE_ID}`);
  await expectDetails(page, {'Business name': 'Corner Shop'});
}

/** The visible text of the elements that `aria-describedby` names. */
function description(field: Locator): Promise<string> {
  return field.evaluate((element) =>
    (element.getAttribute('aria-describedby') ?? '').split(/\s+/).filter(Boolean)
      .map((id) => document.getElementById(id)?.innerText.trim() ?? '').filter(Boolean).join(' '));
}

test('R07_AC2 a large and risky quote shows why it waits and cannot be issued', async ({page}) => {
  const quote = new QuoteForm(page);
  await quote.open();
  await quote.fill('Browser Workshop', 'Workshop', '1500000', day(1));
  await quote.create.click();

  await expectDetails(page, {'Business name': 'Browser Workshop', Status: 'Waiting for review'});
  await expect(reviewHeading(page)).toBeVisible();
  await expect(page.getByText(WAITING_SENTENCE, {exact: true})).toBeVisible();
  await expect(page.getByRole('listitem').filter({hasText: /insured value above/i})).toHaveText(
    ['Insured value above €1,000,000.00', 'Workshop with an insured value above €500,000.00']);
  await expect(issueButton(page)).toHaveCount(0);
});

test('R07_AC2 the thresholds and the type are the ones of the quote', async ({page}) => {
  await showQuote(page, () => PENDING);

  await expect(page.getByText('Insured value above €1,234,567.89', {exact: true})).toBeVisible();
  await expect(page.getByText('Restaurant with an insured value above €345,678.90', {exact: true})).toBeVisible();
  const review = new ReviewForm(page);
  await expect(review.comment).toHaveValue('');
  expect(await review.comment.getAttribute('maxlength')).toBeNull();
  await expect(review.approve).toBeEnabled();
  await expect(review.reject).toBeEnabled();
});

test('R07_AC2 a quote without reasons shows nothing about a review', async ({page}) => {
  await showQuote(page, () => QUOTE);

  await expect(issueButton(page)).toBeVisible();
  await expect(reviewHeading(page)).toHaveCount(0);
  await expect(page.getByText(WAITING_SENTENCE)).toHaveCount(0);
  await expect(page.getByText(/insured value above/i)).toHaveCount(0);
  await expect(page.getByRole('term').filter({hasText: /Decision|Reviewed|Comment/})).toHaveCount(0);
  await new ReviewForm(page).expectAbsent();
});

for (const [name, quote] of Object.entries({
  approved: APPROVED,
  rejected: {...withStatus(PENDING, 'REJECTED'), review: {...REVIEW, decision: 'REJECTED'}},
  'expired without review': withStatus(PENDING, 'EXPIRED'),
  issued: {...withStatus(APPROVED, 'ISSUED'), policy: ISSUED_QUOTE.policy},
})) {
  test(`R07_AC2 a quote that is ${name} keeps its reasons and does not wait`, async ({page}) => {
    await showQuote(page, () => quote);

    await expect(reviewHeading(page)).toBeVisible();
    await expect(page.getByText('Insured value above €1,234,567.89', {exact: true})).toBeVisible();
    await expect(page.getByText('Restaurant with an insured value above €345,678.90', {exact: true})).toBeVisible();
    await expect(page.getByText(WAITING_SENTENCE)).toHaveCount(0);
    await new ReviewForm(page).expectAbsent();
    await expect(issueButton(page)).toHaveCount(name === 'approved' ? 1 : 0);
  });
}

for (const {button, decision, status} of [
  {button: 'approve', decision: 'Approved', status: 'Ready'},
  {button: 'reject', decision: 'Rejected', status: 'Rejected'},
] as const) {
  test(`R07_AC4 another agent can ${button} a quote with a comment`, async ({page, request}) => {
    const quoteId = await createWaitingOfAnotherAgent(request, `Browser ${decision} Bar`);
    await page.goto(`/quotes/${quoteId}`);
    const review = new ReviewForm(page);
    await review.comment.fill('Seen <b>on site</b>\nThe kitchen is new');
    await review[button].click();

    await expectDetails(page, {Status: status, Decision: decision});
    await expect(reviewHeading(page)).toBeFocused();
    const stored = (await (await request.get(`/api/v1/quotes/${quoteId}`)).json()).review;
    const [, year, month, dayOfMonth, time] = /^(\d{4})-(\d\d)-(\d\d)T(\d\d:\d\d).*Z$/.exec(stored.reviewedAt) ?? [];
    const monthName = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'][Number(month) - 1];
    const expectDecision = async () => {
      await expectDetails(page, {
        Status: status, Decision: decision, 'Reviewed on': `${Number(dayOfMonth)} ${monthName} ${year}, ${time} UTC`,
      });
      await expect(detail(page, 'Reviewed by')).toContainText(stored.reviewedBy.name);
      expect((await detail(page, 'Comment').innerText()).trim()).toBe('Seen <b>on site</b>\nThe kitchen is new');
      await expect(issueButton(page)).toHaveCount(button === 'approve' ? 1 : 0);
      await new ReviewForm(page).expectAbsent();
    };
    await expectDecision();
    await page.reload();
    await expectDecision();

    if (button === 'approve') {
      await issueButton(page).click();
      await expect(page).toHaveURL(/\/policies\/[0-9a-f-]{36}$/);
    }
  });
}

test('R07_AC4 S31_AC4 the creator reads that another agent must review the quote, and has no form', async ({page, request}) => {
  await page.goto(`/quotes/${await createWaiting(request, 'Browser Own Bar')}`);

  await expectDetails(page, {'Business name': 'Browser Own Bar', Status: 'Waiting for review'});
  await expect(page.getByText(OWN_QUOTE_SENTENCE, {exact: true})).toBeVisible();
  await expect(page.getByText(WAITING_SENTENCE, {exact: true})).toBeVisible();
  await new ReviewForm(page).expectAbsent();
});

test('R07_AC4 REVIEWER_IS_CREATOR shows the message of the API and keeps the comment', async ({page}) => {
  await page.route(REVIEW_API, (route) => route.fulfill(problem(422, 'REVIEWER_IS_CREATOR')));
  await showQuote(page, () => PENDING);
  const review = new ReviewForm(page);
  await review.comment.fill('I like my own quote');
  await review.approve.click();

  await expect(page.getByRole('alert')).toHaveText('Another agent must review a quote that you created.');
  await expect(review.comment).toHaveValue('I like my own quote');
  await expect(review.approve).toBeEnabled();
  await expect(review.reject).toBeEnabled();
  await expectDetails(page, {Status: 'Waiting for review'});
});

test('R07_AC4 the time of the review is in UTC, whatever the time zone of the browser', async ({browser, baseURL}) => {
  for (const timezoneId of ['Pacific/Honolulu', 'Pacific/Auckland']) {
    const context = await browser.newContext({baseURL, timezoneId});
    const page = await context.newPage();
    await showQuote(page, () => APPROVED);
    await expectDetails(page, {Decision: 'Approved', 'Reviewed on': '23 Dec 2026, 09:15 UTC', Comment: 'Seen on site'});
    await expect(detail(page, 'Reviewed by')).toContainText('Agent C');
    await context.close();
  }
});

test('R07_AC4 both buttons are disabled while the review is saved, so it is sent once', async ({page}) => {
  let release = () => {};
  const held = new Promise<void>((done) => (release = done));
  const sent: unknown[] = [];
  await page.route(REVIEW_API, async (route) => {
    sent.push(route.request().postDataJSON());
    await held;
    await route.fulfill(json({...withStatus(PENDING, 'REJECTED'), review: {...REVIEW, decision: 'REJECTED'}}));
  });
  await showQuote(page, () => PENDING);
  const review = new ReviewForm(page);
  await review.comment.fill('Seen on site');
  await review.reject.click();

  await expect(review.reject).toBeDisabled();
  await expect(review.approve).toBeDisabled();
  release();
  await expectDetails(page, {Status: 'Rejected', Decision: 'Rejected'});
  expect(sent).toEqual([{decision: 'REJECTED', comment: 'Seen on site'}]);
});

test('R07_AC4 after a failure the comment stays and the review can be sent again', async ({page}) => {
  let fails = true;
  await page.route(REVIEW_API, (route) => route.fulfill(fails ? problem(503, 'SERVICE_UNAVAILABLE') : json(APPROVED)));
  await showQuote(page, () => PENDING);
  const review = new ReviewForm(page);
  await review.comment.fill('Seen on site');
  await review.approve.click();
  await expect(page.getByRole('alert')).toHaveText('The service is not available. Try again in a moment.');
  await expect(review.comment).toHaveValue('Seen on site');

  fails = false;
  await review.approve.click();
  await expectDetails(page, {Status: 'Ready', Decision: 'Approved'});
  await expect(page.getByRole('alert')).toHaveCount(0);
});

test('R07_AC5 the page shows the error next to the comment', async ({page, request}) => {
  await page.goto(`/quotes/${await createWaitingOfAnotherAgent(request, 'Browser Wrong Bar')}`);
  const review = new ReviewForm(page);
  const before = await description(review.comment);
  const texts = new Set<string>();
  for (const comment of ['', 'c'.repeat(501)]) {
    await review.comment.fill(comment);
    const answer = page.waitForResponse(REVIEW_API);
    await review.approve.click();

    expect((await answer).status()).toBe(400);
    await expect(page.getByRole('alert')).toHaveText('Some values are not valid. Check them and try again.');
    await expect(review.comment).toHaveAttribute('aria-invalid', 'true');
    await expect(review.comment).toBeFocused();
    await expect(review.comment).toHaveValue(comment);
    await expect(review.approve).toBeEnabled();
    const text = await description(review.comment);
    expect(text).not.toBe(before);
    expect(text).toMatch(/\w+ \w+/);
    texts.add(text);
  }
  expect(texts.size, 'each code has its own text').toBe(2);
});

for (const {criterion, code, status, params, message, quote, shown} of [
  {criterion: 'R07_AC5', code: 'QUOTE_ALREADY_REVIEWED', status: 409, params: {}, message: 'This quote has already been reviewed.',
    quote: APPROVED, shown: 'Ready'},
  {criterion: 'R07_AC5', code: 'QUOTE_ALREADY_ISSUED', status: 409, params: {}, message: 'This quote already has a policy.',
    quote: {...withStatus(APPROVED, 'ISSUED'), policy: ISSUED_QUOTE.policy}, shown: 'Issued'},
  {criterion: 'R07_AC6', code: 'QUOTE_EXPIRED', status: 422, params: {validUntil: '2027-01-22'},
    message: 'The last valid day of this quote was 22 Jan 2027. Create a new quote.', quote: withStatus(PENDING, 'EXPIRED'),
    shown: 'Expired'},
]) {
  test(`${criterion} after ${code} the page shows the new state of the quote and keeps the message`, async ({page}) => {
    let current: object = PENDING;
    await page.route(REVIEW_API, (route) => {
      current = quote;
      return route.fulfill(problem(status, code, params));
    });
    await showQuote(page, () => current);
    const review = new ReviewForm(page);
    await review.comment.fill('Too late');
    await review.reject.click();

    await expectDetails(page, {Status: shown});
    await expect(page.getByRole('alert')).toHaveText(message);
    await review.expectAbsent();
    if ('review' in quote) {
      await expectDetails(page, {Decision: 'Approved', Comment: 'Seen on site'});
    }
  });
}
