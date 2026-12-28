import {expect, type Locator, type Page} from '@playwright/test';
import {randomUUID} from 'node:crypto';
import {test} from '../login/login';
import {
  ENDORSE_PREVIEW_API, ENDORSED, ENDORSEMENT_PREVIEW, EndorseForm, isEndorse, isEndorsePreview, issuePolicy, withETag,
} from '../policies/endorsements';
import {POLICY} from '../policies/policies';
import {expectFigure, IN_FORCE, scheduledFrom} from '../policies/summary';
import {day, detail, json, problem, QuoteForm, REFERENCE_DATA} from '../quotes/quotes';
import {measure} from './measure';
import {doubleText, settled, SIZES} from './pages';
import {COLOUR, look} from './theme';

const HINT = 'From 10,000.00 to 2,000,000.00 euros';
const WRONG_AMOUNT = 'Write at most 9 digits before the point and 2 after it. For example 600,000.00.';
const WRONG_FORMAT = 'This value does not have the right format.';
const NO_SERVICE = problem(503, 'SERVICE_UNAVAILABLE');
const rejected = (...fields: string[]) =>
  problem(400, 'VALIDATION_FAILED', {}, Object.fromEntries(fields.map((field) => [field, 'INVALID_FORMAT'])));

type Answer = ReturnType<typeof json> | ReturnType<typeof problem>;

/** One of the two forms, with an API that the test answers in the browser. `sent` has the amount of each request. */
type AmountForm = {
  page: Page;
  field: Locator;
  /** A date, right after the amount with the Tab key. */
  date: Locator;
  dateName: string;
  send: Locator;
  sent: string[];
  answer: (answer: Answer) => void;
  /** From the error that the page shows to the field, as an agent does it. */
  goToError: () => Promise<void>;
};

async function answerWith(page: Page, api: string): Promise<Pick<AmountForm, 'sent' | 'answer'>> {
  const sent: string[] = [];
  let now: Answer = NO_SERVICE;
  await page.route('**/api/v1/reference-data', (route) => route.fulfill(json(REFERENCE_DATA)));
  await page.route(api, (route) => {
    sent.push(route.request().postDataJSON().insuredValue);
    return route.fulfill(now);
  });
  return {sent, answer: (answer) => (now = answer)};
}

const FORMS: {name: string; label: string; open: (page: Page) => Promise<AmountForm>}[] = [
  {
    name: 'new quote', label: 'Insured value',
    open: async (page) => {
      const answers = await answerWith(page, '**/api/v1/quotes');
      const form = new QuoteForm(page);
      await form.open();
      return {
        page, field: form.value, date: form.startDate, dateName: 'startDate', send: form.create, ...answers,
        // The box with the errors has the focus.
        goToError: () => page.getByRole('main').getByRole('link', {name: 'Insured value', exact: true}).click(),
      };
    },
  },
  {
    name: 'endorse policy', label: 'New insured value',
    open: async (page) => {
      const form = new EndorseForm(page);
      await form.answerPreview(() => NO_SERVICE);
      await form.openMocked();
      const answers = await answerWith(page, ENDORSE_PREVIEW_API);
      // The field has the focus already.
      return {page, field: form.value, date: form.date, dateName: 'effectiveDate', send: form.endorse, ...answers, goToError: async () => {}};
    },
  },
];

/** Replaces what the field has, with real keys. */
async function type(field: Locator, text: string): Promise<void> {
  await field.click();
  await field.press('ControlOrMeta+A');
  await field.press('Delete');
  await expect(field).toHaveValue('');
  await field.pressSequentially(text);
}

async function leave(field: Locator): Promise<void> {
  await field.press('Tab');
  await expect(field).not.toBeFocused();
}

/** The next request has this amount. */
async function expectSent(form: AmountForm, amount: string, send = () => form.send.click()): Promise<void> {
  const before = form.sent.length;
  await send();
  await expect.poll(() => form.sent.slice(before)).toEqual([amount]);
  await expect(form.send).toBeEnabled();
}

/** Where the cursor is, or the text that is selected. */
const selection = (field: Locator): Promise<{cursor: number} | {selected: string}> => field.evaluate((element) => {
  const {value, selectionStart, selectionEnd} = element as HTMLInputElement;
  return selectionStart === selectionEnd ? {cursor: selectionStart!} : {selected: value.slice(selectionStart!, selectionEnd!)};
});

/** The place in the window right after the first `count` characters that the field shows. */
function after(field: Locator, count: number): Promise<{x: number; y: number}> {
  return field.evaluate((element, end) => {
    const context = new OffscreenCanvas(1, 1).getContext('2d')!;
    const {font, paddingLeft, borderLeftWidth} = getComputedStyle(element);
    context.font = font;
    const {left, top, height} = element.getBoundingClientRect();
    const width = context.measureText((element as HTMLInputElement).value.slice(0, end)).width;
    return {x: left + parseFloat(borderLeftWidth) + parseFloat(paddingLeft) + width, y: top + height / 2};
  }, count);
}

async function clickAfter(field: Locator, count: number): Promise<void> {
  await field.scrollIntoViewIfNeeded();
  const {x, y} = await after(field, count);
  await field.page().mouse.click(x, y);
  await expect(field).toBeFocused();
}

/** The field with its label, its hint and its error. */
const around = (field: Locator): Locator => field.locator('xpath=ancestor::*[.//text()[contains(., "euros")]][1]');

/** The pixels of the text that the field cannot show. */
const cutText = (field: Locator): Promise<number> => field.evaluate((element) => element.scrollWidth - element.clientWidth);

for (const {name, label, open} of FORMS) {
  test(`S39_AC1 ${name}: a euro sign before the amount, which nobody can edit, and the hint says euros`, async ({page}) => {
    const {field} = await open(page);
    await expect(field).toHaveAccessibleName(label);
    await expect(field).toHaveAccessibleDescription(HINT);
    const all = around(field);
    await expect(all.getByText(HINT, {exact: true})).toBeVisible();
    const sign = all.getByText('€', {exact: true});
    await expect(sign).toHaveCount(1);
    await expect(sign).toBeVisible();

    const [mark, amount, border] = [await look(sign), await look(field), await look(field.locator('xpath=ancestor::mat-form-field'))];
    // As in NewQuote.png.
    expect({left: mark.x - border.x, gap: amount.x - mark.right, colour: mark.colour, fontSize: mark.fontSize})
      .toEqual({left: expect.closeTo(16, 0), gap: expect.closeTo(8, 0), colour: COLOUR.secondary, fontSize: 16});
    expect(mark.y).toBeGreaterThan(border.y);
    expect(mark.bottom).toBeLessThan(border.bottom);

    // What a screen reader gets has the hint, and not the sign.
    const heard = await all.ariaSnapshot();
    expect(heard).toContain(HINT);
    expect(heard).not.toContain('€');

    await type(field, '600000');
    await field.press('ControlOrMeta+A');
    await field.press('Delete');
    await field.press('Backspace');
    await expect(field).toHaveValue('');
    await expect(sign).toBeVisible();
  });

  for (const size of SIZES) {
    for (const text of [100, 200]) {
      test(`S39_AC1 S39_AC4 ${name}, ${size.width} px, text at ${text}%: the largest amount and the message of a wrong one are whole`, async ({page}) => {
        test.slow();
        await page.setViewportSize(size);
        if (text === 200) {
          await doubleText(page);
        }
        const form = await open(page);
        await type(form.field, '2000000');
        await leave(form.field);
        await expect(form.field).toHaveValue('2,000,000.00');
        expect(await cutText(form.field), 'pixels of the amount that are cut').toBe(0);

        form.answer(rejected('insuredValue'));
        await form.send.click();
        await expect(page.getByText(WRONG_AMOUNT, {exact: true})).toBeVisible();
        await settled(page);
        expect(await measure(page)).toEqual({sideways: 0, hidden: [], overlaps: [], scrolled: []});

        // A longer text does not fit, and this sees it.
        await type(form.field, '2,000,000.00'.repeat(10));
        expect(await cutText(form.field)).toBeGreaterThan(0);
      });
    }
  }

  test(`S39_AC2 ${name}: on leaving the amount has its format, on returning only its digits, and nothing changes while typing`, async ({page}) => {
    const {field} = await open(page);
    for (const [typed, shown, plain] of [
      ['600000', '600,000.00', '600000.00'],
      ['12312312312', '12,312,312,312.00', '12312312312.00'],
      ['600000.5', '600,000.50', '600000.50'],
      ['999.99', '999.99', '999.99'],
    ]) {
      await type(field, '');
      for (let count = 1; count <= typed.length; count++) {
        await page.keyboard.type(typed[count - 1]);
        await expect(field).toHaveValue(typed.slice(0, count));
      }
      await leave(field);
      await expect(field).toHaveValue(shown);
      await page.keyboard.press('Shift+Tab');
      await expect(field).toBeFocused();
      await expect(field).toHaveValue(plain);
      await leave(field);
      await expect(field).toHaveValue(shown);
    }
  });

  test(`S39_AC2 ${name}: another window is not leaving, so the agent goes on with the same text at the same place`, async ({page}) => {
    const {field} = await open(page);
    await type(field, '600');
    await field.press('ArrowLeft');
    // What the browser sends when only its window loses the focus: the field stays the active element.
    const otherWindow = () => field.evaluate((element) => {
      const send = (target: EventTarget, name: string, bubbles = false) => target.dispatchEvent(new FocusEvent(name, {bubbles}));
      send(element, 'blur');
      send(element, 'focusout', true);
      send(window, 'blur');
      return document.activeElement === element;
    });
    const back = () => field.evaluate((element) => {
      const send = (target: EventTarget, name: string, bubbles = false) => target.dispatchEvent(new FocusEvent(name, {bubbles}));
      send(window, 'focus');
      send(element, 'focus');
      send(element, 'focusin', true);
    });
    expect(await otherWindow(), 'the field is still the active element').toBe(true);
    await expect(field).toHaveValue('600');
    await back();
    await expect(field).toHaveValue('600');
    expect(await selection(field)).toEqual({cursor: 2});
    await page.keyboard.type('5');
    await expect(field).toHaveValue('6050');

    // The opposite: another field of the page is leaving.
    await leave(field);
    await expect(field).toHaveValue('6,050.00');

    // Commas that the agent typed are not the ones of the page, so they stay too.
    for (const text of ['600,000', '600,000.00']) {
      await type(field, text);
      expect(await otherWindow()).toBe(true);
      await expect(field).toHaveValue(text);
      await back();
      await page.keyboard.press('ArrowLeft');
      await expect(field).toHaveValue(text);
      expect(await selection(field)).toEqual({cursor: text.length - 1});
    }
  });

  test(`S39_AC2 S39_AC3 ${name}: an amount that the browser fills by itself gets its format and is sent`, async ({page}) => {
    const form = await open(page);
    await form.date.focus();
    await form.field.evaluate((element) => {
      (element as HTMLInputElement).value = '600000';
      element.dispatchEvent(new Event('input', {bubbles: true}));
      element.dispatchEvent(new Event('change', {bubbles: true}));
    });
    await expect(form.field).toHaveValue('600,000.00');
    await expectSent(form, '600000.00');
  });

  test(`S39_AC3 S31_AC5 ${name}: the format that the page shows is accepted, typed or pasted`, async ({page}) => {
    const form = await open(page);
    for (const [text, shown, sent] of [
      ['600,000', '600,000.00', '600000.00'],
      ['600,000.00', '600,000.00', '600000.00'],
      ['€600,000.00', '600,000.00', '600000.00'],
      ['€600000', '600,000.00', '600000.00'],
      ['€ 600,000.00', '600,000.00', '600000.00'],
      ['600,000.00 €', '600,000.00', '600000.00'],
      ['1,234,567.8', '1,234,567.80', '1234567.80'],
      // Not corrected: the API takes it as it was typed.
      ['0600000', '0600000', '0600000'],
      ['  600000 ', '600,000.00', '600000.00'],
      // The spaces that cannot break a line, the wide one and the narrow one.
      ['\u00a0600,000.00\u202f', '600,000.00', '600000.00'],
    ]) {
      await type(form.field, text);
      await expect(form.field, text).toHaveValue(text);
      await leave(form.field);
      await expect(form.field, text).toHaveValue(shown);
      await expectSent(form, sent);
    }

    await type(form.field, '');
    await page.keyboard.insertText('€1,250,000.00');
    await expect(form.field).toHaveValue('€1,250,000.00');
    await leave(form.field);
    await expect(form.field).toHaveValue('1,250,000.00');
    await expectSent(form, '1250000.00');
  });

  test(`S39_AC3 ${name}: Enter sends the amount without leaving the field`, async ({page}) => {
    const form = await open(page);
    for (const text of ['600000', '€600,000']) {
      await type(form.field, text);
      await expectSent(form, '600000.00', () => form.field.press('Enter'));
    }
  });

  test(`S39_AC4 S31_AC5 ${name}: what is not clearly an amount stays and is sent as it was typed, with its message`, async ({page}) => {
    const form = await open(page);
    form.answer(rejected('insuredValue'));
    for (const text of ['600.000,00', '600000,00', '600 000', '60,0000', '1,23', '10.000', '600000.123', '-600000', '600000.', '1e6', '€',
      ' 10.000 ', '6000,000', '1,23,456', ',600', '600,000,00', '€€600000', '€600,000.00 €', '600,000.123']) {
      await type(form.field, text);
      await expect(page.getByText(WRONG_AMOUNT, {exact: true}), text).toHaveCount(0);
      await leave(form.field);
      await expect(form.field, text).toHaveValue(text);
      await expectSent(form, text);
      await expect(page.getByText(WRONG_AMOUNT, {exact: true}), text).toBeVisible();
      await expect(form.field).toHaveAccessibleDescription(`${HINT} ${WRONG_AMOUNT}`);
      await form.goToError();
      await expect(form.field).toBeFocused();
      await expect(form.field, text).toHaveValue(text);
    }
    // The opposite: an amount does change.
    await type(form.field, '600,000');
    await leave(form.field);
    await expect(form.field).toHaveValue('600,000.00');
  });

  test(`S39_AC4 ${name}: a date with a wrong format keeps the general message, and so does an amount that is missing`, async ({page}) => {
    const form = await open(page);
    form.answer(rejected('insuredValue', form.dateName));
    await form.send.click();
    await expect(form.field).toHaveAccessibleDescription(`${HINT} ${WRONG_AMOUNT}`);
    await expect(form.date).toHaveAccessibleDescription(new RegExp(`\\(Europe/Madrid\\) ${WRONG_FORMAT.replaceAll('.', '\\.')}$`));

    form.answer(problem(400, 'VALIDATION_FAILED', {}, {insuredValue: 'REQUIRED'}));
    await form.send.click();
    await expect(form.field).toHaveAccessibleDescription(`${HINT} This field is required.`);
  });

  test(`S39_AC5 ${name}: after an error the amount is there with its format, and the error stays until something is typed`, async ({page}) => {
    const form = await open(page);
    form.answer(problem(422, 'INSURED_VALUE_OUT_OF_RANGE', {min: '10000.00', max: '2000000.00'}, {insuredValue: 'OUT_OF_RANGE'}));
    // Next to the field: the alert of the policy page has the same text.
    const error = around(form.field).getByText('The insured value must be from €10,000.00 to €2,000,000.00.', {exact: true});
    await type(form.field, '9999.99');
    await expectSent(form, '9999.99');
    await expect(error).toBeVisible();
    await form.goToError();
    await expect(form.field).toBeFocused();
    await expect(form.field).toHaveValue('9999.99');
    await leave(form.field);
    await expect(form.field).toHaveValue('9,999.99');
    await page.keyboard.press('Shift+Tab');
    await expect(form.field).toHaveValue('9999.99');
    await expect(error).toBeVisible();
    await expect(form.field).toHaveAttribute('aria-invalid', 'true');

    await form.field.press('End');
    await page.keyboard.type('9');
    await expect(error).toHaveCount(0);
    await expect(form.field).not.toHaveAttribute('aria-invalid', 'true');
  });

  test(`S39_AC5 ${name}: after Enter and an error the text stays as it was typed, until leaving`, async ({page}) => {
    for (const text of ['600000', '600,000.00']) {
      // A new page, so that the error of the text before is not taken for the one of this text.
      const form = await open(page);
      await type(form.field, text);
      await expectSent(form, '600000.00', () => form.field.press('Enter'));
      await expect(page.getByRole('alert')).toBeVisible();
      await expect(form.field).toBeFocused();
      await expect(form.field).toHaveValue(text);
      await leave(form.field);
      await expect(form.field).toHaveValue('600,000.00');
    }
  });

  test(`S39_AC6 ${name}: a click puts the cursor at the same digit`, async ({page}) => {
    const {field} = await open(page);
    await type(field, '1234567.89');
    for (const [before, cursor] of [['', 0], ['1', 1], ['1,234', 4], ['1,234,5', 5], ['1,234,567.8', 9], ['1,234,567.89', 10]] as const) {
      await leave(field);
      await expect(field).toHaveValue('1,234,567.89');
      await clickAfter(field, before.length);
      await expect(field).toHaveValue('1234567.89');
      expect(await selection(field), `a click after "${before}"`).toEqual({cursor});
    }

    await type(field, '600000');
    await leave(field);
    await clickAfter(field, 1);
    await expect(field).toHaveValue('600000.00');
    await page.keyboard.type('5');
    await expect(field).toHaveValue('6500000.00');
    expect(await selection(field)).toEqual({cursor: 2});
  });

  test(`S39_AC6 ${name}: the Tab key selects the whole amount, and typing replaces it`, async ({page}) => {
    const form = await open(page);
    await type(form.field, '600000');
    for (const [away, back] of [['Tab', 'Shift+Tab'], ['Shift+Tab', 'Tab']]) {
      await page.keyboard.press(away);
      await expect(form.field).toHaveValue('600,000.00');
      await page.keyboard.press(back);
      await expect(form.field).toHaveValue('600000.00');
      expect(await selection(form.field)).toEqual({selected: '600000.00'});
    }
    await page.keyboard.type('700000');
    await expect(form.field).toHaveValue('700000');
    await expectSent(form, '700000.00');
  });

  test(`S39_AC6 ${name}: a selection with the mouse stays at the same digits`, async ({page}) => {
    const {field} = await open(page);
    await type(field, '1234567.89');
    await leave(field);
    await expect(field).toHaveValue('1,234,567.89');
    const digits = await after(field, 3);
    await page.mouse.dblclick(digits.x, digits.y);
    await expect(field).toHaveValue('1234567.89');
    expect(await selection(field), 'a double click').toEqual({selected: '1234567.89'});

    // From after `1,234` to the end of the field.
    await leave(field);
    await expect(field).toHaveValue('1,234,567.89');
    const [from, to] = [await after(field, 5), await after(field, 12)];
    await page.mouse.move(from.x, from.y);
    await page.mouse.down();
    await page.mouse.move(to.x + 30, to.y, {steps: 5});
    await page.mouse.up();
    await expect(field).toHaveValue('1234567.89');
    expect(await selection(field), 'the mouse from the middle to the end').toEqual({selected: '567.89'});
    await page.keyboard.type('0');
    await expect(field).toHaveValue('12340');

    // Backwards, from after `1,234,567.` to after `1,2`. The text does not move under the pointer before the button is released.
    await type(field, '1234567.89');
    await leave(field);
    await expect(field).toHaveValue('1,234,567.89');
    const [end, start] = [await after(field, 10), await after(field, 3)];
    await page.mouse.move(end.x, end.y);
    await page.mouse.down();
    await page.mouse.move(start.x, start.y, {steps: 10});
    await page.mouse.up();
    await expect(field).toHaveValue('1234567.89');
    expect(await selection(field), 'the mouse backwards').toEqual({selected: '34567.'});
  });

  test(`S39_AC6 ${name}: only the digit that is replaced changes, and undo takes the last step back`, async ({page}) => {
    const {field} = await open(page);
    await type(field, '600000');
    for (let count = 0; count < 4; count++) {
      await field.press('ArrowLeft');
    }
    await field.press('Backspace');
    await expect(field).toHaveValue('60000');
    expect(await selection(field)).toEqual({cursor: 1});
    await field.press('ControlOrMeta+Z');
    await expect(field).toHaveValue('600000');
    await field.press('ArrowLeft');
    await field.press('Delete');
    await page.keyboard.type('7');
    await expect(field).toHaveValue('670000');
    expect(await selection(field)).toEqual({cursor: 2});
    await leave(field);
    await expect(field).toHaveValue('670,000.00');
  });
}

test('S46_AC1 new quote: on leaving, an amount with 200,000 digits has its groups of three within 5 seconds', async ({page}) => {
  // Longer than a page that needs 20 s, so that a failure says how long it took.
  test.setTimeout(120_000);
  const {field} = await FORMS[0].open(page);
  await field.click();
  // At once, as somebody who pastes it.
  await page.keyboard.insertText('1'.repeat(200_000));
  expect((await field.inputValue()).length, 'digits in the field, before leaving it').toBe(200_000);

  const start = Date.now();
  await leave(field);
  const shown = await field.inputValue();
  const seconds = (Date.now() - start) / 1000;
  // Not the texts themselves: a failure would print both. 200,000 digits are 2, and then 66,666 groups of three.
  expect(shown === `11${',111'.repeat(66_666)}.00`, `the groups of three, in a text of ${shown.length} characters`).toBe(true);
  expect(seconds, 'seconds until the field shows the groups').toBeLessThan(5);
});

test('S39_AC5 new quote: after an error the amount has its format at once, and the page loaded again is empty', async ({page}) => {
  const form = await FORMS[0].open(page);
  await type(form.field, '600000');
  await expectSent(form, '600000.00');
  await expect(page.getByRole('alert')).toBeVisible();
  await expect(form.field).toHaveValue('600,000.00');
  await page.reload();
  await expect(form.send).toBeEnabled();
  await expect(form.field).toHaveValue('');
});

test('S39_AC5 endorse policy: after Enter and an error of the amount, which keeps the focus, the text stays as it was typed', async ({page}) => {
  for (const text of ['9999.99', '9,999.99']) {
    // As above.
    const form = await FORMS[1].open(page);
    form.answer(problem(422, 'INSURED_VALUE_OUT_OF_RANGE', {min: '10000.00', max: '2000000.00'}, {insuredValue: 'OUT_OF_RANGE'}));
    await type(form.field, text);
    await expectSent(form, '9999.99', () => form.field.press('Enter'));
    await expect(form.field).toHaveAttribute('aria-invalid', 'true');
    await expect(form.field).toBeFocused();
    await expect(form.field).toHaveValue(text);
    await leave(form.field);
    await expect(form.field).toHaveValue('9,999.99');
  }
});

test('S39_AC5 endorse policy: the closed question and Reload policy keep the amount with its format, a saved change empties it', async ({page}) => {
  const form = new EndorseForm(page);
  const asked = await form.answerPreview((_, press) => (press === 2 ? problem(412, 'POLICY_CHANGED') : json(ENDORSEMENT_PREVIEW)));
  const sent = await form.answer(() => withETag(ENDORSED, '"1"'));
  await form.openMocked(() => withETag(POLICY, '"0"'));
  await type(form.value, '600000');
  await form.date.fill('2027-06-24');
  await form.reason.fill('New stock');

  await form.endorse.click();
  await expect(form.question).toBeVisible();
  await form.back.click();
  await expect(form.question).toHaveCount(0);
  await expect(form.value).toHaveValue('600,000.00');

  await form.endorse.click();
  await expect(form.alert).toBeVisible();
  await expect(form.value).toHaveValue('600,000.00');
  await form.reload.click();
  await expect(form.reload).toHaveCount(0);
  await expect(form.value).toHaveValue('600,000.00');

  await form.send();
  await expect(form.saved).toBeVisible();
  await expect(form.value).toHaveValue('');
  await expectFigure(page, scheduledFrom('2027-06-24'), '€1,386.00', '€600,000.00');
  expect(asked.map(({body}) => body['insuredValue'])).toEqual(['600000.00', '600000.00', '600000.00']);
  expect(sent.map(({body}) => body)).toEqual([{insuredValue: '600000.00', effectiveDate: '2027-06-24', reason: 'New stock'}]);

  await type(form.value, '700000');
  await leave(form.value);
  await expect(form.value).toHaveValue('700,000.00');
  await page.reload();
  await expect(form.endorse).toBeEnabled();
  await expect(form.value).toHaveValue('');
});

// With the real API.

/** What the agent types, what the field shows after leaving it, and what the API rejects. */
const WRONG = [
  ['12312312312', '12,312,312,312.00', '12312312312.00'], ['600.000,00', '600.000,00', '600.000,00'],
  ['600000.123', '600000.123', '600000.123'],
];
const INVALID = {code: 'VALIDATION_FAILED', errors: [expect.objectContaining({field: 'insuredValue', code: 'INVALID_FORMAT'})]};

test('S39_AC4 S39_AC5 new quote: the API rejects the wrong amounts, €600000 and 600,000.00, and takes what the page makes of them', async ({page, request}) => {
  const form = new QuoteForm(page);
  await form.open();
  await form.name.fill('Browser Amount Shop');
  await form.type.selectOption({label: 'Retail shop'});
  await form.startDate.fill(day(0));
  const isCreate = (other: {method(): string; url(): string}) =>
    other.method() === 'POST' && new URL(other.url()).pathname === '/api/v1/quotes';
  const create = async () => {
    const answer = page.waitForResponse((response) => isCreate(response.request()));
    await form.create.click();
    const response = await answer;
    return {status: response.status(), sent: response.request().postDataJSON().insuredValue};
  };
  for (const [text, shown, sent] of WRONG) {
    await type(form.value, text);
    expect(await create()).toEqual({status: 400, sent});
    await expect(form.value).toHaveAccessibleDescription(`${HINT} ${WRONG_AMOUNT}`);
    await expect(form.value).toHaveValue(shown);
  }

  for (const insuredValue of ['€600000', '600,000.00']) {
    const direct = await request.post('/api/v1/quotes', {
      data: {businessName: 'Browser Amount Shop', businessType: 'RETAIL_SHOP', insuredValue, startDate: day(0)},
    });
    expect(direct.status(), insuredValue).toBe(400);
    expect(await direct.json()).toMatchObject(INVALID);
  }

  await type(form.value, '€600,000.00');
  expect(await create()).toEqual({status: 201, sent: '600000.00'});
  await expect(detail(page, 'Insured value')).toHaveText('€600,000.00');
});

test('S39_AC4 S39_AC5 endorse policy: the API rejects the wrong amounts, €600000 and 600,000.00, and takes what the page makes of them', async ({page, request}) => {
  const id = await issuePolicy(request, 'Browser Amount Policy');
  const form = new EndorseForm(page);
  await form.open(id);
  await form.date.fill(day(0));
  await form.reason.fill('New stock');
  const review = async () => {
    const answer = page.waitForResponse((response) => isEndorsePreview(response.request()));
    await form.endorse.click();
    const response = await answer;
    return {status: response.status(), sent: response.request().postDataJSON().insuredValue};
  };
  for (const [text, shown, sent] of WRONG) {
    await type(form.value, text);
    expect(await review()).toEqual({status: 400, sent});
    await expect(form.value).toHaveAccessibleDescription(`${HINT} ${WRONG_AMOUNT}`);
    await expect(form.value).toBeFocused();
    await leave(form.value);
    await expect(form.value).toHaveValue(shown);
  }

  for (const path of ['endorsements/preview', 'endorsements']) {
    for (const insuredValue of ['€600000', '600,000.00']) {
      const direct = await request.post(`/api/v1/policies/${id}/${path}`, {
        headers: {'If-Match': '"0"', ...(path === 'endorsements' ? {'Idempotency-Key': randomUUID()} : {})},
        data: {insuredValue, effectiveDate: day(0), reason: 'New stock'},
      });
      expect(direct.status(), `${path} ${insuredValue}`).toBe(400);
      expect(await direct.json()).toMatchObject(INVALID);
    }
  }

  await type(form.value, '€600,000.00');
  expect(await review()).toEqual({status: 200, sent: '600000.00'});
  const saved = page.waitForResponse((response) => isEndorse(response.request()));
  await form.confirm.click();
  expect((await saved).request().postDataJSON()).toEqual({insuredValue: '600000.00', effectiveDate: day(0), reason: 'New stock'});
  await expect(form.saved).toBeVisible();
  await expectFigure(page, IN_FORCE, '€1,386.00', '€600,000.00');
  await expect(form.value).toHaveValue('');
});
