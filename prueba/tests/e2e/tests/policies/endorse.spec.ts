import {expect} from '@playwright/test';
import {randomUUID} from 'node:crypto';
import {test} from '../login/login';
import {day, problem, shown, titleStatus} from '../quotes/quotes';
import {expectPolicy, POLICY, termEnd, UUID} from './policies';
import {
  description, ENDORSE_API, ENDORSED, ENDORSED_AGAIN, EndorseForm, expectWrong, isEndorse, isEndorsePreview, issuePolicy,
  POLICY_API, withETag,
} from './endorsements';
import {expectFigure, expectLatestMovement, IN_FORCE, scheduledFrom} from './summary';

const UNAVAILABLE = 'The service is not available. Try again in a moment.';
const CHANGED = 'The policy has changed since you opened it. Reload it and try again.';

// With the real API behind Nginx. A change from today is of the whole term, so its amount does not depend on the date.

test('R03_AC1 an agent endorses a policy, and then again', async ({page, request}) => {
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
});

test('R03_AC3 a date outside the limits shows both of them and keeps the form', async ({page, request}) => {
  const form = new EndorseForm(page);
  await form.open(await issuePolicy(request, 'Browser Date Shop'));
  const before = await description(form.date);
  await form.fill('600000.00', day(-1), 'Too early');
  await form.endorse.click();

  await expect(form.alert).toHaveText(`The effective date must be from ${shown(day(0))} to ${shown(termEnd())}.`);
  await expectWrong(form.date, before);
  await expect(form.date).toBeFocused();
  await expect(form.value).not.toHaveAttribute('aria-invalid', 'true');
  await expect(form.reason).not.toHaveAttribute('aria-invalid', 'true');
  await form.expectValues('600000.00', day(-1), 'Too early');
  await expect(form.reload).toHaveCount(0);

  await form.date.fill(day(0));
  await form.send();
  await expect(form.saved).toBeVisible();
  await expect(form.alert).toHaveCount(0);
  await expect(form.date).not.toHaveAttribute('aria-invalid', 'true');
});

test('R03_AC4 after a change by another agent, Reload policy keeps the typed values and the next press works', async ({page, request}) => {
  const id = await issuePolicy(request, 'Browser Reload Shop');
  const form = new EndorseForm(page);
  await form.open(id);
  const other = await request.post(`/api/v1/policies/${id}/endorsements`, {
    headers: {'Idempotency-Key': randomUUID(), 'If-Match': '"0"'},
    data: {insuredValue: '600000.00', effectiveDate: day(0), reason: 'The change of another agent'},
  });
  expect(other.status(), await other.text()).toBe(200);
  await form.fill('700000.00', day(0), 'More stock');
  const rejected = page.waitForRequest(isEndorsePreview);
  await form.endorse.click();

  expect((await rejected).headers()['if-match']).toBe('"0"');
  await expect(form.alert).toHaveText(CHANGED);
  await expectFigure(page, IN_FORCE, '€630.00', '€300,000.00');
  await form.reload.click();
  await expectFigure(page, IN_FORCE, '€1,386.00', '€600,000.00');
  await expectLatestMovement(page, `Endorsement, ${shown(day(0))}, €756.00`);
  await expect(form.alert).toHaveCount(0);
  await expect(form.reload).toHaveCount(0);
  await form.expectValues('700000.00', day(0), 'More stock');

  const accepted = page.waitForResponse((response) => isEndorse(response.request()));
  await form.send();
  expect((await accepted).status()).toBe(200);
  expect((await accepted).request().headers()['if-match']).toBe('"1"');
  expect((await accepted).request().headers()['idempotency-key']).toMatch(UUID);
  await expect(form.saved).toBeVisible();
  // 1,617.00 - 1,386.00.
  await expectPolicy(page, (await other.json()).number, {});
  await expectFigure(page, IN_FORCE, '€1,617.00', '€700,000.00');
  await expectLatestMovement(page, `Endorsement, ${shown(day(0))}, €231.00`);
});

test('R03_AC5 R03_AC6 the rules of the API are shown next to their fields', async ({page, request}) => {
  const id = await issuePolicy(request, 'Browser Rules Shop');
  const form = new EndorseForm(page);
  await form.open(id);
  const before = {value: await description(form.value), date: await description(form.date)};

  await form.fill('300000', termEnd(), 'Nothing new');
  await form.endorse.click();
  await expect(form.alert).toHaveText('The new insured value is the same as the current one.');
  await expectWrong(form.value, before.value);
  await expect(form.value).toBeFocused();

  await form.value.fill('9999.99');
  await form.endorse.click();
  await expect(form.alert).toHaveText('The insured value must be from €10,000.00 to €2,000,000.00.');
  await expectWrong(form.value, before.value);

  await form.value.fill('600000');
  await form.send();
  await expect(form.saved).toBeVisible();

  await form.fill('700000', day(0), 'Before the latest');
  await form.endorse.click();
  await expect(form.alert).toHaveText(`The latest change takes effect on ${shown(termEnd())}. The new one cannot be earlier.`);
  await expectWrong(form.date, before.date);
  await expect(form.date).toBeFocused();
  await form.expectValues('700000', day(0), 'Before the latest');
});

test('R03_AC7 the page sends what the agent typed, and every wrong field shows its error', async ({page, request}) => {
  const form = new EndorseForm(page);
  await form.open(await issuePolicy(request, 'Browser Fields Shop'));
  const fields = [form.value, form.date, form.reason];
  const before = await Promise.all(fields.map(description));
  const empty = page.waitForResponse((response) => isEndorsePreview(response.request()));
  await form.endorse.click();

  expect((await empty).status()).toBe(400);
  for (const [index, field] of fields.entries()) {
    await expectWrong(field, before[index]);
  }
  await expect(form.value).toBeFocused();

  const reason = 'r'.repeat(501);
  await form.fill('600,000', day(0), reason);
  const wrong = page.waitForResponse((response) => isEndorsePreview(response.request()));
  await form.endorse.click();
  expect((await wrong).status()).toBe(400);
  expect((await wrong).request().postDataJSON()).toEqual({insuredValue: '600,000', effectiveDate: day(0), reason});
  await expect(form.date).not.toHaveAttribute('aria-invalid', 'true');
  await expectWrong(form.value, before[0]);
  await expectWrong(form.reason, before[2]);
  await form.expectValues('600,000', day(0), reason);
});

test('R03_AC8 after a lost answer, the same key gives the endorsement that was saved', async ({page, request}) => {
  const id = await issuePolicy(request, 'Browser Lost Answer Shop');
  const form = new EndorseForm(page);
  const keys: string[] = [];
  await page.route(ENDORSE_API, async (route) => {
    keys.push(route.request().headers()['idempotency-key']);
    if (keys.length > 1) {
      return route.continue();
    }
    // The API saves the endorsement, but the browser never knows.
    expect((await route.fetch()).status()).toBe(200);
    return route.abort();
  });
  await form.open(id);
  await form.fill('600000.00', day(0), 'New stock');
  await form.endorse.click();
  await form.confirm.click();
  await expect(form.alert).toHaveText(UNAVAILABLE);
  // The question is open again, and its button sends the same request (S23_AC8).
  await expect(form.confirm).toBeEnabled();
  await expect(form.reload).toHaveCount(0);
  await form.expectValues('600000.00', day(0), 'New stock');

  const repeated = page.waitForResponse((response) => isEndorse(response.request()));
  await form.confirm.click();
  expect((await repeated).headers()['idempotency-replayed']).toBe('true');
  await expect(form.saved).toBeVisible();
  await expectFigure(page, IN_FORCE, '€1,386.00', '€600,000.00');
  expect(keys).toHaveLength(2);
  expect(keys[0]).toMatch(UUID);
  expect(keys[1]).toBe(keys[0]);
  const policy = await (await request.get(`/api/v1/policies/${id}`)).json();
  expect(policy.movements).toHaveLength(2);
});

// With answers that the running API cannot give today.

test('R03_AC1 the answer replaces the policy on the page', async ({page}) => {
  const form = new EndorseForm(page);
  const sent = await form.answer(() => withETag(ENDORSED, '"1"'));
  await form.openMocked();
  await expectLatestMovement(page, 'Issue, 23 Dec 2026, €630.00');
  await form.fill('600000.00', '2027-06-24', 'New stock');
  await form.send();

  await expect(form.saved).toBeFocused();
  await expectPolicy(page, 'NC-000123', {});
  await expectFigure(page, scheduledFrom('2027-06-24'), '€1,386.00', '€600,000.00');
  await expectLatestMovement(page, 'Endorsement, 24 Jun 2027, €376.96');
  expect(sent).toEqual([{
    key: expect.stringMatching(UUID), ifMatch: '"0"',
    body: {insuredValue: '600000.00', effectiveDate: '2027-06-24', reason: 'New stock'},
  }]);
});

test('R03_AC1 the button is disabled while the change is saved, and the message leaves with the next press', async ({page}) => {
  const form = new EndorseForm(page);
  let release = () => {};
  let requests = 0;
  await page.route(ENDORSE_API, async (route) => {
    requests++;
    if (requests === 2) {
      await new Promise<void>((done) => (release = done));
    }
    await route.fulfill(withETag(requests === 1 ? ENDORSED : ENDORSED_AGAIN, `"${requests}"`));
  });
  await form.openMocked();
  await form.fill('600000.00', '2027-06-24', 'New stock');
  await form.send();
  await expect(form.saved).toBeVisible();

  await form.fill('700000.00', '2027-06-24', 'More stock');
  await form.send();
  await expect(form.endorse).toBeDisabled();
  await expect(form.saved).toHaveCount(0);
  await form.value.press('Enter');
  await expect.poll(() => requests).toBe(2);
  release();
  await expect(form.saved).toBeVisible();
  await expect(form.endorse).toBeEnabled();
  expect(requests).toBe(2);
});

test('R03_AC2 a return premium has its sign before the currency', async ({page}) => {
  const form = new EndorseForm(page);
  const [issue, endorsement] = ENDORSED.movements;
  await form.openMocked(() => withETag({...ENDORSED, movements: [issue, {...endorsement, amount: '-376.96'}]}, '"1"'));

  await expectLatestMovement(page, 'Endorsement, 24 Jun 2027, -€376.96');
});

test('R03_AC3 the form starts empty and shows the limits next to their fields', async ({page}) => {
  const form = new EndorseForm(page);
  await form.openMocked();

  await form.expectValues('', '', '');
  for (const field of [form.value, form.date, form.reason]) {
    for (const attribute of ['maxlength', 'min', 'max']) {
      expect(await field.getAttribute(attribute), attribute).toBeNull();
    }
  }
  await expect(form.value).toHaveAttribute('inputmode', 'decimal');
  await expect(form.date).toHaveAttribute('type', 'date');
  expect(await form.reason.evaluate((element) => element.tagName)).toBe('TEXTAREA');
  expect(await description(form.value)).toBe('From 10,000.00 to 2,000,000.00 euros, without thousands separators');
  expect(await description(form.date)).toBe('From 23 Dec 2026 to 22 Dec 2027, today or later (Europe/Madrid)');
});

for (const {criterion, code, field, params, message, plain} of [
  {
    criterion: 'R03_AC3', code: 'EFFECTIVE_DATE_OUT_OF_RANGE', field: 'OUT_OF_RANGE', params: {min: '2026-12-23', max: '2027-12-22'},
    message: 'The effective date must be from 23 Dec 2026 to 22 Dec 2027.', plain: 'The effective date is outside the allowed range.',
  },
  {
    criterion: 'R03_AC5', code: 'CHANGE_BEFORE_LATEST', field: 'INVALID_VALUE', params: {latest: '2027-06-24'},
    message: 'The latest change takes effect on 24 Jun 2027. The new one cannot be earlier.',
    plain: 'The change cannot take effect before the latest change.',
  },
]) {
  test(`${criterion} the message of ${code} uses the params, and is readable without them`, async ({page}) => {
    const form = new EndorseForm(page);
    await form.answerPreview((_, press) => problem(422, code, press === 1 ? params : {}, {effectiveDate: field}));
    await form.openMocked();
    const before = await description(form.date);
    await form.endorse.click();
    await expect(form.alert).toHaveText(message);
    await expectWrong(form.date, before);

    await form.endorse.click();
    await expect(form.alert).toHaveText(plain);
  });
}

for (const [status, code] of [[412, 'POLICY_CHANGED'], [409, 'CONCURRENT_CHANGE'], [422, 'IDEMPOTENCY_KEY_REUSED']] as const) {
  test(`R03_AC4 after ${code}, Reload policy loads the new revision and makes a new key`, async ({page}) => {
    const form = new EndorseForm(page);
    let current = withETag(POLICY, '"0"');
    const sent = await form.answer((press) => (press === 1 ? problem(status, code) : withETag(ENDORSED_AGAIN, '"8"')));
    await form.openMocked(() => current);
    await form.fill('700000.00', '2027-06-24', 'More stock');
    await form.send();
    await expect(form.alert).toBeVisible();

    current = withETag(ENDORSED, '"7"');
    await form.reload.click();
    await expectFigure(page, scheduledFrom('2027-06-24'), '€1,386.00', '€600,000.00');
    await expect(form.alert).toHaveCount(0);
    await expect(form.reload).toHaveCount(0);
    await form.expectValues('700000.00', '2027-06-24', 'More stock');
    await form.send();

    await expect(form.saved).toBeVisible();
    expect(sent.map(({ifMatch}) => ifMatch)).toEqual(['"0"', '"7"']);
    expect(sent[1].body).toEqual(sent[0].body);
    expect(sent[1].key).toMatch(UUID);
    expect(sent[1].key).not.toBe(sent[0].key);
  });
}

test('R03_AC4 if the policy cannot be loaded again, the button stays', async ({page}) => {
  const form = new EndorseForm(page);
  let current: ReturnType<typeof problem> | ReturnType<typeof withETag> = withETag(POLICY, '"0"');
  await form.answerPreview(() => problem(412, 'POLICY_CHANGED'));
  await page.route(POLICY_API, (route) => route.fulfill(current));
  await form.open();
  await form.fill('700000.00', '2027-06-24', 'More stock');
  await form.endorse.click();
  await expect(form.alert).toHaveText(CHANGED);

  current = problem(503, 'SERVICE_UNAVAILABLE');
  await form.reload.click();
  await expect(form.alert).toHaveText(UNAVAILABLE);
  await form.expectValues('700000.00', '2027-06-24', 'More stock');

  current = withETag(ENDORSED, '"1"');
  await form.reload.click();
  await expectFigure(page, scheduledFrom('2027-06-24'), '€1,386.00', '€600,000.00');
  await expect(form.alert).toHaveCount(0);
  await form.expectValues('700000.00', '2027-06-24', 'More stock');
});

test('R03_AC8 the key stays the same until an endorsement is saved', async ({page}) => {
  const form = new EndorseForm(page);
  const sent = await form.answer((press) => [
    problem(503, 'SERVICE_UNAVAILABLE'),
    problem(422, 'INSURED_VALUE_UNCHANGED', {}, {insuredValue: 'INVALID_VALUE'}),
    withETag(ENDORSED, '"1"'),
    withETag(ENDORSED_AGAIN, '"2"'),
  ][press - 1]);
  await form.openMocked();
  await form.fill('300000.00', '2027-06-24', 'New stock');
  await form.endorse.click();
  for (const message of [UNAVAILABLE, 'The new insured value is the same as the current one.']) {
    // After the first message the question is open again (S23_AC8).
    await form.confirm.click();
    await expect(form.alert).toHaveText(message);
  }
  await form.value.fill('600000.00');
  await form.send();
  await expect(form.saved).toBeVisible();
  await expect(form.alert).toHaveCount(0);
  await form.fill('700000.00', '2027-06-24', 'More stock');
  await form.send();
  await expect.poll(() => sent.length).toBe(4);

  const keys = sent.map(({key}) => key);
  expect(keys[0]).toMatch(UUID);
  expect(keys.slice(0, 3)).toEqual([keys[0], keys[0], keys[0]]);
  expect(keys[3]).toMatch(UUID);
  expect(keys[3]).not.toBe(keys[0]);
});

for (const [status, text, message] of [
  ['CANCELLED', 'Cancelled', 'This policy is cancelled.'], ['EXPIRED', 'Expired', 'This policy has expired.'],
]) {
  test(`R03_AC8 after POLICY_${status} the page shows the new status without the form, and keeps the message`, async ({page}) => {
    const form = new EndorseForm(page);
    let policy: object = POLICY;
    await form.answer(() => {
      policy = {...POLICY, status, premiumInForce: null};
      return problem(422, `POLICY_${status}`);
    });
    await form.openMocked(() => withETag(policy, '"0"'));
    await form.fill('600000.00', '2027-06-24', 'New stock');
    await form.send();

    await expect(titleStatus(page)).toHaveText(text);
    await expect(form.alert).toHaveText(message);
    await expect(form.heading).toHaveCount(0);
    await expect(form.endorse).toHaveCount(0);
  });
}
