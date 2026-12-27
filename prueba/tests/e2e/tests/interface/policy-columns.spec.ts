import {expect, type Page} from '@playwright/test';
import {test} from '../login/login';
import {CANCELLED, CancelForm, openPage} from '../policies/cancellations';
import {ENDORSED, ENDORSED_AGAIN, EndorseForm, withETag} from '../policies/endorsements';
import {movementsTable, versionsTable} from '../policies/history';
import {POLICY} from '../policies/policies';
import {problem} from '../quotes/quotes';
import {COMPUTER, settled} from './pages';

/** From where to where the summary and the card of each table go, in whole pixels. */
async function places(page: Page) {
  await settled(page);
  const cards = [page.getByRole('term').first(), versionsTable(page), movementsTable(page)]
    .map((part) => part.locator('xpath=ancestor::*[contains(concat(" ", normalize-space(@class), " "), " card ")][1]'));
  const [summary, ...tables] = await Promise.all(cards.map((card) => card.evaluate((element) => {
    const {left, right} = element.getBoundingClientRect();
    return {left: Math.round(left), right: Math.round(right)};
  })));
  return {summary, tables};
}

/** The tables end where the summary ends, or leave the room of the forms: 300 px and the space of 20 px. */
async function expectTables(page: Page, width: 'whole' | 'beside the changes'): Promise<void> {
  const {summary, tables} = await places(page);
  expect(summary.right - summary.left, 'the summary').toBeGreaterThan(1000);
  const right = width === 'whole' ? summary.right : summary.right - 320;
  expect(tables, `the tables: ${width}`).toEqual([{left: summary.left, right}, {left: summary.left, right}]);
}

for (const [status, policy] of Object.entries({CANCELLED, EXPIRED: {...ENDORSED, status: 'EXPIRED', premiumInForce: null}})) {
  test(`S42_AC3 the tables of a policy have the whole width when it opens as ${status}, and leave room for the forms of an active one`, async ({page}) => {
    await page.setViewportSize(COMPUTER);
    const form = new CancelForm(page);
    await openPage(page, ENDORSED);
    await expect(form.heading).toBeVisible();
    await expectTables(page, 'beside the changes');

    await openPage(page, policy);
    await expect(movementsTable(page).locator('tbody tr')).toHaveCount(policy.movements.length);
    await form.expectNoForms();
    await expectTables(page, 'whole');
  });
}

test('S42_AC3 the message of a cancellation stays beside the tables, and they get the whole width when the policy is opened again', async ({page}) => {
  await page.setViewportSize(COMPUTER);
  const form = new CancelForm(page);
  let current = withETag(ENDORSED, '"1"');
  await form.answer(() => (current = withETag(CANCELLED, '"2"')));
  await form.openMocked(() => current);
  await form.fill('2027-09-14', 'Shop closed');
  await form.send();

  await expect(form.saved).toBeFocused();
  await form.expectNoForms();
  await expectTables(page, 'beside the changes');
  const {tables: [versions]} = await places(page);
  expect(Math.round((await form.saved.boundingBox())!.x), 'the message starts after the tables').toBe(versions.right + 20);

  await page.reload();
  await expect(movementsTable(page).locator('tbody tr')).toHaveCount(3);
  await expect(form.saved).toHaveCount(0);
  await expectTables(page, 'whole');
});

test('S42_AC4 every field of the form is empty after each saved endorsement, and only then', async ({page}) => {
  const form = new EndorseForm(page);
  const cancellation = new CancelForm(page);
  const answers = [
    problem(422, 'INSURED_VALUE_UNCHANGED', {}, {insuredValue: 'INVALID_VALUE'}), withETag(ENDORSED, '"1"'), withETag(ENDORSED_AGAIN, '"2"'),
  ];
  const sent = await form.answer((press) => answers[press - 1]);
  await form.openMocked(() => withETag(POLICY, '"0"'));
  const fields = page.locator('form').filter({has: form.endorse}).locator('input, select, textarea');
  await expect(fields).toHaveCount(3);
  await cancellation.fill('2027-09-14', 'Shop closed');

  await form.fill('600000.00', '2027-06-24', 'New stock');
  await form.send();
  await expect(form.value).toHaveAttribute('aria-invalid', 'true');
  await form.expectValues('600000.00', '2027-06-24', 'New stock');

  for (const [message, value, reason] of [
    ['Endorsement saved. Additional premium: €376.96.', '600000.00', 'New stock'],
    ['Endorsement saved. Additional premium: €115.18.', '700000.00', 'More stock'],
  ]) {
    await form.fill(value, '2027-06-24', reason);
    await form.endorse.click();
    await expect(form.confirm).toBeVisible();
    // The question covers the form, which still has what was typed.
    expect(await fields.evaluateAll((all) => all.map((field) => (field as HTMLInputElement).value.replaceAll(',', '')))).toEqual([value, '2027-06-24', reason]);
    await form.confirm.click();

    await expect(form.saved).toHaveText(message);
    await expect.poll(() => fields.evaluateAll((all) => all.map((field) => (field as HTMLInputElement).value))).toEqual(['', '', '']);
    await expect(page.locator('[aria-invalid="true"]')).toHaveCount(0);
    // What was typed in the other form is of no saved change.
    await cancellation.expectValues('2027-09-14', 'Shop closed');
  }
  expect(sent.map(({body}) => (body as {reason: string}).reason)).toEqual(['New stock', 'New stock', 'More stock']);
});
