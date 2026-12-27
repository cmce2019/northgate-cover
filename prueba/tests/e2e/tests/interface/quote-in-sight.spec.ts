import {expect, type Locator, type Page} from '@playwright/test';
import {test} from '../login/login';
import {ISSUED_QUOTE} from '../policies/policies';
import {json, loading, problem, QUOTE, QUOTE_ID, QuoteForm, REFERENCE_DATA, titleStatus, withStatus} from '../quotes/quotes';
import {APPROVED, PENDING, REVIEW_API, ReviewForm} from '../quotes/review';
import {
  AT_THE_END, countAnnounced, hasFocus, IN_THE_MIDDLE, loseTheScrollOfFocus, NEAR_THE_LOWER_EDGE, NEAR_THE_UPPER_EDGE, outside, pressEnterAt, type TopIn,
  WHOLE,
} from './in-sight';
import {COMPUTER, doubleText, PHONE, SESSION_ENDED_TEXT, settled} from './pages';

/*
 * What the agent sees after an error of a quote (S29): the alert, the box with the wrong fields or the rejected comment is whole in the
 * window, wherever the page was when the agent pressed. The same as `message-in-sight.spec.ts` for the page of a policy.
 */

const QUOTE_API = `**/api/v1/quotes/${QUOTE_ID}`;
const ACTION_APIS = {'Create quote': '**/api/v1/quotes', 'Issue policy': '**/api/v1/policies', Approve: REVIEW_API, Reject: REVIEW_API};
type Action = keyof typeof ACTION_APIS;
type Answer = ReturnType<typeof problem>;
type Failure = {name: string; message: string; answer: Answer | 'no connection'};

const UNAVAILABLE: Failure = {
  name: '503', message: 'The service is not available. Try again in a moment.', answer: problem(503, 'SERVICE_UNAVAILABLE'),
};
const NO_CONNECTION: Failure = {...UNAVAILABLE, name: 'no connection', answer: 'no connection'};
const IS_CREATOR: Failure = {
  name: 'REVIEWER_IS_CREATOR', message: 'Another agent must review a quote that you created.', answer: problem(422, 'REVIEWER_IS_CREATOR'),
};
const SESSION_ENDED: Failure = {name: 'UNAUTHENTICATED', message: SESSION_ENDED_TEXT, answer: problem(401, 'UNAUTHENTICATED')};
const FORBIDDEN: Failure = {
  name: 'FORBIDDEN', message: 'Your account cannot use Northgate Cover. Ask for access or log in as another agent.',
  answer: problem(403, 'FORBIDDEN'),
};
const OTHER_FIELD: Failure = {
  name: 'an error of a field that the page does not have', message: 'Some values are not valid. Check them and try again.',
  answer: problem(400, 'VALIDATION_FAILED', {}, {other: 'REQUIRED'}),
};

const buttonOf = (page: Page, name: Action | 'Log in again'): Locator => page.getByRole('button', {name, exact: true});

/** Every request of this action gets this answer. */
async function fail(page: Page, action: Action, {answer}: Pick<Failure, 'answer'>): Promise<void> {
  await page.route(ACTION_APIS[action], (route) =>
    (answer === 'no connection' ? route.abort('connectionfailed') : route.fulfill(answer)));
}

/** Opens the page with the button of this action, filled in as far as it needs. */
async function open(page: Page, action: Action, text: 100 | 200): Promise<void> {
  if (text === 200) {
    await doubleText(page);
  }
  await page.route('**/api/v1/reference-data', (route) => route.fulfill(json(REFERENCE_DATA)));
  if (action === 'Create quote') {
    const form = new QuoteForm(page);
    await form.open();
    await form.fill('Corner Shop', 'Retail shop', '500000.00', '2027-01-05');
  } else {
    await page.route(QUOTE_API, (route) => route.fulfill(json(action === 'Issue policy' ? QUOTE : PENDING)));
    await page.goto(`/quotes/${QUOTE_ID}`);
    if (action !== 'Issue policy') {
      await new ReviewForm(page).comment.fill('Seen on site');
    }
  }
  await expect(buttonOf(page, action)).toBeEnabled();
}

/** The error is on the page, once and without the focus, and the page is still. Then the alert is whole in the window. */
async function expectAlertInSight(page: Page, message: string): Promise<void> {
  const alert = page.getByRole('alert');
  await expect(alert).toHaveCount(1);
  await expect(alert).toContainText(message);
  await settled(page);
  expect(await alert.evaluate(outside), 'px of the alert outside the window').toEqual(WHOLE);
  expect(await alert.evaluate(hasFocus), 'the alert has the focus').toBe(false);
}

const timesTold = async (announced: () => Promise<string[]>, message: string): Promise<number> =>
  (await announced()).filter((text) => text.includes(message)).length;

type Start = {action: Action; text: 100 | 200; place: string; topIn: TopIn};
const middle = (action: Action, text: 100 | 200): Start => ({action, text, place: 'in the middle', topIn: IN_THE_MIDDLE});
const lower = (action: Action, text: 100 | 200): Start => ({action, text, place: 'near the lower edge', topIn: NEAR_THE_LOWER_EDGE});
/** The highest place of the button, for a page that is too short to bring it to the middle. */
const end = (action: Action, text: 100 | 200): Start => ({action, text, place: 'at the end of the page', topIn: AT_THE_END});
const nameOf = ({action, text, place}: Start) => `${action} ${place} at ${text}%`;

test.use({viewport: PHONE});

for (const {start, failure, size = PHONE} of [
  {start: end('Create quote', 100), failure: UNAVAILABLE},
  {start: end('Create quote', 200), failure: NO_CONNECTION},
  {start: lower('Create quote', 100), failure: OTHER_FIELD},
  {start: end('Create quote', 100), failure: SESSION_ENDED},
  {start: end('Issue policy', 100), failure: UNAVAILABLE},
  {start: lower('Issue policy', 200), failure: FORBIDDEN},
  {start: end('Approve', 100), failure: IS_CREATOR},
  {start: middle('Approve', 200), failure: IS_CREATOR},
  {start: end('Approve', 200), failure: UNAVAILABLE, size: COMPUTER},
  {start: end('Approve', 100), failure: SESSION_ENDED},
  {start: end('Reject', 100), failure: SESSION_ENDED},
  {start: lower('Reject', 100), failure: OTHER_FIELD},
]) {
  test(`S29_AC1 the alert is whole in the window after ${nameOf(start)} gets ${failure.name}, ${size.width} px`, async ({page}) => {
    await page.setViewportSize(size);
    await open(page, start.action, start.text);
    await fail(page, start.action, failure);
    const announced = await countAnnounced(page);

    await pressEnterAt(buttonOf(page, start.action), start.topIn);

    await expectAlertInSight(page, failure.message);
    expect(await timesTold(announced, failure.message), 'times that the error is announced').toBe(1);
    if (failure === SESSION_ENDED) {
      expect(await buttonOf(page, 'Log in again').evaluate(outside), 'px of Log in again outside the window').toEqual(WHOLE);
    }
  });
}

test('S29_AC1 the alert is whole in the window after the second same error in a row', async ({page}) => {
  await open(page, 'Issue policy', 100);
  await fail(page, 'Issue policy', UNAVAILABLE);
  const issue = buttonOf(page, 'Issue policy');
  await pressEnterAt(issue, AT_THE_END);
  await expect(page.getByRole('alert')).toHaveText(UNAVAILABLE.message);
  await expect(issue).toBeEnabled();
  await settled(page);

  const again = page.waitForResponse(ACTION_APIS['Issue policy']);
  await pressEnterAt(issue, AT_THE_END);
  await again;

  await expect(issue).toBeEnabled();
  await expectAlertInSight(page, UNAVAILABLE.message);
});

test('S29_AC1 the alert is whole in the window when the comment was wrong in the answer before', async ({page}) => {
  await open(page, 'Approve', 100);
  const {comment, approve} = new ReviewForm(page);
  await fail(page, 'Approve', {answer: problem(400, 'VALIDATION_FAILED', {}, {comment: 'REQUIRED'})});
  await approve.click();
  await expect(comment).toHaveAttribute('aria-invalid', 'true');
  await expect(comment).toBeFocused();
  await settled(page);
  await fail(page, 'Approve', IS_CREATOR);

  await pressEnterAt(approve, AT_THE_END);

  await expectAlertInSight(page, IS_CREATOR.message);
});

/** The page loads the quote again after these errors: it gets short, and then as tall as the new state of the quote. */
for (const {start, code, status, message, quote, shown} of [
  {start: end('Issue policy', 200), code: 'QUOTE_ALREADY_ISSUED', status: 409, message: 'This quote already has a policy.',
    quote: ISSUED_QUOTE, shown: 'Issued'},
  {start: end('Issue policy', 200), code: 'QUOTE_EXPIRED', status: 422,
    message: 'The last valid day of this quote was 22 Jan 2027. Create a new quote.', quote: withStatus(QUOTE, 'EXPIRED'), shown: 'Expired'},
  {start: end('Issue policy', 200), code: 'QUOTE_START_DATE_PASSED', status: 422,
    message: 'The start date 5 Jan 2027 has passed. Create a new quote.', quote: withStatus(QUOTE, 'START_DATE_PASSED'), shown: 'Start date passed'},
  {start: middle('Approve', 200), code: 'QUOTE_ALREADY_REVIEWED', status: 409, message: 'This quote has already been reviewed.',
    quote: APPROVED, shown: 'Ready'},
]) {
  // At once for one of them: what the page does then does not depend on the code.
  for (const late of code === 'QUOTE_ALREADY_ISSUED' ? [false, true] : [true]) {
    test(`S29_AC1 the alert is whole in the window after ${nameOf(start)} gets ${code} and the quote is loaded again ${late ? 'late' : 'at once'}`, async ({page}) => {
      await open(page, start.action, start.text);
      await fail(page, start.action, {answer: problem(status, code, {validUntil: '2027-01-22', startDate: '2027-01-05'})});
      let release = () => {};
      const held = late ? new Promise<void>((resolve) => { release = resolve; }) : Promise.resolve();
      await page.route(QUOTE_API, async (route) => {
        await held;
        await route.fulfill(json(quote));
      });
      const announced = await countAnnounced(page);

      await pressEnterAt(buttonOf(page, start.action), start.topIn);
      if (late) {
        await expect(page.getByRole('alert')).toHaveText(message);
        await expect(loading(page)).toBeVisible();
        await settled(page);
        release();
      }

      await expect(titleStatus(page)).toHaveText(shown);
      await expectAlertInSight(page, message);
      expect(await timesTold(announced, message), 'times that the error is announced').toBe(1);
    });
  }
}

const FOUR_WRONG = {businessName: 'REQUIRED', businessType: 'REQUIRED', insuredValue: 'REQUIRED', startDate: 'REQUIRED'};
for (const {start, wrong, text} of [
  {start: middle('Create quote', 200), wrong: FOUR_WRONG, text: 'Correct 4 fields to create the quote.'},
  {start: lower('Create quote', 100), wrong: {startDate: 'REQUIRED'}, text: 'Correct 1 field to create the quote.'},
]) {
  test(`S29_AC2 the box has the focus and is whole in the window after ${nameOf(start)}: ${text}`, async ({page}) => {
    await loseTheScrollOfFocus(page);
    await open(page, start.action, start.text);
    await fail(page, start.action, {answer: problem(400, 'VALIDATION_FAILED', {}, wrong)});

    await pressEnterAt(buttonOf(page, start.action), start.topIn);

    const box = page.getByRole('alert');
    await expect(box).toHaveCount(1);
    await expect(box).toContainText(text);
    await expect(box).toBeFocused();
    await settled(page);
    expect(await box.evaluate(outside), 'px of the box outside the window').toEqual(WHOLE);
  });
}

/** The comment is whole in the window, but its label is not. */
const labelAbove: Start = {action: 'Approve', text: 200, place: 'with the comment near the upper edge', topIn: NEAR_THE_UPPER_EDGE};
for (const {start, lost} of [
  {start: middle('Approve', 200), lost: false},
  {start: lower('Reject', 200), lost: false},
  {start: end('Reject', 200), lost: false},
  {start: end('Approve', 200), lost: true},
  {start: labelAbove, lost: false},
]) {
  test(`S29_AC3 a rejected comment has the focus and is whole in the window with its texts after ${nameOf(start)}${lost ? ', without the scroll of the focus' : ''}`, async ({page}) => {
    if (lost) {
      await loseTheScrollOfFocus(page);
    }
    await open(page, start.action, start.text);
    const {comment} = new ReviewForm(page);
    await comment.fill('');
    await fail(page, start.action, {answer: problem(400, 'VALIDATION_FAILED', {}, {comment: 'REQUIRED'})});

    await pressEnterAt(buttonOf(page, start.action), start.topIn, start === labelAbove ? comment : undefined);

    await expect(comment).toHaveAttribute('aria-invalid', 'true');
    await expect(comment).toBeFocused();
    await settled(page);
    const [label, hint, error] = [
      page.locator('label').filter({hasText: /^\s*Comment\s*$/}), page.getByText('Do not write personal or health data.', {exact: true}),
      page.getByText('This field is required.', {exact: true}),
    ];
    const places = {
      label: await label.evaluate(outside), field: await comment.evaluate(outside), hint: await hint.evaluate(outside),
      error: await error.evaluate(outside),
    };
    expect(places).toEqual({label: WHOLE, field: WHOLE, hint: WHOLE, error: WHOLE});
  });
}
