import {expect} from '@playwright/test';
import {randomUUID} from 'node:crypto';
import {test} from '../login/login';
import {day} from '../quotes/quotes';
import {EndorseForm, isEndorsePreview, issuePolicy} from './endorsements';
import {expectFigure, IN_FORCE} from './summary';
const CHANGED = 'The policy has changed since you opened it. Reload it and try again.';
const UNSURE = 'The change may already be saved. Trying again never saves it twice.';

const change = (request: import('@playwright/test').APIRequestContext, id: string, etag: string, value: string) =>
  request.post(`/api/v1/policies/${id}/endorsements`, {
    headers: {'Idempotency-Key': randomUUID(), 'If-Match': etag},
    data: {insuredValue: value, effectiveDate: day(0), reason: 'The change of another agent'},
  });

// With the real API behind Nginx.

test('S23_AC7 if the policy changes while the question is open, nothing is saved and the next review asks again', async ({page, request}) => {
  const id = await issuePolicy(request, 'Browser Overtaken Shop');
  const form = new EndorseForm(page);
  await form.open(id);
  await form.fill('700000.00', day(0), 'More stock');
  await form.endorse.click();
  // 1,617.00 - 630.00.
  await expect(form.question).toContainText('€987.00');
  expect((await change(request, id, '"0"', '600000.00')).status()).toBe(200);
  await form.confirm.click();

  await expect(form.alert).toHaveText(CHANGED);
  await expect(form.question).toHaveCount(0);
  await expect(page.getByText(UNSURE)).toHaveCount(0);
  await form.expectValues('700000.00', day(0), 'More stock');
  expect((await (await request.get(`/api/v1/policies/${id}`)).json()).movements).toHaveLength(2);
  await form.reload.click();
  await expectFigure(page, IN_FORCE, '€1,386.00', '€600,000.00');

  const asked = page.waitForRequest(isEndorsePreview);
  await form.endorse.click();
  expect((await asked).headers()['if-match']).toBe('"1"');
  // 1,617.00 - 1,386.00.
  await expect(form.question).toContainText('€231.00');
  await form.confirm.click();
  await expect(form.saved).toHaveText('Endorsement saved. Additional premium: €231.00.');
});
