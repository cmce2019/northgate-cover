import {expect} from '@playwright/test';
import {test} from '../login/login';
import {day, shown} from '../quotes/quotes';
import {expectPolicy, termEnd, UUID} from './policies';
import {EndorseForm, isEndorse, issuePolicy} from './endorsements';
import {expectFigure, expectLatestMovement, IN_FORCE, scheduledFrom} from './summary';

// With the real API behind Nginx. A change from today is of the whole term, so its amount does not depend on the date.

test('R03_AC1 R03_AC5 an agent endorses a policy, then again, and takes the scheduled change back', async ({page, request}) => {
  const id = await issuePolicy(request, 'Browser Endorse Shop');
  const form = new EndorseForm(page);
  await form.open(id);
  await expectLatestMovement(page, `Issue, ${shown(day(0))}, €630.00`);
  await form.expectValues('', '', '');

  await form.fill('600000.00', day(0), 'New stock');
  const answer = page.waitForResponse((response) => isEndorse(response.request()));
  await form.send();

  const response = await answer;
  expect(response.status()).toBe(200);
  // Through Nginx too, the revision does not change on its way to the page and back.
  expect(response.headers()['etag']).toBe('"1"');
  const sent = response.request();
  expect(sent.headers()['if-match']).toBe('"0"');
  expect(sent.headers()['idempotency-key']).toMatch(UUID);
  expect(sent.postDataJSON()).toEqual({insuredValue: '600000.00', effectiveDate: day(0), reason: 'New stock'});

  await expect(form.saved).toBeVisible();
  await expect(form.saved).toBeFocused();
  await form.expectValues('', '', '');
  const {number} = await response.json();
  await expectPolicy(page, number, {});
  await expectFigure(page, IN_FORCE, '€1,386.00', '€600,000.00');
  await expectLatestMovement(page, `Endorsement, ${shown(day(0))}, €756.00`);

  // The page has the new revision without loading the policy again.
  await form.fill('300000', termEnd(), 'Less stock');
  const second = page.waitForResponse((other) => isEndorse(other.request()));
  await form.send();
  const repeated = await second;
  expect(repeated.status()).toBe(200);
  expect(repeated.request().headers()['if-match']).toBe('"1"');
  expect(repeated.request().headers()['idempotency-key']).toMatch(UUID);
  expect(repeated.request().headers()['idempotency-key']).not.toBe(sent.headers()['idempotency-key']);
  const expectLast = async () => {
    await expectPolicy(page, number, {});
    await expectFigure(page, scheduledFrom(termEnd()), '€630.00', '€300,000.00');
    await expectLatestMovement(page, `Endorsement, ${shown(termEnd())}, -€2.07`);
  };
  await expectLast();
  await page.reload();
  await expectLast();
  await expect(form.saved).toHaveCount(0);

  // The value of today again: the scheduled change is taken back.
  await form.fill('600000', day(0), 'No longer needed');
  await form.send();
  await expect(form.saved).toBeVisible();
  await expect(page.getByText(scheduledFrom(termEnd()))).toHaveCount(0);
  await expectFigure(page, IN_FORCE, '€1,386.00', '€600,000.00');
  await expectLatestMovement(page, `Endorsement, ${shown(termEnd())}, €2.07`);
});

// With answers that the running API cannot give today.

