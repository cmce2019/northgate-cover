import {expect, test, type Locator, type Page} from '@playwright/test';
import {CancelForm, CANCELLED} from '../policies/cancellations';
import {ENDORSED, withETag} from '../policies/endorsements';
import {POLICY} from '../policies/policies';
import {problem} from '../quotes/quotes';
import {doubleText, PHONE, settled} from './pages';

/*
 * What the agent sees after the answer to a change (S25): the element that gets the focus is whole in the window, wherever the page was
 * when the form was sent. The places here are ones that fail in Chromium if the scroll is left to `focus()`.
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
