import {expect, type Locator, type Page} from '@playwright/test';
import {tabTo} from '../interface/focus';
import {countAnnounced, IN_THE_MIDDLE, outside, scrollTo, WHOLE} from '../interface/in-sight';
import {doubleText, PHONE, settled, SIZES} from '../interface/pages';
import {test} from '../login/login';
import {CancelForm} from './cancellations';
import {ENDORSED, withETag} from './endorsements';
import {POLICY} from './policies';
import {expectFigure, scheduledFrom} from './summary';
import {comeBackToNotice, expectBothKept, fillBoth, NOTICE, notice} from './updates';

/* The notice about a policy that a colleague changed is in sight and disturbs nothing (S11_AC2). */

/** Opens a policy with both forms filled in. `change` is the moment when a colleague changes it. */
async function openFilled(page: Page, text: number): Promise<{form: CancelForm; change: () => void}> {
  if (text === 200) {
    await doubleText(page);
  }
  await page.clock.install();
  const form = new CancelForm(page);
  let current = withETag(POLICY, '"0"');
  await form.openMocked(() => current);
  await fillBoth(form);
  await settled(page);
  return {form, change: () => (current = withETag(ENDORSED, '"1"'))};
}

/** Remembers every element, its box, its value and the status regions, before the notice. */
async function rememberPage(page: Page): Promise<void> {
  await page.evaluate(() => {
    const elements = Array.from(document.body.querySelectorAll('*'));
    const boxOf = (element: Element) => {
      const {x, y, width, height} = element.getBoundingClientRect();
      return [x, y, width, height].map((side) => Math.round(side * 10) / 10).join();
    };
    const before = elements.map((element) => ({element, box: boxOf(element)}));
    const status = elements.filter((element) => element.matches('[role=status]'));
    const empty = new Set(status.filter((element) => !element.textContent!.trim()));
    const [place, active] = [scrollY, document.activeElement];
    Object.assign(window, {compared: (text: string) => {
      const said = Array.from(document.querySelectorAll('[role=status]')).find((element) => element.textContent!.includes(text));
      const isAbove = (element: Element) => !!said && !element.contains(said)
        && !!(element.compareDocumentPosition(said) & Node.DOCUMENT_POSITION_FOLLOWING);
      return {
        saidInTheEmptyStatus: !!said && empty.has(said),
        // An element that is gone has no box any more. One without a text shows nothing, and may keep room for the notice.
        moved: before.filter(({element, box}) => (element.matches('input, textarea, button') || element.textContent!.trim() !== '')
          && (!said || isAbove(element) || !element.isConnected) && boxOf(element) !== box)
          .map(({element, box}) => `${element.tagName} ${element.id}: ${box} -> ${boxOf(element)}`),
        scrolled: scrollY - place,
        focusStays: document.activeElement === active,
      };
    }});
  });
}

const compared = (page: Page) =>
  page.evaluate((text) => (window as unknown as {compared: (text: string) => object}).compared(text), NOTICE);

/** The middle of the element is drawn, and nothing over it. */
const onTop = (element: Element): boolean => {
  const {left, top, width, height} = element.getBoundingClientRect();
  const drawn = document.elementFromPoint(left + width / 2, top + height / 2);
  return !!drawn && (element.contains(drawn) || drawn.contains(element));
};

/** Something of its own is behind the text, so that nothing of the page shines through. */
const hasBackground = (text: Element): boolean => {
  for (let box: Element | null = text; box && !box.querySelector('h1'); box = box.parentElement) {
    const {backgroundColor} = getComputedStyle(box);
    if (backgroundColor !== 'transparent' && !/^rgba\(.*, ?0(\.\d+)?\)$|\/ 0(\.\d+)?\)$/.test(backgroundColor)) {
      return true;
    }
  }
  return false;
};

async function expectNoticeInSight(form: CancelForm, where: string, parts = [notice(form.page), form.reload]): Promise<void> {
  for (const part of parts) {
    expect({...await part.evaluate(outside), onTop: await part.evaluate(onTop)}, where).toEqual({...WHOLE, onTop: true});
  }
}

/** The texts and controls above the notice that it covers a part of. */
const covered = (text: Element): string[] => {
  const edge = text.getBoundingClientRect().top;
  return Array.from(document.querySelectorAll('main p, main h2, main label, main button, main input, main textarea, main td, main .hint'))
    .filter((one) => one.checkVisibility() && !one.contains(text) && one.compareDocumentPosition(text) & Node.DOCUMENT_POSITION_FOLLOWING)
    .filter((one) => one.getBoundingClientRect().bottom > edge + 1).map((one) => `${one.tagName} ${one.id || one.textContent!.trim()}`);
};

for (const size of SIZES) {
  for (const text of [100, 200]) {
    test(`S11_AC2 the notice changes nothing of the page and is in sight at every place, ${size.width} px, text at ${text}%`, async ({page}) => {
      test.slow();
      await page.setViewportSize(size);
      const {form, change} = await openFilled(page, text);
      const field = form.endorsement.date;
      await field.evaluate((element: HTMLElement) => element.focus({preventScroll: true}));
      await scrollTo(field, IN_THE_MIDDLE);
      await rememberPage(page);
      const announced = await countAnnounced(page);

      change();
      await comeBackToNotice(page);
      await settled(page);
      expect(await compared(page)).toEqual({saidInTheEmptyStatus: true, moved: [], scrolled: 0, focusStays: true});
      await expect(field).toBeFocused();
      await expectBothKept(form);
      const told = await announced();
      expect(told).toHaveLength(1);
      expect(told[0].startsWith(NOTICE), told[0]).toBe(true);
      expect(await notice(page).evaluate(hasBackground), 'the notice has a background').toBe(true);
      expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0);
      expect((await form.reload.boundingBox())!.height).toBeGreaterThanOrEqual(44);

      await expectNoticeInSight(form, 'in the middle');
      await page.evaluate(() => window.scrollTo({top: 0, behavior: 'instant'}));
      // On a phone with large text the header leaves less room than the text and the button need, and a sticky element stays below it.
      await expectNoticeInSight(form, 'at the top', size === PHONE && text === 200 ? [notice(page)] : undefined);
      await page.evaluate(() => window.scrollTo({top: document.documentElement.scrollHeight, behavior: 'instant'}));
      await expectNoticeInSight(form, 'at the end');
      expect(await notice(page).evaluate(covered), 'covered at the end of the page').toEqual([]);
    });

    test(`S11_AC2 Tab reaches the button and the notice never hides the focus, ${size.width} px, text at ${text}%`, async ({page}) => {
      test.slow();
      await page.setViewportSize(size);
      const {form, change} = await openFilled(page, text);
      change();
      await comeBackToNotice(page);
      await page.evaluate(() => {
        (document.activeElement as HTMLElement).blur();
        window.scrollTo({top: 0, behavior: 'instant'});
      });
      // It checks that the focus is in sight at every stop.
      await tabTo(page, form.reload);
      await page.keyboard.press('Enter');
      await expectFigure(page, scheduledFrom('2027-06-24'), '€1,386.00', '€600,000.00');
      await expect(notice(page)).toHaveCount(0);
      // Where the focus was before the button.
      await expect(form.cancel).toBeFocused();
      await expectBothKept(form);
    });
  }
}

for (const text of [100, 200]) {
  test(`S11_AC2 a field that gets the focus with Tab is not left behind the notice, text at ${text}%`, async ({page}) => {
    await page.setViewportSize(PHONE);
    const {form, change} = await openFilled(page, text);
    const {value, date} = form.endorsement;
    change();
    await comeBackToNotice(page);
    await value.evaluate((element: HTMLElement) => element.focus({preventScroll: true}));
    // Behind the notice, and higher than the room that the page always keeps free at the lower edge (4rem).
    const free = text === 200 ? 128 : 64;
    await scrollTo(date, (window, height) => window - free - height - 14);
    expect(await isBehind(date, notice(page)), 'the date is behind the notice before').toBe(true);

    await page.keyboard.press('Tab');
    await expect(date).toBeFocused();
    await expect.poll(() => isBehind(date, notice(page)), 'the date is behind the notice').toBe(false);
    expect(await date.evaluate(outside)).toEqual(WHOLE);
  });
}

test('S11_AC2 the review button that gets the focus back from a closed question is not left behind the notice', async ({page}) => {
  await page.setViewportSize(PHONE);
  const {form, change} = await openFilled(page, 100);
  const {value, endorse, back} = form.endorsement;
  change();
  await comeBackToNotice(page);
  await value.evaluate((element: HTMLElement) => element.focus({preventScroll: true}));
  await scrollTo(endorse, (window, height) => window - height - 20);
  expect(await isBehind(endorse, notice(page)), 'the button is behind the notice before').toBe(true);
  // The question opens from the field, so the agent has not seen the button yet.
  await page.keyboard.press('Enter');
  await expect(back).toBeFocused();
  await page.keyboard.press('Enter');

  await expect(form.question).toHaveCount(0);
  await expect(endorse).toBeFocused();
  await expect.poll(() => isBehind(endorse, notice(page)), 'the button is behind the notice').toBe(false);
  expect(await endorse.evaluate(outside)).toEqual(WHOLE);
});

/** The lower edge of the element is below the upper edge of the notice. */
async function isBehind(element: Locator, text: Locator): Promise<boolean> {
  const [one, other] = await Promise.all([element, text].map((locator) => locator.boundingBox()));
  return one!.y + one!.height > other!.y;
}
