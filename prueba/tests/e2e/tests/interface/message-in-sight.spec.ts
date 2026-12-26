import {expect, type Locator, type Page} from '@playwright/test';
import {test} from '../login/login';
import {CANCEL_API, CANCEL_PREVIEW_API, CancelForm, CANCELLED} from '../policies/cancellations';
import {ENDORSE_API, ENDORSE_PREVIEW_API, ENDORSED, POLICY_API, withETag} from '../policies/endorsements';
import {POLICY} from '../policies/policies';
import {problem} from '../quotes/quotes';
import {doubleText, PHONE, SESSION_ENDED_TEXT, settled} from './pages';

/*
 * What the agent sees after the answer to a change (S25): the element that gets the focus is whole in the window, wherever the page was
 * when the form was sent. The places here are ones that fail in Chromium if the scroll is left to `focus()`.
 *
 * An error without a wrong field gets no focus, but its alert is whole in the window too (S28).
 */

type Kind = 'change' | 'cancellation';
/** Where the top of the element with the focus is in the window, from the heights of both, when the agent presses Enter. */
type TopIn = (window: number, element: number) => number;

const IN_THE_MIDDLE: TopIn = (window, element) => (window - element) / 2;
const NEAR_THE_LOWER_EDGE: TopIn = (window, element) => window - element - 46;
const NEAR_THE_UPPER_EDGE: TopIn = () => 4;

type Sender = 'the button' | 'New insured value' | 'Effective date' | 'Cancellation date';
type Start = {kind: Kind; text: 100 | 200; from: Sender; place: string; topIn: TopIn};

const SAVED: Start[] = [
  {kind: 'change', text: 100, from: 'the button', place: 'in the middle of the window', topIn: IN_THE_MIDDLE},
  {kind: 'change', text: 200, from: 'the button', place: 'in the middle of the window', topIn: IN_THE_MIDDLE},
  {kind: 'change', text: 100, from: 'Effective date', place: 'near the upper edge', topIn: NEAR_THE_UPPER_EDGE},
  // Not with the button: without the forms the page is so short that its end, with the message, is always in sight then.
  {kind: 'cancellation', text: 200, from: 'Cancellation date', place: 'near the lower edge', topIn: NEAR_THE_LOWER_EDGE},
];
const REJECTED: Start[] = [
  {kind: 'change', text: 100, from: 'New insured value', place: 'near the lower edge', topIn: NEAR_THE_LOWER_EDGE},
  {kind: 'change', text: 100, from: 'New insured value', place: 'near the upper edge', topIn: NEAR_THE_UPPER_EDGE},
  {kind: 'change', text: 200, from: 'the button', place: 'in the middle of the window', topIn: IN_THE_MIDDLE},
  {kind: 'cancellation', text: 100, from: 'Cancellation date', place: 'near the lower edge', topIn: NEAR_THE_LOWER_EDGE},
  // The page is too short to bring this button to the middle.
  {kind: 'cancellation', text: 200, from: 'the button', place: 'near the lower edge', topIn: NEAR_THE_LOWER_EDGE},
];

const nameOf = ({kind, text, from, place}: Start) => `${kind} at ${text}%, sent with Enter on ${from} ${place}`;

/** Opens a policy with both forms filled in. The answers to them are set before. */
async function openFilled(form: CancelForm, {kind, text}: Start): Promise<void> {
  if (text === 200) {
    await doubleText(form.page);
  }
  await form.openMocked(() => (kind === 'change' ? withETag(POLICY, '"0"') : withETag(ENDORSED, '"1"')));
  await form.endorsement.fill('600000.00', '2027-06-24', 'New stock');
  await form.fill('2027-09-14', 'Shop closed');
}

/** Puts the focus on the sender without moving the page, scrolls it to its place and presses Enter. */
async function send(form: CancelForm, {kind, from, topIn}: Start): Promise<void> {
  const {page, endorsement} = form;
  const sender = from === 'the button' ? (kind === 'change' ? endorsement.endorse : form.cancel) : page.getByLabel(from, {exact: true});
  const {top, height} = await sender.evaluate((element: HTMLElement) => {
    element.focus({preventScroll: true});
    const box = element.getBoundingClientRect();
    return {top: box.top, height: box.height};
  });
  const wanted = topIn(PHONE.height, height);
  await page.evaluate((by) => scrollBy({top: by, behavior: 'instant'}), top - wanted);
  await settled(page);
  const reached = await sender.evaluate((element) => element.getBoundingClientRect().top);
  expect(Math.abs(reached - wanted), 'the page can be scrolled to this place').toBeLessThanOrEqual(1);
  await expect(sender).toBeFocused();
  await page.keyboard.press('Enter');
}

const confirmOf = (form: CancelForm, kind: Kind): Locator => (kind === 'change' ? form.endorsement.confirm : form.confirm);

/** How many px of the box of an element are outside the window. */
const outside = (element: Element) => {
  const {top, bottom, left, right} = element.getBoundingClientRect();
  return {above: Math.max(0, -top), below: Math.max(0, bottom - innerHeight), beside: Math.max(0, -left, right - innerWidth)};
};
const WHOLE = {above: 0, below: 0, beside: 0};

/**
 * No person's browser does this. Chromium shows the message by itself, but in WebKit the scroll of `focus()` can be lost when the page
 * changes its height at the same moment. Here it is always lost. A page that scrolls in a step of its own does not notice it.
 */
async function loseTheScrollOfFocus(page: Page): Promise<void> {
  await page.addInitScript(() => {
    const focus = HTMLElement.prototype.focus;
    HTMLElement.prototype.focus = function (options) {
      focus.call(this, {...options, preventScroll: true});
    };
  });
}

test.use({viewport: PHONE});

for (const start of SAVED) {
  test(`S25_AC1 the message has the focus and is whole in the window after a saved ${nameOf(start)}`, async ({page}) => {
    const form = new CancelForm(page);
    await loseTheScrollOfFocus(page);
    await form.endorsement.answer(() => withETag(ENDORSED, '"1"'));
    await form.answer(() => withETag(CANCELLED, '"2"'));
    await openFilled(form, start);

    await send(form, start);
    await confirmOf(form, start.kind).click();

    const message = start.kind === 'change' ? form.endorsement.saved : form.saved;
    await expect(message).toHaveText(start.kind === 'change' ? 'Endorsement saved. Additional premium: €376.96.'
      : 'Policy cancelled from 14 Sep 2027. Total refund: €379.73.');
    await expect(message).toBeFocused();
    await settled(page);
    expect(await message.evaluate(outside)).toEqual(WHOLE);
  });
}

for (const step of ['preview', 'confirmation'] as const) {
  for (const start of REJECTED) {
    test(`S25_AC2 the first wrong field is whole in the window with its texts after a rejected ${step}: ${nameOf(start)}`, async ({page}) => {
      const form = new CancelForm(page);
      const {endorsement} = form;
      // The first wrong field is the first one of the form, not of the answer.
      const wrong = {reason: 'REQUIRED', effectiveDate: 'REQUIRED', ...(start.kind === 'change' ? {insuredValue: 'REQUIRED'} : {})};
      const rejected = () => problem(400, 'VALIDATION_FAILED', {}, wrong);
      if (step === 'preview') {
        await endorsement.answerPreview(rejected);
        await form.answerPreview(rejected);
      } else {
        await endorsement.answer(rejected);
        await form.answer(rejected);
      }
      await openFilled(form, start);

      await send(form, start);
      if (step === 'confirmation') {
        await confirmOf(form, start.kind).click();
        await expect(form.question).toHaveCount(0);
      }

      const field = start.kind === 'change' ? endorsement.value : form.date;
      // First the error: with Enter in the field, it has the focus before the answer too.
      await expect(field).toHaveAttribute('aria-invalid', 'true');
      await expect(field).toBeFocused();
      await settled(page);
      const [hint, error] = (await field.getAttribute('aria-describedby'))!.split(' ').map((id) => page.locator(`[id="${id}"]`));
      await expect(hint).toContainText('From ');
      await expect(error).toHaveText('This field is required.');
      const label = page.locator('label').filter({hasText: start.kind === 'change' ? 'New insured value' : 'Cancellation date'});
      const places = {
        label: await label.evaluate(outside), field: await field.evaluate(outside), hint: await hint.evaluate(outside),
        error: await error.evaluate(outside),
      };
      expect(places).toEqual({label: WHOLE, field: WHOLE, hint: WHOLE, error: WHOLE});
    });
  }
}

type Step = 'preview' | 'confirmation';
type Answer = ReturnType<typeof problem>;
type Failure = {name: string; message: string | RegExp; answer: Answer | 'no connection'};

const CHANGED: Failure = {
  name: 'POLICY_CHANGED', message: 'The policy has changed since you opened it. Reload it and try again.', answer: problem(412, 'POLICY_CHANGED'),
};
const UNAVAILABLE: Failure = {
  name: '503', message: 'The service is not available. Try again in a moment.', answer: problem(503, 'SERVICE_UNAVAILABLE'),
};
const OTHERS: Failure[] = [
  UNAVAILABLE,
  {name: '500', message: /^An unexpected error happened\. Reference: \w+$/, answer: problem(500, 'INTERNAL_ERROR')},
  {...UNAVAILABLE, name: 'no connection', answer: 'no connection'},
];
/** The button can be part of the alert or next to it. */
const SESSION_ENDED: Failure = {
  name: 'UNAUTHENTICATED', message: new RegExp(`^\\s*${SESSION_ENDED_TEXT.replaceAll('.', '\\.')}\\s*(Log in again\\s*)?$`),
  answer: problem(401, 'UNAUTHENTICATED'),
};
const KINDS: Kind[] = ['change', 'cancellation'];
const other = (kind: Kind): Kind => (kind === 'change' ? 'cancellation' : 'change');

/** Every request of this step gets this answer. */
async function fail(page: Page, kind: Kind, step: Step, {answer}: Failure): Promise<void> {
  const [confirmed, preview] = kind === 'change' ? [ENDORSE_API, ENDORSE_PREVIEW_API] : [CANCEL_API, CANCEL_PREVIEW_API];
  await page.route(step === 'preview' ? preview : confirmed, (route) =>
    (answer === 'no connection' ? route.abort('connectionfailed') : route.fulfill(answer)));
}

/** Sent with the review button, at a place where the alert is above the window. */
const withTheButton = (kind: Kind, text: 100 | 200 = 100): Start => (kind === 'change'
  ? {kind, text, from: 'the button', place: 'in the middle of the window', topIn: IN_THE_MIDDLE}
  // The page is too short to bring this button to the middle.
  : {kind, text, from: 'the button', place: 'near the lower edge', topIn: NEAR_THE_LOWER_EDGE});

const reviewOf = (form: CancelForm, kind: Kind): Locator => (kind === 'change' ? form.endorsement.endorse : form.cancel);

/** Waits for the error on the page, with no question open, and until the page is still. */
async function expectAlert(form: CancelForm, {message}: Failure): Promise<void> {
  await expect(form.alert).toHaveText(message);
  await expect(form.question).toHaveCount(0);
  await expect(form.cancel).toBeEnabled();
  await settled(form.page);
}

async function expectAlertInSight(form: CancelForm, failure: Failure): Promise<void> {
  await expectAlert(form, failure);
  expect(await form.alert.evaluate(outside), 'px of the alert outside the window').toEqual(WHOLE);
}

const REJECTIONS: {kind: Kind; text: 100 | 200; step: Step; failure: Failure}[] = [
  ...KINDS.flatMap((kind) => [
    {kind, text: 100 as const, step: 'preview' as const, failure: CHANGED},
    {kind, text: 100 as const, step: 'confirmation' as const, failure: CHANGED},
    ...OTHERS.map((failure) => ({kind, text: 100 as const, step: 'preview' as const, failure})),
  ]),
  {kind: 'change', text: 200, step: 'preview', failure: CHANGED},
  {kind: 'change', text: 100, step: 'confirmation', failure: {
    name: 'CONCURRENT_CHANGE', message: 'Another change was saved at the same time. Reload the page and try again.',
    answer: problem(409, 'CONCURRENT_CHANGE'),
  }},
  {kind: 'change', text: 100, step: 'preview', failure: {
    name: 'an error of a field that the form does not have', message: 'Some values are not valid. Check them and try again.',
    answer: problem(400, 'VALIDATION_FAILED', {}, {other: 'REQUIRED'}),
  }},
];

const ENDED = KINDS.flatMap((kind) => (['preview', 'confirmation'] as const).map((step) => ({kind, text: 100 as const, step, failure: SESSION_ENDED})));

for (const {kind, text, step, failure} of [...REJECTIONS, ...ENDED]) {
  test(`${failure === SESSION_ENDED ? 'E19_AC5 ' : ''}S28_AC1 the alert is whole in the window after the ${step} of a ${kind} at ${text}% gets ${failure.name}`, async ({page}) => {
    const form = new CancelForm(page);
    const start = withTheButton(kind, text);
    await openFilled(form, start);
    await fail(page, kind, step, failure);

    await send(form, start);
    if (step === 'confirmation') {
      await confirmOf(form, kind).click();
    }

    await expectAlertInSight(form, failure);
  });
}

for (const kind of KINDS) {
  test(`S28_AC1 the alert is whole in the window after the second same error of a ${kind} in a row`, async ({page}) => {
    const form = new CancelForm(page);
    const start = withTheButton(kind);
    await openFilled(form, start);
    await fail(page, kind, 'preview', CHANGED);
    await send(form, start);
    await expectAlert(form, CHANGED);

    const again = page.waitForResponse(/\/preview$/);
    await send(form, start);
    await again;

    await expectAlertInSight(form, CHANGED);
  });

  test(`S28_AC1 the alert of a ${kind} is whole in the window while the form of the ${other(kind)} shows a wrong field`, async ({page}) => {
    const form = new CancelForm(page);
    const start = withTheButton(kind);
    await openFilled(form, start);
    await fail(page, other(kind), 'preview', {...CHANGED, answer: problem(400, 'VALIDATION_FAILED', {}, {reason: 'REQUIRED'})});
    await reviewOf(form, other(kind)).click();
    const wrong = kind === 'change' ? form.reason : form.endorsement.reason;
    await expect(wrong).toHaveAttribute('aria-invalid', 'true');
    await expect(wrong).toBeFocused();
    await settled(page);
    await fail(page, kind, 'preview', CHANGED);

    await send(form, start);

    await expectAlertInSight(form, CHANGED);
    await expect(wrong, 'the other form keeps its error').toHaveAttribute('aria-invalid', 'true');
  });
}

/** Puts an element at a place in the window without the focus, and returns where the page is then. */
async function scrollTo(element: Locator, topIn: TopIn): Promise<number> {
  const {top, height} = await element.evaluate((one) => {
    const box = one.getBoundingClientRect();
    return {top: box.top, height: box.height};
  });
  const wanted = topIn(PHONE.height, height);
  await element.page().evaluate((by) => scrollBy({top: by, behavior: 'instant'}), top - wanted);
  await settled(element.page());
  const now = await element.evaluate((one) => ({top: one.getBoundingClientRect().top, scrollY}));
  expect(Math.abs(now.top - wanted), 'the page can be scrolled to this place').toBeLessThanOrEqual(1);
  return now.scrollY;
}

/** Opens a policy whose change got POLICY_CHANGED, and that can not be loaded again. */
async function openChanged(page: Page): Promise<CancelForm> {
  const form = new CancelForm(page);
  const start = withTheButton('change');
  await openFilled(form, start);
  await fail(page, 'change', 'preview', CHANGED);
  await send(form, start);
  await expectAlert(form, CHANGED);
  await page.route(POLICY_API, (route) => route.fulfill(UNAVAILABLE.answer as Answer));
  return form;
}

async function pressReload(form: CancelForm): Promise<void> {
  await form.reload.evaluate((button: HTMLElement) => button.focus({preventScroll: true}));
  const answered = form.page.waitForResponse(POLICY_API);
  await form.page.keyboard.press('Enter');
  await answered;
}

test('S28_AC1 the alert is whole in the window when Reload policy fails with its button near the upper edge', async ({page}) => {
  const form = await openChanged(page);
  await scrollTo(form.reload, NEAR_THE_UPPER_EDGE);

  await pressReload(form);

  await expectAlertInSight(form, UNAVAILABLE);
});

/** Places where the alert is whole in the window, two of them so near an edge that a scroll to it would still move the page. */
const IN_SIGHT: Record<string, TopIn> = {
  '4 px from the upper edge': () => 4,
  'in the middle': IN_THE_MIDDLE,
  '4 px from the lower edge': (window, alert) => window - alert - 4,
};

for (const [place, topIn] of Object.entries(IN_SIGHT)) {
  test(`S28_AC2 the page does not move when Reload policy fails again with the alert ${place}`, async ({page}) => {
    const form = await openChanged(page);
    await pressReload(form);
    await expectAlert(form, UNAVAILABLE);
    const before = await scrollTo(form.alert, topIn);

    await pressReload(form);

    await expectAlert(form, UNAVAILABLE);
    expect(await page.evaluate(() => scrollY)).toBe(before);
  });

  test(`S28_AC2 the page does not move when a change is rejected again with the alert ${place}`, async ({page}) => {
    const form = new CancelForm(page);
    const start = withTheButton('change');
    await openFilled(form, start);
    await fail(page, 'change', 'preview', CHANGED);
    await send(form, start);
    await expectAlert(form, CHANGED);
    await form.endorsement.value.evaluate((field) => field.focus({preventScroll: true}));
    const before = await scrollTo(form.alert, topIn);

    const again = page.waitForResponse(/\/preview$/);
    await page.keyboard.press('Enter');
    await again;

    await expectAlert(form, CHANGED);
    expect(await page.evaluate(() => scrollY)).toBe(before);
  });
}

/** Counts how often a screen reader is told of something: a text that comes into the page, or changes, in an element that announces it. */
async function countAnnounced(page: Page): Promise<() => Promise<string[]>> {
  await page.evaluate(() => {
    const LIVE = '[role=alert], [role=status], [role=log], [aria-live]:not([aria-live=off])';
    const told: string[] = [];
    Object.assign(window, {told});
    new MutationObserver((changes) => {
      // An element that comes in several steps before the browser draws it is told once.
      const now = new Set<Element>();
      for (const {type, target, addedNodes} of changes) {
        const around = (target instanceof Element ? target : target.parentElement)?.closest(LIVE);
        if (around && (type === 'characterData' || addedNodes.length > 0)) {
          now.add(around);
        }
        for (const node of addedNodes) {
          if (node instanceof Element) {
            [node, ...node.querySelectorAll('*')].filter((one) => one.matches(LIVE)).forEach((one) => now.add(one));
          }
        }
      }
      told.push(...[...now].map((one) => one.textContent!.trim()).filter(Boolean));
    }).observe(document.documentElement, {childList: true, subtree: true, characterData: true});
  });
  return () => page.evaluate(() => (window as unknown as {told: string[]}).told);
}

for (const kind of KINDS) {
  for (const step of ['preview', 'confirmation'] as const) {
    test(`S28_AC2 the alert after the ${step} of a ${kind} gets no focus, is announced once and leaves what was typed`, async ({page}) => {
      const form = new CancelForm(page);
      const start: Start = {...withTheButton(kind), from: kind === 'change' ? 'Effective date' : 'Cancellation date', topIn: NEAR_THE_LOWER_EDGE};
      await openFilled(form, start);
      await fail(page, kind, step, CHANGED);
      const announced = await countAnnounced(page);

      await send(form, start);
      if (step === 'confirmation') {
        await confirmOf(form, kind).click();
      }

      await expectAlert(form, CHANGED);
      await expect(form.alert).toHaveCount(1);
      await expect(page.getByText(CHANGED.message)).toHaveCount(1);
      expect(await announced()).toEqual([CHANGED.message]);
      // The alert, something in it or something around it.
      expect(await form.alert.evaluate((alert) => {
        const active = document.activeElement;
        return active !== document.body && !!active && (active.contains(alert) || alert.contains(active));
      }), 'the alert has the focus').toBe(false);
      if (step === 'preview') {
        await expect(page.getByLabel(start.from, {exact: true}), 'the focus stays where it was').toBeFocused();
      }
      await form.endorsement.expectValues('600000.00', '2027-06-24', 'New stock');
      await form.expectValues('2027-09-14', 'Shop closed');
    });
  }

  for (const way of ['Escape', 'its first button']) {
    test(`S28_AC2 the page stays at its place when the question of a ${kind} that may be saved closes with ${way}`, async ({page}) => {
      const form = new CancelForm(page);
      const start = withTheButton(kind);
      await openFilled(form, start);
      await fail(page, kind, 'confirmation', UNAVAILABLE);
      await send(form, start);
      const first = kind === 'change' ? form.endorsement.back : form.keep;
      await expect(first).toBeFocused();
      await confirmOf(form, kind).click();
      await expect(form.question.getByRole('alert')).toHaveText(UNAVAILABLE.message);
      await expect(first).toBeFocused();
      await settled(page);
      // Under an open question the button has no role.
      const top = () => page.locator('button', {hasText: kind === 'change' ? 'Review change' : 'Review cancellation'})
        .evaluate((button) => button.getBoundingClientRect().top);
      const before = await top();

      await (way === 'Escape' ? page.keyboard.press('Escape') : first.click());

      await expectAlert(form, UNAVAILABLE);
      expect((await form.alert.evaluate(outside)).above, 'the alert comes above the window').toBeGreaterThan(0);
      await expect(reviewOf(form, kind)).toBeFocused();
      expect(await reviewOf(form, kind).evaluate(outside)).toEqual(WHOLE);
      // Not `scrollY`: the browser adds the height of the alert to it, so that nothing moves in the window.
      expect(Math.abs(await top() - before), 'px that the button moved in the window').toBeLessThanOrEqual(1);
    });
  }
}
