import {expect, type Page} from '@playwright/test';
import {outside, WHOLE} from '../interface/in-sight';
import {PHONE, settled} from '../interface/pages';
import {test} from '../login/login';
import {day, json, problem, shown, titleStatus} from '../quotes/quotes';
import {CancelForm, CANCELLED} from './cancellations';
import {
  ENDORSE_API, ENDORSE_PREVIEW_API, ENDORSED, ENDORSED_AGAIN, EndorseForm, ENDORSEMENT_PREVIEW, isEndorse, isEndorsePreview, issuePolicy,
  POLICY_API, withETag,
} from './endorsements';
import {POLICY, UUID} from './policies';
import {expectFigure, expectLatestMovement, IN_FORCE, scheduledFrom} from './summary';
import {
  changeAsColleague, CHANGED, comeBack, comeBackToNotice, expectBothKept, fillBoth, holdLoads, leaveTab, loadsOf, NEXT_CHECK_MS, notice,
  openOther, OVER,
} from './updates';

/*
 * The agent comes back to the tab of a policy that a colleague has changed (S11). The page compares only the version. What the notice looks
 * like is in updated-notice-place.spec.ts.
 */
const UNAVAILABLE = 'The service is not available. Try again in a moment.';
const SESSION_ENDED = 'Your session has ended. Log in again to continue.';
const OTHER = {...POLICY, id: '019b4a5e-7c00-7abc-8def-999999999999', number: 'NC-000999'};

/** A policy that no API has, with both forms filled in. `loads` counts from here. The clock goes on, and a test can move it. */
async function openFilled(page: Page): Promise<{form: CancelForm; loads: string[]; answer: (now: ReturnType<typeof withETag>) => void}> {
  await page.clock.install();
  const form = new CancelForm(page);
  let current = withETag(POLICY, '"0"');
  await form.openMocked(() => current);
  await fillBoth(form);
  return {form, loads: loadsOf(page), answer: (now) => (current = now)};
}

async function expectOldPage(page: Page): Promise<void> {
  await expectFigure(page, IN_FORCE, '€630.00', '€300,000.00');
  await expectLatestMovement(page, 'Issue, 23 Dec 2026, €630.00');
}

test('S11_AC1 S11_AC4 a colleague changes the policy: the page says it after coming back, and Reload policy shows the change', async ({page, request}) => {
  await page.clock.install();
  const id = await issuePolicy(request, 'Browser Notice Shop');
  const form = new EndorseForm(page);
  await form.open(id);
  await form.fill('400000.00', day(0), 'Less stock');
  const loads = loadsOf(page);
  await comeBack(page);
  await expect.poll(() => loads.length, 'requests after coming back').toBe(1);
  await settled(page);
  await expect(notice(page), 'nobody has changed it').toHaveCount(0);

  await changeAsColleague(request, id, 'endorsements', '"0"', {insuredValue: '600000.00', effectiveDate: day(0), reason: 'New stock'});
  await comeBackToNotice(page);
  await expect(form.reload).toHaveCount(1);
  await expectFigure(page, IN_FORCE, '€630.00', '€300,000.00');
  await form.expectValues('400000.00', day(0), 'Less stock');

  await form.reload.click();
  await expectFigure(page, IN_FORCE, '€1,386.00', '€600,000.00');
  await expectLatestMovement(page, `Endorsement, ${shown(day(0))}, €756.00`);
  await expect(notice(page)).toHaveCount(0);
  await expect(form.reload).toHaveCount(0);
  await expect(form.alert).toHaveCount(0);
  await form.expectValues('400000.00', day(0), 'Less stock');

  const asked = page.waitForRequest(isEndorsePreview);
  await form.endorse.click();
  expect((await asked).headers()['if-match']).toBe('"1"');
  const sent = page.waitForRequest(isEndorse);
  await form.confirm.click();
  expect((await sent).headers()['if-match']).toBe('"1"');
  // 400,000 costs 840.00, and 600,000 costs 1,386.00.
  await expect(form.saved).toHaveText('Endorsement saved. Premium to give back: €546.00.');
});

test('S11_AC1 only coming back asks for the policy, twice in 10 seconds is one request, and after 10 seconds there is another', async ({page}) => {
  const {loads, answer} = await openFilled(page);
  await leaveTab(page);
  await settled(page);
  expect(loads, 'after leaving').toHaveLength(0);
  await comeBack(page);
  await expect.poll(() => loads.length).toBe(1);

  await page.clock.runFor(7_000);
  await comeBack(page);
  await settled(page);
  expect(loads, 'within 10 seconds').toHaveLength(1);

  await page.clock.runFor(4_000);
  await comeBack(page);
  await expect.poll(() => loads.length, 'after 10 seconds').toBe(2);
  await settled(page);
  await expect(notice(page), 'the same version').toHaveCount(0);

  answer(withETag(ENDORSED, '"1"'));
  await comeBackToNotice(page);
  expect(loads).toHaveLength(3);
  await page.clock.runFor(NEXT_CHECK_MS);
  await comeBack(page);
  await settled(page);
  expect(loads, 'with the notice there').toHaveLength(3);
  await expect(notice(page)).toHaveCount(1);
});

test('S11_AC1 no request while a change is calculated, asked about or saved, and one after it', async ({page}) => {
  const {form, loads} = await openFilled(page);
  const {endorse, confirm, saved, question} = form.endorsement;
  let release = () => {};
  let waiting = 0;
  const comeBackWhileItWaits = async (requests: number) => {
    await expect.poll(() => waiting).toBe(requests);
    await comeBack(page);
    await settled(page);
    release();
  };
  for (const [api, answer] of [
    [ENDORSE_PREVIEW_API, json(ENDORSEMENT_PREVIEW)], [ENDORSE_API, withETag(ENDORSED, '"1"')],
  ] as const) {
    await page.route(api, async (route) => {
      waiting++;
      await new Promise<void>((done) => (release = done));
      await route.fulfill(answer);
    });
  }
  await endorse.click();
  await comeBackWhileItWaits(1);
  await expect(question).toBeVisible();
  await comeBack(page);
  await settled(page);
  await confirm.click();
  await comeBackWhileItWaits(2);
  await expect(saved).toBeVisible();
  expect(loads).toHaveLength(0);

  await page.route(POLICY_API, (route) => route.fulfill(withETag(ENDORSED, '"1"')));
  await comeBack(page);
  await expect.poll(() => loads.length).toBe(1);
  await settled(page);
  await expect(notice(page), 'the version of the saved change').toHaveCount(0);
});

test('S11_AC1 no request while Reload policy is offered already, and one after it', async ({page}) => {
  const {form, loads, answer} = await openFilled(page);
  await form.endorsement.answerPreview(() => problem(409, 'CONCURRENT_CHANGE'));
  await form.endorsement.endorse.click();
  await expect(form.reload).toBeVisible();
  answer(withETag(ENDORSED, '"1"'));
  await comeBack(page);
  await settled(page);
  expect(loads).toHaveLength(0);
  await expect(notice(page)).toHaveCount(0);
  await expect(form.reload).toHaveCount(1);

  await form.reload.click();
  await expect(form.reload).toHaveCount(0);
  answer(withETag(ENDORSED_AGAIN, '"2"'));
  await comeBackToNotice(page);
  expect(loads, 'Reload policy and the check').toHaveLength(2);
});

test('S11_AC1 no request while the policy loads or could not be loaded, and one when it is there', async ({page}) => {
  await page.clock.install();
  const form = new CancelForm(page);
  const loads = loadsOf(page);
  const held = await holdLoads(page);
  await page.goto(`/policies/${POLICY.id}`);
  await expect.poll(() => held.length).toBe(1);
  await expect(page.getByText('Loading…')).toBeVisible();
  await comeBack(page);
  await settled(page);
  await held[0].fulfill(problem(503, 'SERVICE_UNAVAILABLE'));
  await expect(form.alert).toHaveText(UNAVAILABLE);
  await comeBack(page);
  await settled(page);
  expect(loads).toHaveLength(1);

  await page.route(POLICY_API, (route) => route.fulfill(withETag(POLICY, '"0"')));
  await page.getByRole('button', {name: 'Try again', exact: true}).click();
  await expect(form.cancel).toBeEnabled();
  expect(loads).toHaveLength(2);
  await page.route(POLICY_API, (route) => route.fulfill(withETag(ENDORSED, '"1"')));
  await comeBackToNotice(page);
  expect(loads).toHaveLength(3);
});

for (const saves of [false, true]) {
  test(`S11_AC1 an answer that comes after ${saves ? 'a saved change' : 'the next press'} is dropped, and the next one counts`, async ({page}) => {
    const {form, loads} = await openFilled(page);
    await form.endorsement.answer(() => withETag(ENDORSED, '"1"'));
    const held = await holdLoads(page);
    await comeBack(page);
    await expect.poll(() => held.length).toBe(1);

    await form.endorsement.endorse.click();
    await expect(form.question).toBeVisible();
    if (saves) {
      await form.endorsement.confirm.click();
      await expect(form.endorsement.saved).toBeVisible();
    } else {
      await form.endorsement.back.click();
      await expect(form.question).toHaveCount(0);
    }
    // For the saved change it is older than the page.
    await held[0].fulfill(saves ? withETag(POLICY, '"0"') : withETag(ENDORSED, '"1"'));
    await settled(page);
    await expect(notice(page)).toHaveCount(0);
    expect(loads).toHaveLength(1);

    await page.route(POLICY_API, (route) => route.fulfill(withETag(ENDORSED_AGAIN, '"2"')));
    await comeBackToNotice(page);
  });
}

test('S11_AC1 an answer about the policy before says nothing about the one that is open now', async ({page}) => {
  const {loads} = await openFilled(page);
  const held = await holdLoads(page);
  await comeBack(page);
  await expect.poll(() => held.length).toBe(1);
  let other = withETag(OTHER, '"4"');
  await openOther(page, OTHER, () => other);
  await held[0].fulfill(withETag(ENDORSED, '"1"'));
  await settled(page);
  await expect(notice(page)).toHaveCount(0);

  other = withETag({...ENDORSED, id: OTHER.id, number: OTHER.number}, '"5"');
  await comeBackToNotice(page);
  expect(loads.at(-1)).toBe(`/api/v1/policies/${OTHER.id}`);
});

test('S11_AC1 the notice stays with a question and another error, and goes away with a saved change', async ({page}) => {
  const {form, answer} = await openFilled(page);
  await form.endorsement.answer(() => withETag(ENDORSED, '"1"'));
  await form.answerPreview(() => problem(503, 'SERVICE_UNAVAILABLE'));
  answer(withETag(ENDORSED, '"1"'));
  await comeBackToNotice(page);

  await form.cancel.click();
  await expect(form.alert).toHaveText(UNAVAILABLE);
  await expect(notice(page)).toBeVisible();
  await form.endorsement.endorse.click();
  await expect(form.question).toBeVisible();
  await form.endorsement.back.click();
  await expect(form.question).toHaveCount(0);
  await expect(notice(page)).toBeVisible();

  await form.endorsement.send();
  await expect(form.endorsement.saved).toBeVisible();
  await expect(notice(page)).toHaveCount(0);
  await expect(form.reload).toHaveCount(0);
});

test('S11_AC1 the notice goes away with POLICY_CHANGED, which offers the same button', async ({page}) => {
  const {form, answer} = await openFilled(page);
  await form.endorsement.answerPreview(() => problem(412, 'POLICY_CHANGED'));
  answer(withETag(ENDORSED, '"1"'));
  await comeBackToNotice(page);
  await form.endorsement.endorse.click();
  await expect(form.alert).toHaveText(CHANGED);
  await expect(notice(page)).toHaveCount(0);
  await expect(form.reload).toHaveCount(1);
});

test('S11_AC1 the notice goes away with another policy', async ({page}) => {
  const {form, answer} = await openFilled(page);
  answer(withETag(ENDORSED, '"1"'));
  await comeBackToNotice(page);
  await openOther(page, OTHER, () => withETag(OTHER, '"4"'));
  await expect(notice(page)).toHaveCount(0);
  await expect(form.reload).toHaveCount(0);
});

test('S11_AC1 when Reload policy of the notice fails, the page says it, keeps what was typed and offers it once more', async ({page}) => {
  const {form, answer} = await openFilled(page);
  answer(withETag(ENDORSED, '"1"'));
  await comeBackToNotice(page);
  await page.route(POLICY_API, (route) => route.fulfill(problem(503, 'SERVICE_UNAVAILABLE')), {times: 1});
  await form.reload.click();
  await expect(form.alert).toHaveText(UNAVAILABLE);
  await expect(form.reload).toHaveCount(1);
  await expectBothKept(form);
  await expectOldPage(page);

  await form.reload.click();
  await expectFigure(page, scheduledFrom('2027-06-24'), '€1,386.00', '€600,000.00');
  await expect(form.alert).toHaveCount(0);
  await expect(notice(page)).toHaveCount(0);
  await expectBothKept(form);
});

test('S11_AC4 after Reload policy of the notice a change is asked about again, with the new version and a new key', async ({page}) => {
  const {form, answer} = await openFilled(page);
  const {endorsement} = form;
  const asked = await endorsement.answerPreview(() => json(ENDORSEMENT_PREVIEW));
  const sent = await endorsement.answer((press) => (press === 1 ? problem(503, 'SERVICE_UNAVAILABLE') : withETag(ENDORSED_AGAIN, '"8"')));
  await endorsement.endorse.click();
  await endorsement.confirm.click();
  await expect(form.question.getByRole('alert')).toHaveText(UNAVAILABLE);
  await endorsement.back.click();

  answer(withETag(ENDORSED, '"7"'));
  await comeBackToNotice(page);
  await form.reload.click();
  await expectFigure(page, scheduledFrom('2027-06-24'), '€1,386.00', '€600,000.00');
  await settled(page);
  expect({previews: asked.length, changes: sent.length}).toEqual({previews: 1, changes: 1});

  await endorsement.endorse.click();
  await expect(form.question).toBeVisible();
  expect(sent).toHaveLength(1);
  await endorsement.confirm.click();
  await expect(endorsement.saved).toBeVisible();
  expect(asked.map(({ifMatch}) => ifMatch)).toEqual(['"0"', '"7"']);
  expect(sent.map(({ifMatch}) => ifMatch)).toEqual(['"0"', '"7"']);
  expect(sent[1].body).toEqual(sent[0].body);
  expect(sent[1].key).toMatch(UUID);
  expect(sent[1].key).not.toBe(sent[0].key);
});

for (const status of ['CANCELLED', 'EXPIRED'] as const) {
  test(`S11_AC5 a policy that is ${status} now gets the notice, and only Reload policy closes its forms`, async ({page}) => {
    await page.setViewportSize(PHONE);
    const {form, answer} = await openFilled(page);
    answer(withETag({...CANCELLED, status, ...(status === 'EXPIRED' ? {cancelledFrom: undefined} : {})}, '"2"'));
    await comeBackToNotice(page);
    await settled(page);
    await expect(titleStatus(page)).toHaveText('Active');
    await expectBothKept(form);
    await expect(form.alert).toHaveCount(0);

    // From here the place of the alert is below the window.
    await page.evaluate(() => window.scrollTo({top: 0, behavior: 'instant'}));
    await form.reload.click();
    await expect(form.alert).toHaveText(OVER[status]);
    await expect(titleStatus(page)).toHaveText(status === 'CANCELLED' ? 'Cancelled' : 'Expired');
    await form.expectNoForms();
    await expect(notice(page)).toHaveCount(0);
    await expect(form.reload).toHaveCount(0);
    await settled(page);
    expect(await form.alert.evaluate(outside), 'px of the alert outside the window').toEqual(WHOLE);
  });
}

for (const failure of ['503', '401', 'no connection', 'no answer'] as const) {
  test(`S11_AC5 when the check gets ${failure}, the page shows no error and goes on working`, async ({page}) => {
    const {form, loads} = await openFilled(page);
    const failing = failure === '401' ? '**/api/v1/**' : POLICY_API;
    await page.route(failing, (route) => {
      if (failure === 'no answer') {
        return undefined;
      }
      return failure === 'no connection' ? route.abort('connectionfailed')
        : route.fulfill(failure === '503' ? problem(503, 'SERVICE_UNAVAILABLE') : problem(401, 'UNAUTHENTICATED'));
    });
    await comeBack(page);
    await expect.poll(() => loads.length).toBe(1);
    if (failure === 'no answer') {
      await page.clock.runFor(NEXT_CHECK_MS);
    }
    await settled(page);
    await expect(form.alert).toHaveCount(0);
    await expect(page.getByText(SESSION_ENDED)).toHaveCount(0);
    await expect(notice(page)).toHaveCount(0);
    await expectOldPage(page);
    await expectBothKept(form);

    await form.endorsement.endorse.click();
    if (failure === '401') {
      // Now the agent did something, and hears why it does not work.
      await expect(form.alert).toContainText(SESSION_ENDED);
      await expectBothKept(form);
      return;
    }
    await expect(form.question).toBeVisible();
    await form.endorsement.back.click();
    await page.unroute(failing);
    // Also the answer of `openFilled` is gone.
    await page.route(POLICY_API, (route) => route.fulfill(withETag(ENDORSED, '"1"')));
    await comeBackToNotice(page);
  });
}
