import {expect, type Locator, type Page} from '@playwright/test';
import {test} from '../login/login';
import {json, problem, QuoteForm, REFERENCE_DATA} from '../quotes/quotes';
import {COMPUTER, NEW_QUOTE, openView, PHONE} from './pages';
import {cardOf, look, markCards} from './theme';

const isQuotes = (url: URL) => url.pathname === '/api/v1/quotes';
const ORDER = ['businessName', 'businessType', 'insuredValue', 'startDate'];
const LABELS: Record<string, string> = {
  businessName: 'Business name', businessType: 'Business type', insuredValue: 'Insured value', startDate: 'Start date',
};

type Answer = ReturnType<typeof problem> | ReturnType<typeof json>;

/** Sends the form, with typed values, and the API answers in this order. */
async function sendWith(page: Page, ...answers: Answer[]): Promise<QuoteForm> {
  await page.route('**/api/v1/reference-data', (route) => route.fulfill(json(REFERENCE_DATA)));
  await page.route(isQuotes, (route) => route.fulfill(answers.length > 1 ? answers.shift()! : answers[0]));
  const form = new QuoteForm(page);
  await form.open();
  await form.fill('Alder Court Offices', 'Office', '5000', '2026-12-01');
  await form.create.click();
  return form;
}

const rejected = (...fields: string[]) =>
  problem(400, 'VALIDATION_FAILED', {}, Object.fromEntries(fields.map((field) => [field, 'INVALID_FORMAT'])));

const sentence = (page: Page, fields: number): Locator =>
  page.getByText(`Correct ${fields} field${fields === 1 ? '' : 's'} to create the quote.`, {exact: true});

/** The box has the focus and the sentence. */
async function expectBox(page: Page, fields: string[]): Promise<Locator> {
  await expect(sentence(page, fields.length)).toBeVisible();
  const box = page.locator(':focus').filter({has: sentence(page, fields.length)});
  await expect(box, 'the box has the focus').toHaveCount(1);
  await expect(box.getByRole('link')).toHaveText(fields.map((field) => LABELS[field]));
  return box;
}

test('S22_AC7 the box names each wrong field in the order of the form, above the form', async ({page}) => {
  // The API gives them in another order.
  const form = await sendWith(page, rejected('startDate', 'insuredValue'));
  const box = await expectBox(page, ['insuredValue', 'startDate']);
  await markCards(page);
  expect((await look(box)).bottom).toBeLessThanOrEqual((await look(cardOf(form.name))).y);
  await expect(box).toBeInViewport();
});

for (const count of [1, 4]) {
  test(`S22_AC7 the box counts ${count} of the 4 fields`, async ({page}) => {
    await sendWith(page, rejected(...ORDER.slice(-count)));
    await expectBox(page, ORDER.slice(-count));
  });
}

test('S22_AC7 the box is announced, and it is the only alert of the page', async ({page}) => {
  const form = await sendWith(page, rejected('insuredValue', 'startDate'));
  const box = await expectBox(page, ['insuredValue', 'startDate']);
  await expect(form.alert).toHaveCount(1);
  await expect(form.alert.or(form.alert.locator('*')).and(sentence(page, 2)).first()).toBeVisible();
  // The element with the focus is the alert, around it or in it.
  expect(await box.evaluate((element) => element.matches('[role=alert], [role=alert] *') || element.querySelector('[role=alert]') !== null))
    .toBe(true);
});

test('S22_AC7 the insured value has a euro sign, which is not in its name or its value', async ({page}) => {
  await openView(page, NEW_QUOTE);
  const form = new QuoteForm(page);
  await expect(form.value).toHaveAccessibleName('Insured value');
  await expect(form.value).toHaveValue('');
  const sign = form.value.locator('xpath=ancestor::*[.//text()[contains(., "€")]][1]').getByText(/^\s*€\s*$/);
  await expect(sign).toBeVisible();
  const [mark, field] = [await look(sign), await look(form.value)];
  expect(mark.x, 'at the start of the field').toBeLessThan(field.x + 40);
  expect(mark.y).toBeLessThan(field.bottom);
  expect(mark.bottom).toBeGreaterThan(field.y);
  await form.value.fill('300000.00');
  await expect(form.value).toHaveValue('300000.00');
  await expect(sign).toBeVisible();
});

test('S22_AC7 next to Create quote a link leads back to the quotes', async ({page}) => {
  await openView(page, NEW_QUOTE);
  const create = new QuoteForm(page).create;
  const back = page.getByRole('main').getByRole('link', {name: 'Back to quotes', exact: true});
  await expect(back).toHaveAttribute('href', '/quotes');
  const [link, button] = [await look(back), await look(create)];
  expect(link.y, 'in the row of the button').toBeLessThan(button.bottom);
  expect(link.bottom).toBeGreaterThan(button.y);
  await back.click();
  await expect(page.getByRole('heading', {name: 'Quotes', exact: true})).toBeVisible();
});

for (const how of ['a click', 'the keyboard']) {
  test(`S22_AC7 each link puts the focus in its field with ${how}, and nothing that was typed is lost`, async ({page}) => {
    const form = await sendWith(page, rejected(...ORDER));
    await expectBox(page, ORDER);
    const fields: Record<string, Locator> = {
      'Business name': form.name, 'Business type': form.type, 'Insured value': form.value, 'Start date': form.startDate,
    };
    for (const [name, field] of Object.entries(fields)) {
      const link = page.getByRole('main').getByRole('link', {name, exact: true});
      if (how === 'a click') {
        await link.click();
      } else {
        await link.press('Enter');
      }
      await expect(field, name).toBeFocused();
      await expect(field).toBeInViewport();
    }
    expect(new URL(page.url()).pathname).toBe('/quotes/new');
    await expect(form.name).toHaveValue('Alder Court Offices');
    await expect(form.value).toHaveValue('5,000.00');
    await expect(form.startDate).toHaveValue('2026-12-01');
  });
}

test('S22_AC7 a rule about one field is in the box, with its message next to the field', async ({page}) => {
  const form = await sendWith(page, problem(422, 'INSURED_VALUE_OUT_OF_RANGE', {min: '10000.00', max: '2000000.00'}, {insuredValue: 'OUT_OF_RANGE'}));
  await expectBox(page, ['insuredValue']);
  await expect(form.value).toHaveAttribute('aria-invalid', 'true');
  await expect(form.value).toHaveAccessibleDescription(/The insured value must be from €10,000\.00 to €2,000,000\.00\.$/);
  await expect(form.name).not.toHaveAttribute('aria-invalid', 'true');
});

test('S22_AC7 the next answer gives a new box with the focus, or none', async ({page}) => {
  const form = await sendWith(page, rejected('insuredValue', 'startDate'), rejected('startDate'), problem(503, 'SERVICE_UNAVAILABLE'));
  await expectBox(page, ['insuredValue', 'startDate']);
  await form.create.click();
  await expectBox(page, ['startDate']);
  await expect(sentence(page, 2)).toHaveCount(0);

  // An error without a field stays as it was: only the alert.
  await form.create.click();
  await expect(form.alert).toHaveText('The service is not available. Try again in a moment.');
  await expect(page.getByText(/^\s*Correct \d/)).toHaveCount(0);
  await expect(form.create).toBeEnabled();
});

test('S22_AC7 the form has two columns from 768 px and one below, and is centred', async ({page}) => {
  await openView(page, NEW_QUOTE);
  const form = new QuoteForm(page);
  const places = async () => {
    const [name, type, value, date] = await Promise.all([form.name, form.type, form.value, form.startDate].map(look));
    return {beside: type.x > name.right && date.x > value.right && Math.abs(type.y - name.y) < 4 && value.y > name.bottom,
      below: type.y > name.bottom && value.y > type.bottom && date.y > value.bottom && Math.abs(type.x - name.x) < 4};
  };
  for (const [width, beside] of [[COMPUTER.width, true], [768, true], [767, false], [PHONE.width, false]] as const) {
    await page.setViewportSize({width, height: 900});
    await expect.poll(places, `${width} px`).toEqual({beside, below: !beside});
    await markCards(page);
    const {x, right} = await look(cardOf(form.name));
    expect(Math.abs(x - (width - right)), `the same margin on both sides, ${width} px`).toBeLessThanOrEqual(1);
  }
});
