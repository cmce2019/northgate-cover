import {expect, type Locator, type Page} from '@playwright/test';
import {test} from '../login/login';
import {CancelForm} from '../policies/cancellations';
import {CHANGE_QUESTION, COMPUTER, doubleText, openView, TABLET} from './pages';
import {openCancelPicture, openChangePicture, place, type Place} from './pictures';
import {pixels} from './pixels';
import {COLOUR, look} from './theme';

/*
 * The question before a change, as in `ConfirmChange.png`, `ConfirmCancel.png`, `PhoneChange.png` and `PhoneCancel.png`, with their data.
 * Each number was measured in the pixels of the picture, and the ones that the table of measures of S23 gives are the same. As in
 * `approved-pictures.spec.ts`, a place is measured from the part next to it, and nothing depends on the width of a letter.
 */

/** S22 does not count up to 3 px as a difference. */
const NEAR = 3;
const MONEY = '#eaf0ff';
/** As high as the pictures of a phone, so that the whole question can be seen. */
const TALL_PHONE = {width: 360, height: 900};

function expectNear(found: Record<string, number>, expected: Record<string, number>): void {
  const far = Object.entries(expected).filter(([name, value]) => !(Math.abs(found[name] - value) <= NEAR))
    .map(([name, value]) => `${name}: ${found[name]} px, in the picture ${value} px`);
  expect(Object.keys(found)).toEqual(Object.keys(expected));
  expect.soft(far).toEqual([]);
}

/** Gives each text that an eye sees an element of its own, so that `text` finds it whatever the elements around it are. */
async function markTexts(question: Locator): Promise<void> {
  await question.evaluate((element) => {
    const texts = document.createTreeWalker(element, NodeFilter.SHOW_TEXT);
    const found: Text[] = [];
    while (texts.nextNode()) {
      found.push(texts.currentNode as Text);
    }
    for (const one of found.filter(({data}) => data.trim())) {
      let hidden = !one.parentElement!.checkVisibility({visibilityProperty: true, opacityProperty: true});
      for (let around: Element | null = one.parentElement; around && around !== element && !hidden; around = around.parentElement) {
        const {width, height} = around.getBoundingClientRect();
        const {overflowX, clipPath} = getComputedStyle(around);
        hidden = (overflowX !== 'visible' && width <= 1 && height <= 1) || clipPath === 'inset(50%)';
      }
      if (!hidden) {
        const mark = document.createElement('span');
        mark.setAttribute('data-text', one.data.trim().replace(/\s+/g, ' '));
        one.replaceWith(mark);
        mark.append(one);
      }
    }
  });
}

const texts = (question: Locator, value: string) => question.locator(`[data-text="${value}"]`);
const text = (question: Locator, value: string, index = 0) => texts(question, value).nth(index);

async function open(page: Page, picture: (page: Page) => Promise<CancelForm>): Promise<Locator> {
  const {question} = await picture(page);
  await markTexts(question);
  return question;
}

/** The nearest box around the amount with the colour of the money. */
async function moneyBox(question: Locator, amount: string): Promise<{top: number; bottom: number; left: number; right: number; radius: number}> {
  return text(question, amount).evaluate((element) => {
    for (let one: Element | null = element; one; one = one.parentElement) {
      if (getComputedStyle(one).backgroundColor === 'rgb(234, 240, 255)') {
        const {top, bottom, left, right} = one.getBoundingClientRect();
        return {top, bottom, left, right, radius: parseFloat(getComputedStyle(one).borderTopLeftRadius)};
      }
    }
    throw new Error('no box with the colour of the money around the amount');
  });
}

/** The heights at which the question has a line of `#d5d6de`, at this distance from the left of the window. */
async function linesAt(page: Page, question: Locator, x: number): Promise<number[]> {
  const box = (await question.boundingBox())!;
  const {height, data} = await pixels(page, {x: Math.round(x), y: Math.round(box.y), width: 1, height: Math.floor(box.height)});
  const isLine = (row: number) => [0xd5, 0xd6, 0xde].every((value, colour) => Math.abs(data[row * 4 + colour] - value) <= 2);
  return Array.from({length: height}, (_, row) => row).filter(isLine).map((row) => row + Math.round(box.y));
}

async function colourAt(page: Page, x: number, y: number): Promise<string> {
  const {data} = await pixels(page, {x, y, width: 1, height: 1});
  return `#${data.slice(0, 3).map((value) => value.toString(16).padStart(2, '0')).join('')}`;
}

const LOOK = {
  change: {
    picture: openChangePicture, first: 'Go back', confirm: 'Confirm change', filled: COLOUR.main,
    heading: 'Change policy NC-000012 from 1 Feb 2027?', date: '1 Feb 2027', label: 'Additional premium', amount: '€501.24',
    below: 'For 242 of 365 days of the term', last: 'Earlier versions stay in the policy history.', lastWeight: 400,
  },
  cancellation: {
    picture: openCancelPicture, first: 'Keep policy', confirm: 'Confirm cancellation', filled: COLOUR.danger,
    heading: 'Cancel policy NC-000012 from 15 Jan 2027?', date: '15 Jan 2027', label: 'Total refund', amount: '€948.28',
    below: 'Last day with cover: 14 Jan 2027', last: 'This cannot be undone.', lastWeight: 700,
  },
} as const;

for (const size of [COMPUTER, TALL_PHONE]) {
  const phone = size === TALL_PHONE;
  const padding = phone ? 20 : 28;

  test.describe(`${size.width} px`, () => {
    test.use({viewport: size});

    for (const kind of ['change', 'cancellation'] as const) {
      const {picture, first, confirm, filled, heading, date, label, amount, below, last, lastWeight} = LOOK[kind];

      test(`S23_AC6 ${kind}: the box of the question and the page behind it`, async ({page}) => {
        const question = await open(page, picture);
        const box = await look(question);
        expectNear({left: box.x, top: box.y, width: box.width}, phone ? {left: 12, top: 24, width: 336} : {left: 370, top: 96, width: 540});
        expect(box).toMatchObject({background: COLOUR.white, radius: 20, borderWidth: 0});
        expect(await question.evaluate((element) => getComputedStyle(element).boxShadow)).toBe('rgba(0, 0, 0, 0.25) 0px 16px 48px 0px');
        await page.evaluate(() => scrollTo(0, 0));
        // Far from the question, where its shadow does not reach: the page and the header, both covered.
        const covered = [await colourAt(page, 3, phone ? 890 : 790), await colourAt(page, phone ? 1 : 20, phone ? 6 : 20)];
        const near = (colour: string, expected: number[]) => expected.every((value, index) =>
          Math.abs(parseInt(colour.slice(1 + index * 2, 3 + index * 2), 16) - value) <= 1);
        expect(near(covered[0], [0x77, 0x79, 0x82]), `page: ${covered[0]}, in the picture #777982`).toBe(true);
        if (!phone) {
          expect(near(covered[1], [0x09, 0x20, 0x40]), `header: ${covered[1]}, in the picture #092040`).toBe(true);
        }
      });

      test(`S23_AC6 ${kind}: the sizes, weights and colours of its texts`, async ({page}) => {
        const question = await open(page, picture);
        const parts: Record<string, [part: Locator, size: number, weight: number, colour: string, tabular?: true]> = {
          heading: [question.getByRole('heading', {name: heading, exact: true}), 24, 700, COLOUR.text],
          [label]: [text(question, label), 16, 600, COLOUR.text],
          [amount]: [text(question, amount), 36, 700, COLOUR.text, true],
          [below]: [text(question, below), 14, 400, COLOUR.secondary],
          [last]: [text(question, last), 16, lastWeight, COLOUR.text],
          ...(kind === 'change' ? {
            'Insured value': [text(question, 'Insured value'), 16, phone ? 600 : 400, COLOUR.text],
            'Annual premium': [text(question, 'Annual premium'), 16, phone ? 600 : 400, COLOUR.text],
            Before: [text(question, 'Before'), 14, 400, COLOUR.secondary],
            'From 1 Feb 2027': [text(question, 'From 1 Feb 2027'), 14, 400, COLOUR.secondary],
            '€300,000.00': [text(question, '€300,000.00'), 16, 400, COLOUR.text, true],
            '€600,000.00': [text(question, '€600,000.00'), 16, 700, COLOUR.text, true],
            '€630.00': [text(question, '€630.00'), 16, 400, COLOUR.text, true],
            '€1,386.00': [text(question, '€1,386.00'), 16, 700, COLOUR.text, true],
          } : {
            'Premium of the days': [text(question, 'Premium of the 259 days without cover'), 16, 400, COLOUR.text],
            'reversed change': [text(question, 'Change from 1 Feb 2027, reversed'), 16, 400, COLOUR.text],
            '€447.04': [text(question, '€447.04'), 16, 600, COLOUR.text, true],
            '€501.24': [text(question, '€501.24'), 16, 600, COLOUR.text, true],
          }) as Record<string, [Locator, number, number, string, true?]>,
        };
        const other: string[] = [];
        for (const [name, [part, fontSize, weight, colour, tabular]] of Object.entries(parts)) {
          const [found, seen] = [await place(part), await look(part)];
          const now = `${found.fontSize} px, ${found.weight}, ${seen.colour}${tabular ? `, one width ${found.tabular}` : ''}`;
          const wanted = `${fontSize} px, ${weight}, ${colour}${tabular ? ', one width true' : ''}`;
          if (now !== wanted) {
            other.push(`${name}: ${now}, in the picture ${wanted}`);
          }
        }
        expect(other).toEqual([]);
        expect((await place(question.getByRole('heading', {name: heading, exact: true}))).letterSpacing, 'letters not closer').toBe(0);
        expect(await dateLines(question, date), 'lines of the date in the heading').toBe(1);
      });

      test(`S23_AC6 ${kind}: its buttons`, async ({page}) => {
        const question = await open(page, picture);
        const [box, one, two] = [await place(question), question.getByRole('button', {name: first, exact: true}),
          question.getByRole('button', {name: confirm, exact: true})];
        // Without the focus and the mouse, which give a button a colour of their own.
        await page.mouse.move(1, 1);
        await one.evaluate((element: HTMLElement) => element.blur());
        await expect.poll(async () => (await look(one)).background).toBe(COLOUR.white);
        expect(await look(one)).toMatchObject({colour: COLOUR.main, borderColour: COLOUR.field, borderWidth: 1});
        expect(await look(two)).toMatchObject({colour: COLOUR.white, background: filled});
        const [left, right] = [await place(one), await place(two)];
        for (const button of [left, right]) {
          expect(button).toMatchObject({fontSize: 16, weight: 600});
          expect(button.radius).toBeGreaterThanOrEqual(22);
        }
        expectNear(phone ? {
          'height of the first': left.height, 'height of the second': right.height, between: right.top - left.bottom,
          'left of the first': left.left - box.left, 'right of the first': box.right - left.right,
          'left of the second': right.left - box.left, 'right of the second': box.right - right.right, below: box.bottom - right.bottom,
        } : {
          'height of the first': left.height, 'height of the second': right.height, between: right.left - left.right, 'one row': right.top - left.top,
          'right of the second': box.right - right.right, below: box.bottom - right.bottom,
          'edge and text of the first': left.textLeft - left.left, 'edge and text of the second': right.textLeft - right.left,
        }, phone ? {
          'height of the first': 44, 'height of the second': 44, between: 12, 'left of the first': 20, 'right of the first': 20,
          'left of the second': 20, 'right of the second': 20, below: 20,
        } : {
          'height of the first': 44, 'height of the second': 44, between: 12, 'one row': 0, 'right of the second': 28, below: 28,
          'edge and text of the first': 23, 'edge and text of the second': 23,
        });
      });

      test(`S23_AC6 ${kind}: the box of the money and the spaces above and below it`, async ({page}) => {
        const question = await open(page, picture);
        const [box, title, money, name, sum, days] = [await place(question), await place(question.getByRole('heading', {name: heading, exact: true})),
          await moneyBox(question, amount), await place(text(question, label)), await place(text(question, amount)), await place(text(question, below))];
        expect((await look(text(question, amount))).background).toBe(MONEY);
        expect(money.radius).toBe(12);
        // Only two lines have a distance. With the font of Linux the heading can have one.
        const several = title.lines > 1;
        expectNear({
          'top of the question and first line of the heading': title.first - box.top, 'heading, left': title.textLeft - box.left,
          'last line of the heading and box': money.top - title.last,
          ...(several && {'line of the heading': (title.last - title.first) / (title.lines - 1)}),
          'box, left': money.left - box.left, 'box, right': box.right - money.right, 'box, height': money.bottom - money.top,
          'label, left': name.textLeft - money.left, 'box and label': name.first - money.top, 'label and amount': sum.first - name.first,
          'amount and the line below': days.first - sum.first, 'the line below and the end of the box': money.bottom - days.first,
        }, {
          'top of the question and first line of the heading': padding + 15, 'heading, left': padding,
          'last line of the heading and box': 31, ...(several && {'line of the heading': 30}),
          'box, left': padding, 'box, right': padding, 'box, height': 120,
          'label, left': 16, 'box and label': 28, 'label and amount': 34, 'amount and the line below': 32, 'the line below and the end of the box': 26,
        });
      });
    }

    test('S23_AC6 change: the lines and columns of its detail', async ({page}) => {
      const question = await open(page, openChangePicture);
      const [box, money, before, from, value, oldValue, newValue, premium, oldPremium, newPremium, last, button] = [
        await place(question), await moneyBox(question, '€501.24'), ...await Promise.all([
          text(question, 'Before'), text(question, 'From 1 Feb 2027'), text(question, 'Insured value'), text(question, '€300,000.00'),
          text(question, '€600,000.00'), text(question, 'Annual premium'), text(question, '€630.00'), text(question, '€1,386.00'),
          text(question, LOOK.change.last), question.getByRole('button', {name: 'Go back', exact: true}),
        ].map(place)),
      ] as [Place, {bottom: number}, ...Place[]];
      const [atLeft, atRight] = [await linesAt(page, question, box.left + padding + 4), await linesAt(page, question, box.right - padding - 5)];
      expect(atRight, 'each line goes from one side to the other').toEqual(atLeft);
      expect(atLeft).toHaveLength(2);
      const [upper, lower] = atLeft;
      // "Before" and "From" are above the columns on a computer, and above each amount on a phone.
      await expect(texts(question, 'Before')).toHaveCount(phone ? 2 : 1);
      await expect(texts(question, 'From 1 Feb 2027')).toHaveCount(phone ? 2 : 1);
      if (phone) {
        const [before2, from2] = [await place(text(question, 'Before', 1)), await place(text(question, 'From 1 Feb 2027', 1))];
        expectNear({
          'box and line': upper - money.bottom, 'line and Insured value': value.first - upper, 'Insured value and Before': before.first - value.first,
          'Before and its amount': oldValue.first - before.first, 'amount and line': lower - oldValue.first, 'line and Annual premium': premium.first - lower,
          'Annual premium and Before': before2.first - premium.first, 'second Before and its amount': oldPremium.first - before2.first,
          'last amount and text': last.first - oldPremium.first, 'text and button': button.top - last.last,
          'Before and From in one row': from.first - before.first, 'the amounts in one row': newValue.first - oldValue.first,
          'second Before and From in one row': from2.first - before2.first, 'the second amounts in one row': newPremium.first - oldPremium.first,
          'Insured value, left': value.textLeft - box.left, 'Before, left': before.textLeft - box.left, 'old value, left': oldValue.textLeft - box.left,
          'From, left': from.textLeft - box.left, 'new value, left': newValue.textLeft - box.left, 'new premium, left': newPremium.textLeft - box.left,
        }, {
          'box and line': 16, 'line and Insured value': 23, 'Insured value and Before': 24, 'Before and its amount': 24, 'amount and line': 22,
          'line and Annual premium': 23, 'Annual premium and Before': 24, 'second Before and its amount': 24, 'last amount and text': 50,
          'text and button': 28, 'Before and From in one row': 0, 'the amounts in one row': 0, 'second Before and From in one row': 0,
          'the second amounts in one row': 0, 'Insured value, left': 20, 'Before, left': 20, 'old value, left': 20, 'From, left': 174,
          'new value, left': 174, 'new premium, left': 174,
        });
      } else {
        expectNear({
          // 17 px in the picture. Measures asks for 10 px between a line and its text, which gives up to 20 px.
          'box and Before': before.first - money.bottom, 'Before and line': upper - before.first, 'line and Insured value': value.first - upper,
          'Insured value and line': lower - value.first, 'line and Annual premium': premium.first - lower, 'last row and text': last.first - premium.first,
          'text and button': button.top - last.last, 'Before and From in one row': from.first - before.first,
          'Insured value in one row': Math.max(oldValue.first, newValue.first) - value.first,
          'Annual premium in one row': Math.max(oldPremium.first, newPremium.first) - premium.first,
          'names, left': value.textLeft - box.left, 'From, right': box.right - from.textRight, 'new value, right': box.right - newValue.textRight,
          'new premium, right': box.right - newPremium.textRight, 'Before and old value': before.textRight - oldValue.textRight,
          'Before and old premium': before.textRight - oldPremium.textRight,
        }, {
          'box and Before': 26, 'Before and line': 18, 'line and Insured value': 22, 'Insured value and line': 22, 'line and Annual premium': 22,
          'last row and text': 50, 'text and button': 28, 'Before and From in one row': 0, 'Insured value in one row': 0,
          'Annual premium in one row': 0, 'names, left': 28, 'From, right': 28, 'new value, right': 28, 'new premium, right': 28,
          'Before and old value': 0, 'Before and old premium': 0,
        });
      }
    });

    test('S23_AC6 cancellation: the lines and amounts of its detail', async ({page}) => {
      const question = await open(page, openCancelPicture);
      const [box, money, days, refund, reversed, amount, last, button] = [
        await place(question), await moneyBox(question, '€948.28'), ...await Promise.all([
          text(question, 'Premium of the 259 days without cover'), text(question, '€447.04'), text(question, 'Change from 1 Feb 2027, reversed'),
          text(question, '€501.24'), text(question, 'This cannot be undone.'), question.getByRole('button', {name: 'Keep policy', exact: true}),
        ].map(place)),
      ] as [Place, {bottom: number}, ...Place[]];
      const [atLeft, atRight] = [await linesAt(page, question, box.left + padding + 4), await linesAt(page, question, box.right - padding - 5)];
      expect(atRight, 'each line goes from one side to the other').toEqual(atLeft);
      expect(atLeft).toHaveLength(2);
      const [upper, lower] = atLeft;
      expectNear({
        'box and line': upper - money.bottom, 'line and its text': days.first - upper, 'end of the text and line': lower - days.last,
        'second line and its text': reversed.first - lower, 'end of the detail and text': last.first - reversed.last, 'text and button': button.top - last.last,
        'refund in the first line': refund.first - days.first, 'reversal in the first line': amount.first - reversed.first,
        'names, left': days.textLeft - box.left, 'refund, right': box.right - refund.textRight, 'reversal, right': box.right - amount.textRight,
      }, {
        'box and line': 16, 'line and its text': 22, 'end of the text and line': 22, 'second line and its text': 23, 'end of the detail and text': 50,
        'text and button': 28, 'refund in the first line': 0, 'reversal in the first line': 0, 'names, left': padding, 'refund, right': padding,
        'reversal, right': padding,
      });
    });
  });
}

/** In how many lines the heading has the date. */
function dateLines(question: Locator, date: string): Promise<number> {
  return question.getByRole('heading').evaluate((element, value) => {
    const texts = document.createTreeWalker(element, NodeFilter.SHOW_TEXT);
    const letters: [letter: string, node: Node, offset: number][] = [];
    while (texts.nextNode()) {
      Array.from(texts.currentNode.textContent!).forEach((letter, offset) => letters.push([letter.replace(/\s/, ' '), texts.currentNode, offset]));
    }
    // Several spaces of the source are one on the screen.
    const drawn = letters.filter(([letter], index) => letter !== ' ' || letters[index - 1]?.[0] !== ' ');
    const start = drawn.map(([letter]) => letter).join('').indexOf(value);
    if (start < 0) {
      return -1;
    }
    const tops = drawn.slice(start, start + value.length).filter(([letter]) => letter !== ' ').map(([, node, offset]) => {
      const range = document.createRange();
      range.setStart(node, offset);
      range.setEnd(node, offset + 1);
      return Math.round(range.getBoundingClientRect().top);
    });
    return new Set(tops).size;
  }, date);
}

test('S23_AC6 at 768 px with the text at 200% the question has the layout of a phone, and no amount is broken', async ({page}) => {
  await page.setViewportSize(TABLET);
  await doubleText(page);
  await openView(page, CHANGE_QUESTION);
  const {question, back, confirm} = new CancelForm(page).endorsement;
  await markTexts(question);
  await expect(texts(question, 'Before')).toHaveCount(2);
  const [name, before, oldValue, from, newValue] = await Promise.all(
    ['Insured value', 'Before', '€300,000.00', 'From 24 Jun 2027', '€600,000.00'].map((value) => place(text(question, value))));
  expect(before.first).toBeGreaterThan(name.last);
  expect(oldValue.first).toBeGreaterThan(before.first);
  expect(newValue.first).toBeGreaterThan(from.first);
  expect(Math.abs(oldValue.textLeft - before.textLeft)).toBeLessThanOrEqual(NEAR);
  expect(Math.abs(newValue.textLeft - from.textLeft)).toBeLessThanOrEqual(NEAR);
  for (const amount of ['€376.96', '€300,000.00', '€600,000.00', '€630.00', '€1,386.00']) {
    expect((await place(text(question, amount))).lines, amount).toBe(1);
  }
  const [above, below] = [await place(back), await place(confirm)];
  expect(below.top).toBeGreaterThan(above.bottom);
  expect(Math.abs(above.left - below.left) + Math.abs(above.right - below.right)).toBeLessThanOrEqual(1);
});
