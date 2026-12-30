import {expect} from '@playwright/test';
import {test} from '../login/login';
import {day, shown} from '../quotes/quotes';
import {EndorseForm, isEndorse, isEndorsePreview, issuePolicy} from './endorsements';
import {termEnd} from './policies';
import {expectFigure, scheduledFrom} from './summary';
import {changeAsColleague, CHANGED, currentValue, formOf} from './updates';

// With the real API behind Nginx.

test('S11_AC3 S11_AC4 two agents: the page shows the value of the colleague, and the API checks the change again', async ({page, request}) => {
  const id = await issuePolicy(request, 'Browser Current Value Shop');
  const form = new EndorseForm(page);
  await form.open(id);
  await form.fill('400000', day(0), 'Less stock');
  await form.endorse.click();
  await expect(form.question).toBeVisible();
  await changeAsColleague(request, id, 'endorsements', '"0"', {insuredValue: '600000.00', effectiveDate: termEnd(), reason: 'New stock'});
  await form.confirm.click();

  await expect(form.alert).toHaveText(CHANGED);
  await expect(currentValue(formOf(form.endorse))).toHaveText('Current value: 600,000.00');
  await form.expectValues('400000', day(0), 'Less stock');
  await form.reload.click();
  await expectFigure(page, scheduledFrom(termEnd()), '€1,386.00', '€600,000.00');
  await form.expectValues('400000', day(0), 'Less stock');

  // The change of the colleague takes effect later than this one, which is a rule of the API (R03_AC5).
  const asked = page.waitForRequest(isEndorsePreview);
  await form.endorse.click();
  expect((await asked).headers()['if-match']).toBe('"1"');
  await expect(form.alert).toHaveText(`The latest change takes effect on ${shown(termEnd())}. The new one cannot be earlier.`);
  await form.date.fill(termEnd());
  await form.endorse.click();
  await expect(form.question).toBeVisible();
  const {movements} = await (await request.get(`/api/v1/policies/${id}`)).json();
  expect(movements, 'nothing is saved before the new confirmation').toHaveLength(2);
  const sent = page.waitForRequest(isEndorse);
  await form.confirm.click();
  expect((await sent).headers()['if-match']).toBe('"1"');
  await expect(form.saved).toBeVisible();
  await expectFigure(page, scheduledFrom(termEnd()), '€840.00', '€400,000.00');
  await expect(currentValue(formOf(form.endorse))).toHaveCount(0);
});

