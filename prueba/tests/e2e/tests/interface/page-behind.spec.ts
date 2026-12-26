import {expect, type Locator, type Page} from '@playwright/test';
import {test} from '../login/login';
import {CancelForm} from '../policies/cancellations';
import {ENDORSED, withETag} from '../policies/endorsements';
import {doubleText, PHONE, settled} from './pages';

/*
 * The place of the page after the question before a change closes (S23, "Page behind", rule 3): the review button has the focus and is whole
 * in the window, and the page only moves if the button was not in sight.
 */

/** Where the top of the button is in the window, from the heights of both. Without a number, the page is at its end. */
type TopIn = (window: number, button: number) => number | undefined;
type Case = {kind: 'change' | 'cancellation'; text: 100 | 200; outOfSight: Record<string, TopIn>; inSight: Record<string, TopIn>};

const BELOW: Record<string, TopIn> = {
  'cut by the lower edge': (window) => window - 20,
  'below the window': (window) => window + 100,
};
const ABOVE: Record<string, TopIn> = {
  'cut by the upper edge': (_, button) => 20 - button,
  'above the window': (_, button) => -100 - button,
};
const NEAR_THE_LOWER_EDGE: Record<string, TopIn> = {
  '100 px from the lower edge': (window, button) => window - button - 100,
  '4 px from the lower edge': (window, button) => window - button - 4,
};
// The page is too short to bring the button of a cancellation to the upper edge, and the one of a change only gets there with larger text.
const CASES: Case[] = [
  {kind: 'change', text: 200, outOfSight: {...BELOW, ...ABOVE}, inSight: {...NEAR_THE_LOWER_EDGE, '4 px from the upper edge': () => 4}},
  {kind: 'cancellation', text: 100, outOfSight: BELOW, inSight: {...NEAR_THE_LOWER_EDGE, 'at the end of the page': () => undefined}},
];

type Opened = {page: Page; question: Locator; first: Locator; review: Locator; field: Locator};
type Place = {top: number; bottom: number; scrollY: number};

const placeOf = (button: Locator): Promise<Place> => button.evaluate((element) => {
  const {top, bottom} = element.getBoundingClientRect();
  return {top, bottom, scrollY};
});

async function openPolicy(page: Page, {kind, text}: Case): Promise<Opened> {
  if (text === 200) {
    await doubleText(page);
  }
  const form = new CancelForm(page);
  const {endorsement, question} = form;
  await form.openMocked(() => withETag(ENDORSED, '"1"'));
  await endorsement.fill('700000.00', '2027-06-24', 'More stock');
  await form.fill('2027-06-06', 'Shop closed');
  return kind === 'change'
    ? {page, question, first: endorsement.back, review: endorsement.endorse, field: endorsement.date}
    : {page, question, first: form.keep, review: form.cancel, field: form.date};
}

/**
 * Makes the button keep the focus until the question opens. The page disables it while the preview loads, and it loses the focus when the
 * browser draws that. With an answer before that moment it keeps it, as seen in Firefox with a fast API. Chromium was never seen doing it, so
 * here `disabled` is taken off before the browser draws it. For the focus that is the same as such an early answer.
 */
async function keepFocusOn(review: Locator): Promise<void> {
  await review.evaluate((button) => {
    new MutationObserver(() => button.removeAttribute('disabled')).observe(button, {attributeFilter: ['disabled']});
    button.addEventListener('blur', ({relatedTarget}) => {
      button.dataset['focusWentTo'] = (relatedTarget as Element | null)?.textContent!.trim() ?? 'nothing';
    });
  });
}

/** Scrolls the button to a place, opens the question with Enter on `from`, closes it, and says where the button was and is. */
async function openAndClose({page, question, first, review}: Opened, from: Locator, topIn: TopIn,
  close: () => Promise<void>): Promise<{before: Place; after: Place}> {
  await from.evaluate((element: HTMLElement) => element.focus({preventScroll: true}));
  const {top, bottom, scrollY} = await placeOf(review);
  const wanted = topIn(PHONE.height, bottom - top);
  await page.evaluate((to) => scrollTo({top: to ?? document.documentElement.scrollHeight, behavior: 'instant'}),
    wanted === undefined ? undefined : scrollY + top - wanted);
  await settled(page);
  const before = await placeOf(review);
  if (wanted !== undefined) {
    expect(Math.abs(before.top - wanted), 'the page can be scrolled to this place').toBeLessThanOrEqual(1);
  }

  await page.keyboard.press('Enter');
  await expect(first).toBeFocused();
  if (from === review) {
    // Without this, the test would pass without trying what it is for.
    await expect(review, 'it had the focus until the question opened').toHaveAttribute('data-focus-went-to', (await first.innerText()).trim());
  }
  await close();
  await expect(question).toHaveCount(0);
  await settled(page);
  await expect(review).toBeFocused();
  return {before, after: await placeOf(review)};
}

const waysToClose = ({page, first}: Opened) => [() => page.keyboard.press('Escape'), () => first.click()];

function expectWhole({top, bottom}: Place): void {
  expect({'px above the window': Math.max(0, -top), 'px below the window': Math.max(0, bottom - PHONE.height)})
    .toEqual({'px above the window': 0, 'px below the window': 0});
}

test.use({viewport: PHONE});

for (const one of CASES) {
  for (const had of ['the button', 'a field'] as const) {
    const start = async (page: Page) => {
      const opened = await openPolicy(page, one);
      if (had === 'the button') {
        await keepFocusOn(opened.review);
      }
      return {opened, from: had === 'the button' ? opened.review : opened.field};
    };

    for (const [place, topIn] of Object.entries(one.outOfSight)) {
      test(`S23_AC6 ${one.kind}: after the question the review button is whole in the window, when it was ${place} and ${had} had the focus`, async ({page}) => {
        const {opened, from} = await start(page);
        for (const close of waysToClose(opened)) {
          expectWhole((await openAndClose(opened, from, topIn, close)).after);
        }
      });
    }

    test(`S23_AC6 ${one.kind}: after the question the page is where it was, when the review button was in sight and ${had} had the focus`, async ({page}) => {
      const {opened, from} = await start(page);
      for (const [place, topIn] of Object.entries(one.inSight)) {
        for (const close of waysToClose(opened)) {
          const {before, after} = await openAndClose(opened, from, topIn, close);
          expectWhole(before);
          expect(after, place).toEqual(before);
        }
      }
    });
  }
}
