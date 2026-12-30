import {expect} from '@playwright/test';
import {test} from '../login/login';
import {day, detail, shown} from '../quotes/quotes';
import {expectPolicy, termEnd, UUID} from './policies';
import {issuePolicy} from './endorsements';
import {CancelForm, isCancel, lastDayRefund} from './cancellations';
import {expectFigure, expectLatestMovement, IN_FORCE} from './summary';

// With the real API behind Nginx. The dates are the first and the last day of the term, whatever today is.

test('R04_AC1 R04_AC4 R04_AC5 an agent cancels a policy from a future day', async ({page, request}) => {
  const id = await issuePolicy(request, 'Browser Cancel Shop');
  const form = new CancelForm(page);
  await form.open(id);
  await expect(detail(page, 'Cancelled from')).toHaveCount(0);
  await form.expectValues('', '');
  await form.fill(termEnd(), 'Shop closed');
  const answer = page.waitForResponse((response) => isCancel(response.request()));
  await form.send();

  const response = await answer;
  expect(response.status()).toBe(200);
  expect(response.headers()['etag']).toBe('"1"');
  const sent = response.request();
  expect(sent.headers()['if-match']).toBe('"0"');
  expect(sent.headers()['idempotency-key']).toMatch(UUID);
  expect(sent.postDataJSON()).toEqual({effectiveDate: termEnd(), reason: 'Shop closed'});

  await expect(form.saved).toBeVisible();
  await expect(form.saved).toBeFocused();
  await form.expectNoForms();
  const {number} = await response.json();
  const expectCancelled = async () => {
    await expectPolicy(page, number, {Status: 'Cancelled', 'Cancelled from': shown(termEnd())});
    await expectFigure(page, IN_FORCE, '€630.00', '€300,000.00');
    await expectLatestMovement(page, `Cancellation, ${shown(termEnd())}, ${lastDayRefund(day(0))}`);
  };
  await expectCancelled();

  await page.reload();
  await expectCancelled();
  await form.expectNoForms();
  await expect(form.saved).toHaveCount(0);
});

