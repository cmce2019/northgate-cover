import {expect, type Locator, type Page} from '@playwright/test';
import {test} from './login/login';
import {CancelForm} from './policies/cancellations';
import {description, EndorseForm} from './policies/endorsements';
import {json, problem, QUOTE_ID, QuoteForm} from './quotes/quotes';
import {PENDING, REVIEW_API, ReviewForm} from './quotes/review';

// The policies and quotes are answered in the browser, so that each field gets an error of its own.

const HINT = 'Do not write personal or health data.';
const wrong = (field: string) => () => problem(400, 'VALIDATION_FAILED', {}, {[field]: 'REQUIRED'});

/** The hint is visible next to the field. The accessible description is the hint, then the error if there is one. */
async function expectHint(page: Page, field: Locator, hasError: boolean): Promise<void> {
  if (hasError) {
    await expect(field).toHaveAttribute('aria-invalid', 'true');
    // What the page shows and what a screen reader says: the hint first, then a sentence about the error.
    expect(await description(field)).toMatch(/^Do not write personal or health data\. \w+ \w+/);
    await expect(field).toHaveAccessibleDescription(/^Do not write personal or health data\. \w+ \w+/);
  } else {
    await expect(field).not.toHaveAttribute('aria-invalid', 'true');
    expect(await description(field)).toBe(HINT);
    await expect(field).toHaveAccessibleDescription(HINT);
  }

  const ids = ((await field.getAttribute('aria-describedby')) ?? '').split(/\s+/).filter(Boolean);
  expect(ids).toHaveLength(hasError ? 2 : 1);
  const hint = page.locator(`[id="${ids[0]}"]`);
  await expect(hint).toHaveText(HINT);
  await expect(hint).toBeVisible();
  const [box, around] = [await hint.boundingBox(), await field.boundingBox()];
  const distance = Math.max(box!.y - (around!.y + around!.height), around!.y - (box!.y + box!.height));
  expect(distance, 'pixels between the field and its hint').toBeLessThan(40);
}

test('S16_AC6 the reason of an endorsement always has the hint', async ({page}) => {
  const form = new EndorseForm(page);
  await form.answerPreview(wrong('reason'));
  await form.openMocked();
  await expectHint(page, form.reason, false);

  await form.endorse.click();
  await expect(form.alert).toBeVisible();
  await expectHint(page, form.reason, true);
});

test('S16_AC6 the reason of a cancellation always has the hint', async ({page}) => {
  const form = new CancelForm(page);
  await form.answerPreview(wrong('reason'));
  await form.openMocked();
  await expectHint(page, form.reason, false);
  // Both forms are on the page, each with its own hint.
  await expectHint(page, form.endorsement.reason, false);

  await form.cancel.click();
  await expect(form.alert).toBeVisible();
  await expectHint(page, form.reason, true);
  await expectHint(page, form.endorsement.reason, false);
});

test('S16_AC6 the comment of a review always has the hint, and no longer the shorter one', async ({page}) => {
  await page.route(`**/api/v1/quotes/${QUOTE_ID}`, (route) => route.fulfill(json(PENDING)));
  await page.route(REVIEW_API, (route) => route.fulfill(wrong('comment')()));
  await page.goto(`/quotes/${QUOTE_ID}`);
  const {comment, reject} = new ReviewForm(page);
  await expectHint(page, comment, false);
  await expect(page.getByText(/Do not write/)).toHaveCount(1);

  await reject.click();
  await expect(page.getByRole('alert')).toBeVisible();
  await expectHint(page, comment, true);
  await expect(page.getByText(/Do not write/)).toHaveCount(1);
});

test('S16_AC6 the business name does not have the hint', async ({page}) => {
  const form = new QuoteForm(page);
  await form.open();
  await expect(form.name).toBeVisible();
  expect(await description(form.name)).not.toContain('personal');
  await expect(page.getByText(/Do not write/)).toHaveCount(0);
});
