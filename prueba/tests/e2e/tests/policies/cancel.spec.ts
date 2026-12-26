import {expect} from '@playwright/test';
import {randomUUID} from 'node:crypto';
import {test} from '../login/login';
import {day, detail, problem, shown, titleStatus} from '../quotes/quotes';
import {expectPolicy, POLICY, termEnd, UUID} from './policies';
import {description, ENDORSE_API, ENDORSED, expectWrong, issuePolicy, withETag} from './endorsements';
import {CANCEL_API, CANCELLED, CancelForm, isCancel, isCancelPreview, lastDayRefund, openPage, REVERSED} from './cancellations';
import {expectFigure, expectLatestMovement, expectNewestVersion, IN_FORCE, scheduledFrom, summary} from './summary';

const UNAVAILABLE = 'The service is not available. Try again in a moment.';
const CHANGED = 'The policy has changed since you opened it. Reload it and try again.';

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

test('R04_AC7 a cancellation reverses the endorsement that takes effect later', async ({page, request}) => {
  const id = await issuePolicy(request, 'Browser Reversal Shop');
  const form = new CancelForm(page);
  await form.open(id);
  await form.endorsement.fill('600000.00', termEnd(), 'New stock');
  await form.endorsement.send();
  await expect(form.endorsement.saved).toBeVisible();
  await expectFigure(page, scheduledFrom(termEnd()), '€1,386.00', '€600,000.00');

  await form.fill(day(0), 'Shop closed');
  const answer = page.waitForResponse((response) => isCancel(response.request()));
  await form.send();

  // The revision of the endorsement that this page has just saved.
  expect((await answer).request().headers()['if-match']).toBe('"1"');
  expect((await answer).status()).toBe(200);
  await expect(form.saved).toBeVisible();
  await expectPolicy(page, (await (await answer).json()).number, {
    Status: 'Cancelled', 'Cancelled from': shown(day(0)),
  });
  await expectNewestVersion(page, '€300,000.00', '€630.00');
  await expectLatestMovement(page, `Cancellation, ${shown(day(0))}, -€630.00`);
  const policy = await (await request.get(`/api/v1/policies/${id}`)).json();
  expect(policy.movements.map(({amount}: {amount: string}) => amount)).toEqual(['630.00', '2.07', '-2.07', '-630.00']);
  expect(policy.versions.map(({state}: {state: string}) => state)).toEqual(['NOT_IN_FORCE', 'REVERSED']);
});

test('R04_AC3 a date outside the limits shows both of them and keeps the form', async ({page, request}) => {
  const form = new CancelForm(page);
  await form.open(await issuePolicy(request, 'Browser Cancel Date Shop'));
  const before = await description(form.date);
  await form.fill(day(-1), 'Too early');
  await form.cancel.click();

  await expect(form.alert).toHaveText(`The effective date must be from ${shown(day(0))} to ${shown(termEnd())}.`);
  await expectWrong(form.date, before);
  await expect(form.date).toBeFocused();
  await expect(form.reason).not.toHaveAttribute('aria-invalid', 'true');
  await expect(form.endorsement.date).not.toHaveAttribute('aria-invalid', 'true');
  await form.expectValues(day(-1), 'Too early');
  await expect(form.reload).toHaveCount(0);

  await form.date.fill(day(0));
  await form.send();
  await expect(form.saved).toBeVisible();
  await expect(form.alert).toHaveCount(0);
});

test('R04_AC6 after a change by another agent, Reload policy keeps the typed values and the next try works', async ({page, request}) => {
  const id = await issuePolicy(request, 'Browser Cancel Reload Shop');
  const form = new CancelForm(page);
  await form.open(id);
  const other = await request.post(`/api/v1/policies/${id}/endorsements`, {
    headers: {'Idempotency-Key': randomUUID(), 'If-Match': '"0"'},
    data: {insuredValue: '600000.00', effectiveDate: day(0), reason: 'The change of another agent'},
  });
  expect(other.status(), await other.text()).toBe(200);
  await form.fill(day(0), 'Shop closed');
  await form.cancel.click();

  await expect(form.alert).toHaveText(CHANGED);
  await form.reload.click();
  await expectFigure(page, IN_FORCE, '€1,386.00', '€600,000.00');
  await expect(form.alert).toHaveCount(0);
  await expect(form.reload).toHaveCount(0);
  await form.expectValues(day(0), 'Shop closed');

  await form.send();
  await expect(form.saved).toBeVisible();
  await expectPolicy(page, (await other.json()).number, {Status: 'Cancelled'});
  await expectNewestVersion(page, '€600,000.00', '€1,386.00');
  await expectLatestMovement(page, `Cancellation, ${shown(day(0))}, -€1,386.00`);
});

test('R04_AC4 a policy that another agent has cancelled loses both forms when it is loaded again', async ({page, request}) => {
  const id = await issuePolicy(request, 'Browser Two Agents Shop');
  const form = new CancelForm(page);
  await form.open(id);
  const other = await request.post(`/api/v1/policies/${id}/cancellation`, {
    headers: {'Idempotency-Key': randomUUID(), 'If-Match': '"0"'},
    data: {effectiveDate: termEnd(), reason: 'The change of another agent'},
  });
  expect(other.status(), await other.text()).toBe(200);
  await form.fill(day(0), 'Shop closed');
  await form.cancel.click();
  await expect(form.alert).toHaveText(CHANGED);
  await form.reload.click();

  await expect(titleStatus(page)).toHaveText('Cancelled');
  await expect(detail(page, 'Cancelled from')).toHaveText(shown(termEnd()));
  await form.expectNoForms();
  await expect(form.alert).toHaveCount(0);
});

test('R04_AC6 the page sends what the agent typed, and every wrong field shows its error', async ({page, request}) => {
  const form = new CancelForm(page);
  await form.open(await issuePolicy(request, 'Browser Cancel Fields Shop'));
  const before = {date: await description(form.date), reason: await description(form.reason)};
  const empty = page.waitForResponse((response) => isCancelPreview(response.request()));
  await form.cancel.click();

  expect((await empty).status()).toBe(400);
  await expectWrong(form.date, before.date);
  await expectWrong(form.reason, before.reason);
  await expect(form.date).toBeFocused();
  for (const field of [form.endorsement.value, form.endorsement.date, form.endorsement.reason]) {
    await expect(field).not.toHaveAttribute('aria-invalid', 'true');
  }

  const reason = 'r'.repeat(501);
  await form.fill(day(0), reason);
  const long = page.waitForResponse((response) => isCancelPreview(response.request()));
  await form.cancel.click();
  expect((await long).status()).toBe(400);
  expect((await long).request().postDataJSON()).toEqual({effectiveDate: day(0), reason});
  await expectWrong(form.reason, before.reason);
  await expect(form.date).not.toHaveAttribute('aria-invalid', 'true');
  await form.expectValues(day(0), reason);
});

test('R04_AC6 after a lost answer, the same key gives the cancellation that was saved', async ({page, request}) => {
  const id = await issuePolicy(request, 'Browser Lost Cancel Shop');
  const form = new CancelForm(page);
  const keys: string[] = [];
  await page.route(CANCEL_API, async (route) => {
    keys.push(route.request().headers()['idempotency-key']);
    if (keys.length > 1) {
      return route.continue();
    }
    // The API saves the cancellation, but the browser never knows.
    expect((await route.fetch()).status()).toBe(200);
    return route.abort();
  });
  await form.open(id);
  await form.fill(day(0), 'Shop closed');
  await form.cancel.click();
  await form.confirm.click();
  await expect(form.alert).toHaveText(UNAVAILABLE);
  // The question is open again, and its button sends the same request (S23_AC8).
  await expect(form.confirm).toBeEnabled();
  await form.expectValues(day(0), 'Shop closed');

  const repeated = page.waitForResponse((response) => isCancel(response.request()));
  await form.confirm.click();
  expect((await repeated).headers()['idempotency-replayed']).toBe('true');
  await expect(form.saved).toBeVisible();
  await expect(titleStatus(page)).toHaveText('Cancelled');
  expect(keys).toHaveLength(2);
  expect(keys[0]).toMatch(UUID);
  expect(keys[1]).toBe(keys[0]);
  const policy = await (await request.get(`/api/v1/policies/${id}`)).json();
  expect(policy.movements).toHaveLength(2);
});

// With answers that the running API cannot give today.

test('R04_AC1 the answer replaces the policy on the page', async ({page}) => {
  const form = new CancelForm(page);
  const sent = await form.answer(() => withETag(CANCELLED, '"2"'));
  await form.openMocked(() => withETag(ENDORSED, '"1"'));
  await form.fill('2027-09-14', 'Shop closed');
  await form.send();

  await expect(form.saved).toBeFocused();
  await expectPolicy(page, 'NC-000123', {Status: 'Cancelled', 'Cancelled from': '14 Sep 2027'});
  await expectFigure(page, scheduledFrom('2027-06-24'), '€1,386.00', '€600,000.00');
  await expectLatestMovement(page, 'Cancellation, 14 Sep 2027, -€379.73');
  const terms = (await summary(page)).map(({label}) => label);
  expect(terms[terms.indexOf('Quote') + 1]).toBe('Cancelled from');
  await form.expectNoForms();
  expect(sent).toEqual([{
    key: expect.stringMatching(UUID), ifMatch: '"1"', body: {effectiveDate: '2027-09-14', reason: 'Shop closed'},
  }]);
});

test('R04_AC3 the form starts empty and shows the limits next to the date', async ({page}) => {
  const form = new CancelForm(page);
  await form.openMocked();

  await form.expectValues('', '');
  for (const field of [form.date, form.reason]) {
    for (const attribute of ['maxlength', 'min', 'max']) {
      expect(await field.getAttribute(attribute), attribute).toBeNull();
    }
  }
  await expect(form.date).toHaveAttribute('type', 'date');
  expect(await form.reason.evaluate((element) => element.tagName)).toBe('TEXTAREA');
  expect(await description(form.date))
    .toBe('First day without cover. From 23 Dec 2026 to 22 Dec 2027, today or later (Europe/Madrid)');
  const ids = await page.locator('[id]').evaluateAll((elements) => elements.map(({id}) => id));
  expect(ids.filter((id, index) => ids.indexOf(id) !== index)).toEqual([]);
});

test('R04_AC4 a cancelled policy has neither form, also after a reload', async ({page}) => {
  const form = new CancelForm(page);
  await openPage(page, CANCELLED);

  for (const again of [true, false]) {
    await expectPolicy(page, 'NC-000123', {Status: 'Cancelled', 'Cancelled from': '14 Sep 2027'});
    await form.expectNoForms();
    await expect(form.saved).toHaveCount(0);
    if (again) {
      await page.reload();
    }
  }
});

const [first, second] = REVERSED.versions;
const third = {...second, number: 3, insuredValue: '700000.00', annualPremium: '1617.00'};
for (const {criterion, name, versions, value, premium} of [
  {criterion: 'R04_AC7', name: 'one version', versions: [first, second], value: '€300,000.00', premium: '€630.00'},
  {
    criterion: 'R04_AC8', name: 'two versions', versions: [first, second, third],
    value: '€300,000.00', premium: '€630.00',
  },
  {
    criterion: 'R04_AC8', name: 'only the newest version',
    versions: [first, {...second, state: 'NOT_IN_FORCE'}, third],
    value: '€600,000.00', premium: '€1,386.00',
  },
]) {
  test(`${criterion} the page never shows the value of a reversed version: ${name}`, async ({page}) => {
    await openPage(page, {...REVERSED, versions});

    await expectPolicy(page, 'NC-000123', {Status: 'Cancelled', 'Cancelled from': '6 Jun 2027'});
    await expectNewestVersion(page, value, premium);
    await expectLatestMovement(page, 'Cancellation, 6 Jun 2027, -€345.21');
    // The summary says only what is true today, so it has no value of another version, reversed or not.
    await expectFigure(page, IN_FORCE, '€630.00', '€300,000.00');
    expect((await summary(page)).map(({label, text}) => `${label} ${text}`).join('\n')).not.toMatch(/600,000|700,000|1,386|1,617|Scheduled/);
  });
}

test('R04_AC9 the button only asks, and only Confirm cancellation sends', async ({page}) => {
  const form = new CancelForm(page);
  const sent = await form.answer(() => withETag(CANCELLED, '"2"'));
  await form.openMocked(() => withETag(ENDORSED, '"1"'));
  await expect(form.question).toHaveCount(0);
  await form.endorsement.fill('700000.00', '2027-10-01', 'More stock');
  await form.fill('2027-09-14', 'Shop closed');

  for (const close of [() => form.keep.click(), () => page.keyboard.press('Escape'), () => form.keep.press('Enter')]) {
    await form.cancel.click();
    await expect(form.question).toBeVisible();
    await expect(form.question).toHaveAccessibleName('Cancel policy NC-000123 from 14 Sep 2027?');
    await expect(form.question.getByRole('heading')).toHaveText('Cancel policy NC-000123 from 14 Sep 2027?');
    await expect(form.question).toContainText('This cannot be undone.');
    // No endorsement takes effect later, so the question names none (S23_AC6).
    await expect(form.question).not.toContainText(/reversed|endorsement/i);
    await expect(form.keep).toBeFocused();
    // Nothing behind the question can be used while it is open.
    expect(await form.question.evaluate((element) => element.matches(':modal'))).toBe(true);
    await close();
    await expect(form.question).toHaveCount(0);
    await form.expectValues('2027-09-14', 'Shop closed');
    await form.endorsement.expectValues('700000.00', '2027-10-01', 'More stock');
    await expect(titleStatus(page)).toHaveText('Active');
    await expect(form.cancel).toBeEnabled();
  }
  expect(sent).toEqual([]);

  await form.send();
  await expect(form.saved).toBeVisible();
  expect(sent).toHaveLength(1);
});

test('R04_AC9 S23_AC5 without a date no question opens, and with one it names the date and the endorsement', async ({page}) => {
  const form = new CancelForm(page);
  await form.openMocked(() => withETag(ENDORSED, '"1"'));
  await form.cancel.click();
  await expect(form.date).toBeFocused();
  await expect(form.question).toHaveCount(0);

  await form.fill('2027-06-06', 'Shop closed');
  await form.cancel.click();
  await expect(form.question).toHaveAccessibleName('Cancel policy NC-000123 from 6 Jun 2027?');
  await expect(form.question).toContainText('Change from 24 Jun 2027, reversed');
});

test('R04_AC9 while a change is saved, neither form can send another', async ({page}) => {
  const form = new CancelForm(page);
  let release = () => {};
  const held = () => new Promise<void>((done) => (release = done));
  let requests = 0;
  await page.route(ENDORSE_API, async (route) => {
    requests++;
    await held();
    await route.fulfill(withETag(ENDORSED, '"1"'));
  });
  await page.route(CANCEL_API, async (route) => {
    requests++;
    await held();
    await route.fulfill(withETag(CANCELLED, '"2"'));
  });
  await form.openMocked();

  await form.endorsement.fill('600000.00', '2027-06-24', 'New stock');
  await form.endorsement.send();
  await expect.poll(() => requests).toBe(1);
  await expect(form.endorsement.endorse).toBeDisabled();
  await expect(form.cancel).toBeDisabled();
  release();
  await expect(form.endorsement.saved).toBeVisible();
  await expect(form.cancel).toBeEnabled();

  await form.fill('2027-09-14', 'Shop closed');
  await form.send();
  await expect.poll(() => requests).toBe(2);
  await expect(form.cancel).toBeDisabled();
  await expect(form.endorsement.endorse).toBeDisabled();
  release();
  await expect(form.saved).toBeVisible();
  expect(requests).toBe(2);
});

for (const [status, code] of [[412, 'POLICY_CHANGED'], [409, 'CONCURRENT_CHANGE'], [422, 'IDEMPOTENCY_KEY_REUSED']] as const) {
  test(`R04_AC6 after ${code}, Reload policy keeps both forms and makes new keys`, async ({page}) => {
    const form = new CancelForm(page);
    let current = withETag(POLICY, '"0"');
    const endorsed = await form.endorsement.answer(() => problem(503, 'SERVICE_UNAVAILABLE'));
    const cancelled = await form.answer((request) => (request === 1 ? problem(status, code) : withETag(CANCELLED, '"8"')));
    await form.openMocked(() => current);
    await form.endorsement.fill('700000.00', '2027-10-01', 'More stock');
    await form.endorsement.endorse.click();
    await form.endorsement.confirm.click();
    await expect(form.alert).toHaveText(UNAVAILABLE);
    await form.endorsement.back.click();
    await form.fill('2027-09-14', 'Shop closed');
    await form.send();
    await expect(form.reload).toBeVisible();
    await expect(form.alert).toHaveCount(1);

    current = withETag(ENDORSED, '"7"');
    await form.reload.click();
    await expectFigure(page, scheduledFrom('2027-06-24'), '€1,386.00', '€600,000.00');
    await expect(form.alert).toHaveCount(0);
    await expect(form.reload).toHaveCount(0);
    await form.endorsement.expectValues('700000.00', '2027-10-01', 'More stock');
    await form.expectValues('2027-09-14', 'Shop closed');

    await form.endorsement.endorse.click();
    await form.endorsement.confirm.click();
    await expect(form.alert).toHaveText(UNAVAILABLE);
    await form.endorsement.back.click();
    await form.send();
    await expect(form.saved).toBeVisible();
    await expect(form.alert).toHaveCount(0);
    expect([...endorsed, ...cancelled].map(({ifMatch}) => ifMatch)).toEqual(['"0"', '"7"', '"0"', '"7"']);
    expect(cancelled[1].body).toEqual(cancelled[0].body);
    // Two forms before and after the reload: four keys.
    const keys = [...endorsed, ...cancelled].map(({key}) => key);
    expect(new Set(keys).size).toBe(4);
    for (const key of keys) {
      expect(key).toMatch(UUID);
    }
  });
}

test('R04_AC6 the key stays the same until a cancellation is saved', async ({page}) => {
  const form = new CancelForm(page);
  const params = {min: '2026-12-23', max: '2027-12-22'};
  const sent = await form.answer((request) => [
    problem(503, 'SERVICE_UNAVAILABLE'),
    problem(422, 'EFFECTIVE_DATE_OUT_OF_RANGE', params, {effectiveDate: 'OUT_OF_RANGE'}),
    withETag(CANCELLED, '"1"'),
  ][request - 1]);
  await form.openMocked();
  await form.fill('2027-12-23', 'Shop closed');
  await form.cancel.click();
  for (const message of [UNAVAILABLE, 'The effective date must be from 23 Dec 2026 to 22 Dec 2027.']) {
    // After the first message the question is open again (S23_AC8).
    await form.confirm.click();
    await expect(form.alert).toHaveText(message);
  }
  // Closing the question does not make a new key either.
  await form.cancel.click();
  await form.keep.click();
  await form.date.fill('2027-09-14');
  await form.send();
  await expect(form.saved).toBeVisible();

  expect(sent).toHaveLength(3);
  expect(sent[0].key).toMatch(UUID);
  expect(sent.map(({key}) => key)).toEqual([sent[0].key, sent[0].key, sent[0].key]);
});

test('R04_AC6 a field error is shown only in the form that sent the request', async ({page}) => {
  const form = new CancelForm(page);
  const wrong = () => problem(400, 'VALIDATION_FAILED', {}, {effectiveDate: 'REQUIRED', reason: 'REQUIRED'});
  await form.answerPreview(wrong);
  await form.endorsement.answerPreview(wrong);
  await form.openMocked();
  const {date, reason} = form.endorsement;
  const before = {date: await description(form.date), reason: await description(form.reason), endorsementDate: await description(date)};

  await form.endorsement.endorse.click();
  await expectWrong(date, before.endorsementDate);
  await expect(form.date).not.toHaveAttribute('aria-invalid', 'true');
  await expect(form.reason).not.toHaveAttribute('aria-invalid', 'true');

  await form.cancel.click();
  await expectWrong(form.date, before.date);
  await expect(form.date).toBeFocused();
  await expect(form.alert).toHaveCount(1);
  // Whether the errors of the other form stay is not specified, so only a new page proves the other direction.
  await page.reload();
  await expect(form.cancel).toBeEnabled();
  await form.cancel.click();
  await expectWrong(form.reason, before.reason);
  await expect(date).not.toHaveAttribute('aria-invalid', 'true');
  await expect(reason).not.toHaveAttribute('aria-invalid', 'true');
});

for (const [status, text, message] of [
  ['CANCELLED', 'Cancelled', 'This policy is cancelled.'], ['EXPIRED', 'Expired', 'This policy has expired.'],
]) {
  test(`R04_AC6 after POLICY_${status} the page shows the new status without forms, and keeps the message`, async ({page}) => {
    const form = new CancelForm(page);
    let policy: object = POLICY;
    await form.answer(() => {
      policy = {...POLICY, status, premiumInForce: null};
      return problem(422, `POLICY_${status}`);
    });
    await form.openMocked(() => withETag(policy, '"0"'));
    await form.fill('2027-09-14', 'Shop closed');
    await form.send();

    await expect(titleStatus(page)).toHaveText(text);
    await expect(form.alert).toHaveText(message);
    await form.expectNoForms();
    // An answer without the date of the cancellation does not break the page.
    await expect(detail(page, 'Cancelled from')).toHaveCount(0);
  });
}
