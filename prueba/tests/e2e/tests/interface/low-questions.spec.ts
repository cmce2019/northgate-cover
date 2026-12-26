import {expect, type Locator, type Page} from '@playwright/test';
import {test} from '../login/login';
import {CANCEL_API, CancelForm, REVERSAL_PREVIEW} from '../policies/cancellations';
import {ENDORSE_API, ENDORSED, ENDORSEMENT_PREVIEW, withETag} from '../policies/endorsements';
import {json, problem} from '../quotes/quotes';
import {doubleText, PHONE, settled, SIZES} from './pages';
import {place} from './pictures';
import {pixels} from './pixels';

/*
 * The question before a change in a window that is too low for all of it (S23, "Low windows"): its buttons stay at the bottom, only the part
 * above them scrolls, and an agent sees the money and both buttons without scrolling.
 */

const UNSURE = 'The change may already be saved. Trying again never saves it twice.';

type Case = {name: string; heading: string; label: string; amount: string; last: string; open: (form: CancelForm) => Promise<unknown>};

const change = (amount: string, label: string, shown: string): Case => ({
  name: `change of ${amount}`, heading: 'Change policy NC-000123 from 24 Jun 2027?', label, amount: shown,
  last: 'Earlier versions stay in the policy history.',
  open: async (form) => {
    await form.endorsement.answerPreview(() => json({...ENDORSEMENT_PREVIEW, amount}));
    await form.openMocked(() => withETag(ENDORSED, '"1"'));
    await form.endorsement.fill('600000.00', '2027-06-24', 'New stock');
    await form.endorsement.endorse.click();
  },
});

const cancellation = (reversals: number): Case => ({
  name: `cancellation with ${reversals} reversals`, heading: 'Cancel policy NC-000123 from 6 Jun 2027?', label: 'Total refund', amount: '€722.17',
  last: 'This cannot be undone.',
  open: async (form) => {
    await form.answerPreview(() => json({
      ...REVERSAL_PREVIEW, reversals: Array.from({length: reversals}, () => ({effectiveDate: '2027-06-24', amount: '-376.96'})),
    }));
    await form.openMocked(() => withETag(ENDORSED, '"1"'));
    await form.fill('2027-06-06', 'Shop closed');
    await form.cancel.click();
  },
});

const LONG = change('1234567.05', 'Additional premium', '€1,234,567.05');
const CASES = [
  change('376.96', 'Additional premium', '€376.96'), change('-376.96', 'Premium to give back', '€376.96'),
  change('0.00', 'No change in the premium', '€0.00'), LONG, cancellation(0), cancellation(1), cancellation(12),
];

/** What nobody can see of an element now: outside the window, or under something else. Empty when all of it is seen. */
function unseen(element: Locator): Promise<string> {
  return element.evaluate((one) => {
    const texts = document.createTreeWalker(one, NodeFilter.SHOW_TEXT);
    const rects: DOMRect[] = one instanceof HTMLButtonElement ? [one.getBoundingClientRect()] : [];
    while (texts.nextNode()) {
      const range = document.createRange();
      range.selectNodeContents(texts.currentNode);
      rects.push(...Array.from(range.getClientRects()).filter(({width}) => width > 0));
    }
    for (const {left, right, top, bottom} of rects) {
      if (left < -0.5 || top < -0.5 || right > innerWidth + 0.5 || bottom > innerHeight + 0.5) {
        return `outside the window: ${[left, top, right, bottom].map(Math.round).join()}`;
      }
      const middle = (left + right) / 2;
      // Two pixels inside, because a round corner or the end of a line can be something else.
      for (const [x, y] of [[middle, top + 2], [middle, (top + bottom) / 2], [middle, bottom - 2], [left + 2, (top + bottom) / 2],
        [right - 2, (top + bottom) / 2]]) {
        const hit = document.elementFromPoint(x, y);
        if (!hit || !(one.contains(hit) || hit.contains(one))) {
          return `covered by ${hit?.tagName}.${hit?.className} at ${Math.round(x)}, ${Math.round(y)}`;
        }
        // An element around it can be hit where its box ends before its text: its scroll box has to show that place too.
        for (let around = one.parentElement; around; around = around.parentElement) {
          const box = around.getBoundingClientRect();
          if (getComputedStyle(around).overflowY !== 'visible' && (y < box.top || y > box.bottom || x < box.left || x > box.right)) {
            return `scrolled out of ${around.tagName}.${around.className}`;
          }
        }
      }
    }
    return rects.length ? '' : 'nothing drawn';
  });
}

const partsOf = (question: Locator) => {
  const buttons = question.getByRole('button');
  return {first: buttons.first(), confirm: buttons.last(), part: question.getByRole('region')};
};

const scrolled = (part: Locator) => part.evaluate(({scrollTop, scrollHeight, clientHeight}) => ({
  top: Math.round(scrollTop), below: Math.round(scrollHeight - clientHeight - scrollTop),
}));

/** Whether something darker than the white of the question is drawn just above the buttons, in its empty left margin. */
async function shadowAbove(page: Page, part: Locator): Promise<boolean> {
  const box = (await part.boundingBox())!;
  const {data} = await pixels(page, {x: Math.round(box.x) + 9, y: Math.floor(box.y + box.height) - 6, width: 6, height: 5});
  return data.some((value) => value < 250);
}

async function openCase(page: Page, {heading, open}: Case, doubled: boolean): Promise<Locator> {
  if (doubled) {
    await doubleText(page);
  }
  const form = new CancelForm(page);
  await open(form);
  await expect(form.question).toHaveAccessibleName(heading);
  await settled(page);
  return form.question;
}

for (const size of SIZES) {
  for (const text of [100, 200]) {
    test.describe(`${size.width} x ${size.height} px, text at ${text}%`, () => {
      test.use({viewport: size});

      for (const one of CASES) {
        test(`S23_AC6 ${one.name}: heading, money and buttons are in sight when it opens`, async ({page}) => {
          const question = await openCase(page, one, text === 200);
          const {first, confirm, part} = partsOf(question);
          await expect(first).toBeFocused();
          expect((await scrolled(part)).top).toBe(0);
          const amount = question.getByText(one.amount, {exact: true}).first();
          const hidden: Record<string, string> = {};
          for (const [name, element] of Object.entries({
            heading: question.getByRole('heading'), [one.label]: question.getByText(one.label, {exact: true}), [one.amount]: amount, first, confirm,
          })) {
            hidden[name] = await unseen(element);
          }
          expect(hidden).toEqual({heading: '', [one.label]: '', [one.amount]: '', first: '', confirm: ''});
          const {lines, fontSize, textRight} = await place(amount);
          expect(lines).toBe(1);
          // Inside the padding of its box too: 20 or 28 px of the question, and 16 px of the box.
          expect(textRight).toBeLessThanOrEqual((await place(question)).right - (size === PHONE ? 36 : 44) + 1);
          if (one.amount === '€376.96' && text === 100) {
            expect(fontSize).toBe(36);
          }
          expect(fontSize).toBeLessThanOrEqual(text === 100 ? 36 : 72);
          expect(await question.evaluate((element) => element.scrollWidth - element.clientWidth), 'to the side').toBeLessThanOrEqual(0);
          expect(await part.evaluate((element) => element.scrollWidth - element.clientWidth), 'to the side').toBeLessThanOrEqual(0);
          for (const button of [first, confirm]) {
            expect((await place(button)).height).toBeGreaterThanOrEqual(44);
          }
        });

        test(`S23_AC6 ${one.name}: the keyboard scrolls the part above the buttons, and a shadow says that there is more`, async ({page}) => {
          const question = await openCase(page, one, text === 200);
          const {first, confirm, part} = partsOf(question);
          const {below} = await scrolled(part);
          expect(await shadowAbove(page, part), `${below} px are below`).toBe(below > 1);
          const before = [await place(first), await place(confirm)].map(({top, left}) => [top, left]);
          const behind = await page.evaluate(() => scrollY);

          await page.keyboard.press('Shift+Tab');
          await expect(part).toBeFocused();
          await expect(part).toHaveAccessibleName(one.heading);
          await page.keyboard.press('End');
          await expect.poll(async () => (await scrolled(part)).below).toBeLessThanOrEqual(1);
          await expect.poll(() => unseen(question.getByText(one.last, {exact: true}))).toBe('');
          expect([await place(first), await place(confirm)].map(({top, left}) => [top, left])).toEqual(before);
          expect(await page.evaluate(() => scrollY), 'the page behind').toBe(behind);

          // Without the focus, whose outline is drawn inside the part.
          await page.keyboard.press('Tab');
          await expect(first).toBeFocused();
          expect((await scrolled(part)).below).toBeLessThanOrEqual(1);
          await expect.poll(() => shadowAbove(page, part), 'nothing is below').toBe(false);
        });
      }

      for (const [one, api] of [[CASES[0], ENDORSE_API], [cancellation(1), CANCEL_API]] as const) {
        for (const [status, code] of [[503, 'SERVICE_UNAVAILABLE'], [500, 'INTERNAL_ERROR']] as const) {
          test(`S23_AC8 ${one.name}: the error of a ${status} is in sight when the question opens again`, async ({page}) => {
            const question = await openCase(page, one, text === 200);
            await page.route(api, (route) => route.fulfill(problem(status, code)));
            const {first, confirm, part} = partsOf(question);
            await confirm.click();
            const alert = question.getByRole('alert');
            await expect(alert).toBeVisible();
            await settled(page);
            await expect(first).toBeFocused();
            for (const button of [first, confirm]) {
              expect(await unseen(button)).toBe('');
            }
            const unsure = question.getByText(UNSURE, {exact: true});
            const [error, sentence, room] = [await place(alert), await place(unsure), (await part.boundingBox())!];
            if (sentence.bottom - error.top <= room.height) {
              expect([await unseen(alert), await unseen(unsure)]).toEqual(['', '']);
            } else {
              // Higher than the room: its start is at the top.
              expect(error.top).toBeGreaterThanOrEqual(room.y - 1);
              expect(error.top - room.y).toBeLessThanOrEqual(24);
            }
          });
        }
      }
    });
  }
}

test('S23_AC6 on a phone with the text at 200% only the letters grow, and the number, the date and no amount are broken', async ({page}) => {
  await page.setViewportSize(PHONE);
  const question = await openCase(page, LONG, true);
  const {first, confirm} = partsOf(question);
  const [box, heading, label, one, two] = await Promise.all(
    [question, question.getByRole('heading'), question.getByText(LONG.label, {exact: true}), first, confirm].map(place));
  // The padding and the spaces of the picture of a phone.
  const near = (px: number) => ({asymmetricMatch: (value: number) => Math.abs(value - px) <= 3, toString: () => `${px} px`});
  expect({
    'heading, left': heading.textLeft - box.left, 'label, left': label.textLeft - box.left, 'button, left': one.left - box.left,
    'button, right': box.right - one.right, 'between the buttons': two.top - one.bottom, 'below the buttons': box.bottom - two.bottom,
  }).toEqual({
    'heading, left': near(20), 'label, left': near(36), 'button, left': near(20), 'button, right': near(20), 'between the buttons': near(12),
    'below the buttons': near(20),
  });
  expect(heading.fontSize).toBeGreaterThan(24);
  expect(heading.fontSize).toBeLessThanOrEqual(30);
  expect(label.fontSize).toBe(32);
  expect(await linesOf(question.getByRole('heading'), 'NC-000123')).toBe(1);
  expect(await linesOf(question.getByRole('heading'), '24 Jun 2027')).toBe(1);
  for (const amount of ['€300,000.00', '€600,000.00', '€630.00', '€1,386.00']) {
    expect(await linesOf(question, amount), amount).toBe(1);
  }
});

/** In how many lines the element draws this text, the first time that it has it. */
function linesOf(element: Locator, value: string): Promise<number> {
  return element.evaluate((around, wanted) => {
    const texts = document.createTreeWalker(around, NodeFilter.SHOW_TEXT);
    const letters: [letter: string, node: Node, offset: number][] = [];
    while (texts.nextNode()) {
      Array.from(texts.currentNode.textContent!).forEach((letter, offset) => letters.push([letter.replace(/\s/, ' '), texts.currentNode, offset]));
    }
    const start = letters.map(([letter]) => letter).join('').indexOf(wanted);
    if (start < 0) {
      return -1;
    }
    return new Set(letters.slice(start, start + wanted.length).filter(([letter]) => letter !== ' ').map(([, node, offset]) => {
      const range = document.createRange();
      range.setStart(node, offset);
      range.setEnd(node, offset + 1);
      return Math.round(range.getBoundingClientRect().top);
    })).size;
  }, value);
}
