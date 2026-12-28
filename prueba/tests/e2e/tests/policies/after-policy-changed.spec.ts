import {expect, type Page} from '@playwright/test';
import {outside, WHOLE} from '../../../../src/frontend/src/app/shared/in-sight';
import {PHONE, settled} from '../interface/pages';
import {test} from '../login/login';
import {day, problem, shown, titleStatus} from '../quotes/quotes';
import {CANCELLATION_PREVIEW, CancelForm, CANCELLED} from './cancellations';
import {
  description, ENDORSED, ENDORSED_AGAIN, EndorseForm, ENDORSEMENT_PREVIEW, isEndorse, isEndorsePreview, issuePolicy, POLICY_API, previewFor,
  withETag, type Asked, type Sent,
} from './endorsements';
import {POLICY, termEnd, UUID} from './policies';
import {expectFigure, expectLatestMovement, expectNewestVersion, IN_FORCE, scheduledFrom} from './summary';
import {changeAsColleague, CHANGED, currentValue, expectBothKept, fillBoth, formOf, holdLoads, loadsOf, openOther, OVER} from './updates';

/* What the page does after a change was rejected because another agent had changed the policy (S11). */

type Kind = 'change' | 'cancellation';
type Step = 'preview' | 'confirmation';
const KINDS: Kind[] = ['change', 'cancellation'];
const STEPS: Step[] = ['preview', 'confirmation'];
const OTHER = {...POLICY, id: '019b4a5e-7c00-7abc-8def-999999999999', number: 'NC-000999'};

type Opened = {
  form: CancelForm; loads: string[]; asked: Asked[]; sent: Sent[];
  /** What the policy is from now on. */
  answer: (now: ReturnType<typeof withETag>) => void;
  send: () => Promise<void>;
};

/** POLICY for a change and ENDORSED for a cancellation. The first request of the step gets the error, and the others work. */
async function openRejected(page: Page, kind: Kind, step: Step, error = problem(412, 'POLICY_CHANGED')): Promise<Opened> {
  const form = new CancelForm(page);
  const one = kind === 'change' ? form.endorsement : form;
  const preview = kind === 'change' ? ENDORSEMENT_PREVIEW : CANCELLATION_PREVIEW;
  const asked = await one.answerPreview((body, press) => (step === 'preview' && press === 1 ? error : previewFor(body, preview)));
  const sent = await one.answer((press) => {
    if (step === 'confirmation' && press === 1) {
      return error;
    }
    return kind === 'change' ? withETag(ENDORSED_AGAIN, '"8"') : withETag(CANCELLED, '"8"');
  });
  let current = kind === 'change' ? withETag(POLICY, '"0"') : withETag(ENDORSED, '"0"');
  await form.openMocked(() => current);
  await fillBoth(form);
  const review = kind === 'change' ? form.endorsement.endorse : form.cancel;
  const confirm = kind === 'change' ? form.endorsement.confirm : form.confirm;
  return {
    form, loads: loadsOf(page), asked, sent, answer: (now) => (current = now),
    send: async () => {
      await review.click();
      if (step === 'confirmation') {
        await confirm.click();
      }
    },
  };
}

const lineOf = (form: CancelForm, kind: Kind) => currentValue(formOf(kind === 'change' ? form.endorsement.endorse : form.cancel));

for (const kind of KINDS) {
  for (const step of STEPS) {
    test(`S11_AC3 a rejected ${step} of a ${kind} keeps what was typed and shows the insured value of now, and only that`, async ({page}) => {
      const {form, loads, answer, send} = await openRejected(page, kind, step);
      const line = lineOf(form, kind);
      await expect(line).toHaveCount(0);
      // The newest version counts, not the one in force, which has 300,000.00.
      answer(withETag(kind === 'change' ? ENDORSED : ENDORSED_AGAIN, '"7"'));
      await send();

      await expect(line).toHaveText(`Current value: ${kind === 'change' ? '600,000.00' : '700,000.00'}`);
      await expect(page.getByText(/Current value:/), 'only in the form that sent it').toHaveCount(1);
      await expect(form.alert).toHaveText(CHANGED);
      await expect(form.reload).toHaveCount(1);
      await expectBothKept(form);
      await settled(page);
      expect(loads, 'the page asks for the policy once').toHaveLength(1);
      // The rest waits for Reload policy.
      await expectFigure(page, IN_FORCE, '€630.00', '€300,000.00');
      await expectLatestMovement(page, kind === 'change' ? 'Issue, 23 Dec 2026, €630.00' : 'Endorsement, 24 Jun 2027, €376.96');

      const [top, bottom] = await line.evaluate((element) => {
        const box = element.getBoundingClientRect();
        return [box.top, box.bottom];
      });
      const edges = async (locator: ReturnType<Page['locator']>) => (await locator.boundingBox())!;
      if (kind === 'change') {
        const hint = await edges(page.getByText('From 10,000.00 to 2,000,000.00 euros'));
        expect(top, 'below the hint of the amount').toBeGreaterThanOrEqual(hint.y + hint.height - 1);
        expect(bottom, 'above the date').toBeLessThanOrEqual((await edges(form.endorsement.date)).y);
        const described = await description(form.endorsement.value);
        expect(described).toContain('From 10,000.00 to 2,000,000.00 euros');
        expect(described).toContain('Current value: 600,000.00');
      } else {
        const reason = await edges(form.reason);
        expect(top, 'below the reason').toBeGreaterThanOrEqual(reason.y + reason.height - 1);
        expect(bottom, 'above the button').toBeLessThanOrEqual((await edges(form.cancel)).y + 1);
      }
    });

    test(`S11_AC4 after a rejected ${step} of a ${kind} nothing is sent again without a new review and a new confirmation`, async ({page}) => {
      const {form, asked, sent, answer, send} = await openRejected(page, kind, step);
      const rejected = step === 'confirmation' ? 1 : 0;
      answer(withETag(kind === 'change' ? ENDORSED : ENDORSED_AGAIN, '"7"'));
      await send();
      await expect(lineOf(form, kind)).toHaveCount(1);
      await settled(page);
      expect({previews: asked.length, changes: sent.length}).toEqual({previews: 1, changes: rejected});
      await form.reload.click();
      await expect(form.reload).toHaveCount(0);
      await settled(page);
      await expectBothKept(form);
      expect({previews: asked.length, changes: sent.length}).toEqual({previews: 1, changes: rejected});

      await (kind === 'change' ? form.endorsement.endorse : form.cancel).click();
      await expect(form.question).toBeVisible();
      expect({previews: asked.length, changes: sent.length}).toEqual({previews: 2, changes: rejected});
      await (kind === 'change' ? form.endorsement.confirm : form.confirm).click();
      await expect(kind === 'change' ? form.endorsement.saved : form.saved).toBeVisible();
      expect(asked.map(({ifMatch}) => ifMatch)).toEqual(['"0"', '"7"']);
      expect(asked[1].body).toEqual(asked[0].body);
      expect(sent).toHaveLength(rejected + 1);
      expect(sent.at(-1)).toEqual({key: expect.stringMatching(UUID), ifMatch: '"7"', body: asked[0].body});
      expect(new Set(sent.map(({key}) => key)).size, 'different keys').toBe(rejected + 1);
    });

    for (const status of ['CANCELLED', 'EXPIRED'] as const) {
      test(`S11_AC5 after a rejected ${step} of a ${kind} of a policy that is ${status} now, both forms close and the page says so`, async ({page}) => {
        await page.setViewportSize(PHONE);
        const {form, loads, answer, send} = await openRejected(page, kind, step);
        answer(withETag({...CANCELLED, status, ...(status === 'EXPIRED' ? {cancelledFrom: undefined} : {})}, '"7"'));
        await send();

        await expect(form.alert).toHaveText(OVER[status]);
        await expect(titleStatus(page)).toHaveText(status === 'CANCELLED' ? 'Cancelled' : 'Expired');
        await form.expectNoForms();
        await expect(form.reload).toHaveCount(0);
        await expect(page.getByText(/Current value:/)).toHaveCount(0);
        await settled(page);
        expect(await form.alert.evaluate(outside), 'px of the alert outside the window').toEqual(WHOLE);
        expect(loads).toHaveLength(1);
      });
    }
  }
}

test('S11_AC3 the line follows Reload policy, stays with a question and goes away with the saved change', async ({page}) => {
  const {form, answer, send} = await openRejected(page, 'change', 'preview');
  const line = lineOf(form, 'change');
  answer(withETag(ENDORSED, '"7"'));
  await send();
  await expect(line).toHaveText('Current value: 600,000.00');
  answer(withETag(ENDORSED_AGAIN, '"8"'));
  await form.reload.click();
  await expect(line).toHaveText('Current value: 700,000.00');
  await expect(form.alert).toHaveCount(0);
  await expect(form.reload).toHaveCount(0);

  await form.endorsement.endorse.click();
  await form.endorsement.back.click();
  await expect(form.question).toHaveCount(0);
  await expect(line).toHaveText('Current value: 700,000.00');
  await expectBothKept(form);
  // The answer has one movement more than the page.
  const movements = [...ENDORSED_AGAIN.movements, {...ENDORSED.movements[1], id: '019b4a5e-7c00-7abc-8def-ffffffffffff', amount: '-377.00'}];
  await form.endorsement.answer(() => withETag({...ENDORSED_AGAIN, movements}, '"9"'));
  await form.endorsement.send();
  await expect(form.endorsement.saved).toHaveText('Endorsement saved. Premium to give back: €377.00.');
  await expect(page.getByText(/Current value:/)).toHaveCount(0);
});

test('S11_AC3 the line is not on the page of another policy', async ({page}) => {
  const {form, answer, send} = await openRejected(page, 'change', 'preview');
  answer(withETag(ENDORSED, '"7"'));
  await send();
  await expect(lineOf(form, 'change')).toHaveCount(1);
  await openOther(page, OTHER, () => withETag(OTHER, '"4"'));
  await expect(form.endorsement.endorse).toBeEnabled();
  await expect(page.getByText(/Current value:/)).toHaveCount(0);
});

for (const failure of ['503', 'no connection'] as const) {
  test(`S11_AC3 when the current value cannot be loaded because of ${failure}, nothing more is shown and Reload policy works`, async ({page}) => {
    const {form, loads, answer, send} = await openRejected(page, 'change', 'preview');
    await page.route(POLICY_API, (route) => (failure === '503' ? route.fulfill(problem(503, 'SERVICE_UNAVAILABLE'))
      : route.abort('connectionfailed')), {times: 1});
    answer(withETag(ENDORSED, '"7"'));
    await send();
    await expect(form.alert).toHaveText(CHANGED);
    await expect.poll(() => loads.length).toBe(1);
    await settled(page);
    await expect(form.alert).toHaveText(CHANGED);
    await expect(form.alert).toHaveCount(1);
    await expect(page.getByText(/Current value:/)).toHaveCount(0);
    await expectBothKept(form);
    expect(loads, 'only once').toHaveLength(1);

    await form.reload.click();
    await expectFigure(page, scheduledFrom('2027-06-24'), '€1,386.00', '€600,000.00');
    await expect(form.alert).toHaveCount(0);
  });
}

test('S11_AC3 a value that comes after Reload policy does not replace the newer one', async ({page}) => {
  const {form, send} = await openRejected(page, 'change', 'preview');
  const held = await holdLoads(page);
  await send();
  await expect.poll(() => held.length).toBe(1);
  await expect(form.alert).toHaveText(CHANGED);
  await form.reload.click();
  await expect.poll(() => held.length).toBe(2);
  await held[1].fulfill(withETag(ENDORSED_AGAIN, '"8"'));
  await expectNewestVersion(page, '€700,000.00', '€1,617.00');
  await held[0].fulfill(withETag(ENDORSED, '"7"'));
  await settled(page);
  await expect(page.getByText('Current value: 600,000.00')).toHaveCount(0);
  await expectNewestVersion(page, '€700,000.00', '€1,617.00');
});

test('S11_AC3 only POLICY_CHANGED asks for the current value, CONCURRENT_CHANGE and IDEMPOTENCY_KEY_REUSED do not', async ({page}) => {
  const {form, loads, answer, send} = await openRejected(page, 'change', 'preview');
  const errors = [problem(409, 'CONCURRENT_CHANGE'), problem(422, 'IDEMPOTENCY_KEY_REUSED')];
  answer(withETag(ENDORSED, '"7"'));
  for (const [index, error] of errors.entries()) {
    await form.endorsement.answerPreview(() => error);
    await form.endorsement.endorse.click();
    await expect(form.alert).toHaveText(index === 0 ? 'Another change was saved at the same time. Reload the page and try again.'
      : 'This request was already used for another change. Reload the page and try again.');
    await settled(page);
    await expect(form.reload).toHaveCount(1);
    await expect(page.getByText(/Current value:/)).toHaveCount(0);
  }
  expect(loads).toHaveLength(0);

  await form.endorsement.answerPreview(() => problem(412, 'POLICY_CHANGED'));
  await send();
  await expect(lineOf(form, 'change')).toHaveText('Current value: 600,000.00');
  expect(loads).toHaveLength(1);
});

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

test('S11_AC5 two agents: a change of a policy that the colleague cancelled closes the forms', async ({page, request}) => {
  const id = await issuePolicy(request, 'Browser Cancelled Meanwhile Shop');
  const form = new CancelForm(page);
  await form.open(id);
  await form.endorsement.fill('400000', day(0), 'Less stock');
  await changeAsColleague(request, id, 'cancellation', '"0"', {effectiveDate: termEnd(), reason: 'Shop closed'});
  await form.endorsement.endorse.click();

  await expect(titleStatus(page)).toHaveText('Cancelled');
  await expect(form.alert).toHaveText(OVER.CANCELLED);
  await form.expectNoForms();
});
