import {readdirSync, readFileSync} from 'node:fs';
import {join} from 'node:path';
import {expect, type Locator, type Page} from '@playwright/test';
import {test} from '../login/login';
import {CancelForm} from '../policies/cancellations';
import {movementsTable, versionsTable} from '../policies/history';
import {issueButton} from '../policies/policies';
import {QuoteForm} from '../quotes/quotes';
import {ReviewForm, reviewHeading} from '../quotes/review';
import {
  COMPUTER, doubleText, grid, LIST_OF_QUOTES, LISTS, NEW_QUOTE, NEW_QUOTE_WITH_ERRORS, openView, PHONE, POLICY_SCHEDULED, QUOTE_ISSUED,
  QUOTE_READY, QUOTE_WAITING, SEARCH, settled, type View,
} from './pages';
import {cardOf, COLOUR, expectLook, look, markCards, outline} from './theme';

const APP = join(__dirname, '../../../../src/frontend/src/app');
const main = (page: Page) => page.getByRole('main');
const title = (page: Page) => page.getByRole('heading', {level: 1});
const CARD = {background: COLOUR.white, borderColour: COLOUR.card, borderWidth: 1, radius: 12};

async function open(page: Page, view: View): Promise<void> {
  await openView(page, view);
  await markCards(page);
}

/** The space between the edge of a card and its content, without the border. */
const padding = async (card: Locator, content: Locator) => (await look(content)).x - (await look(card)).x - 1;

for (const size of [COMPUTER, PHONE]) {
  const phone = size === PHONE;
  const [left, right] = phone ? [16, 344] : [64, 1216];

  test.describe(`${size.width} px`, () => {
    test.use({viewport: size});

    test('S22_AC9 page, titles, texts and margins', async ({page}) => {
      for (const view of [SEARCH, LIST_OF_QUOTES, QUOTE_READY, POLICY_SCHEDULED, NEW_QUOTE]) {
        await open(page, view);
        await expectLook(title(page), {
          background: COLOUR.page, colour: COLOUR.text, fontSize: phone ? 30 : 32, bold: true, x: !phone && view === NEW_QUOTE ? 224 : left,
        }, `title of the ${view.name}`);
      }
      for (const [view, names] of [[QUOTE_READY, ['Issue policy']],
        [POLICY_SCHEDULED, ['Versions', 'Premium movements', 'Endorse policy', 'Cancel policy']]] as const) {
        await open(page, view);
        for (const name of names) {
          await expectLook(page.getByRole('heading', {name, exact: true, level: 2}), {colour: COLOUR.text, fontSize: 20, bold: true}, name);
        }
        await expectLook(page.getByRole('term').first(), {colour: COLOUR.secondary}, 'secondary text');
      }
      await open(page, NEW_QUOTE);
      await expectLook(page.getByText('Today or up to 60 days ahead (Europe/Madrid)'), {colour: COLOUR.secondary}, 'hint');
    });

    test('S22_AC9 cards of a quote', async ({page}) => {
      for (const [view, name] of [[QUOTE_READY, 'Issue policy'], [QUOTE_WAITING, 'Review'], [QUOTE_ISSUED, 'Policy']] as const) {
        await open(page, view);
        const label = page.getByRole('term').first();
        const heading = page.getByRole('heading', {name, exact: true, level: 2});
        await expectLook(cardOf(label), {...CARD, x: left}, 'summary');
        await expectLook(cardOf(heading), {...CARD, right}, name);
        expect(await padding(cardOf(label), label), 'summary').toBeCloseTo(24, 0);
        expect(await padding(cardOf(heading), heading), name).toBeCloseTo(24, 0);
      }
    });

    test('S22_AC9 cards of a policy and of the lists', async ({page}) => {
      await open(page, POLICY_SCHEDULED);
      const heading = (name: string) => page.getByRole('heading', {name, exact: true, level: 2});
      const cards = [page.getByRole('term').first(), ...['Versions', 'Premium movements', 'Endorse policy', 'Cancel policy'].map(heading)].map(cardOf);
      for (const [index, card] of cards.entries()) {
        await expectLook(card, CARD, `card ${index + 1}`);
      }
      const places = await Promise.all(cards.map(look));
      const [summary, versions, movements, endorse, cancel] = places;
      expect(Math.min(...places.map(({x}) => x))).toBeCloseTo(left, 0);
      expect(Math.max(...places.map((place) => place.right))).toBeCloseTo(right, 0);
      for (const [name, gap] of Object.entries({
        'summary and versions': versions.y - summary.bottom, 'versions and movements': movements.y - versions.bottom,
        'both forms': cancel.y - endorse.bottom,
        'tables and forms': phone ? endorse.y - movements.bottom : endorse.x - versions.right,
      })) {
        expect(gap, `space between ${name}`).toBeCloseTo(20, 0);
      }
      for (const name of ['Endorse policy', 'Cancel policy']) {
        expect(await padding(cardOf(heading(name)), heading(name)), name).toBeCloseTo(20, 0);
      }

      for (const view of [SEARCH, LIST_OF_QUOTES]) {
        await open(page, view);
        const filters = cardOf(main(page).getByRole('combobox', {name: 'Status', exact: true}));
        await expectLook(filters, {...CARD, x: left, right}, `filters of the ${view.name}`);
        // The box of the grid has the border, and it is a card too.
        const list = await look(grid(page));
        expect(list.x, view.name).toBeGreaterThanOrEqual(left - 0.5);
        expect(list.x, view.name).toBeLessThanOrEqual(left + 1.5);
      }
    });

    test('S22_AC9 the form of a new quote', async ({page}) => {
      await open(page, NEW_QUOTE);
      const form = new QuoteForm(page);
      await expectLook(cardOf(form.name), {...CARD, x: phone ? 16 : 224, right: phone ? 344 : 1056}, 'form');
      const label = page.locator('label').filter({hasText: 'Business name'});
      expect(await padding(cardOf(form.name), label)).toBeCloseTo(24, 0);
      // In the picture, next to the button.
      await expect(main(page).getByRole('link', {name: 'Back to quotes', exact: true})).toHaveAttribute('href', '/quotes');
    });

    test('S22_AC9 the premiums', async ({page}) => {
      await open(page, QUOTE_READY);
      await expectLook(main(page).locator('dl').getByText('€1,050.00', {exact: true}).first(), {fontSize: 44, bold: true}, 'premium of a quote');
      await open(page, POLICY_SCHEDULED);
      const premium = (text: string) => main(page).locator('dl').getByText(text, {exact: true});
      await expectLook(premium('€630.00'), {fontSize: 40, bold: true}, 'premium in force');
      await expectLook(premium('€1,386.00'), {fontSize: 28, bold: false}, 'scheduled premium');
    });

    test('S22_AC9 the buttons', async ({page}) => {
      const pill = async (button: Locator, name: string) => {
        const {radius, height} = await look(button);
        expect(height, name).toBeGreaterThanOrEqual(44);
        expect(radius, `${name}: the ends are round`).toBeGreaterThanOrEqual(height / 2);
      };
      const isMain = async (button: Locator, name: string) => {
        await expectLook(button, {background: COLOUR.main, colour: COLOUR.white}, name);
        await pill(button, name);
      };
      const isDanger = async (button: Locator, name: string) => {
        await expectLook(button, {background: COLOUR.white, colour: COLOUR.danger, borderColour: COLOUR.danger, borderWidth: 1}, name);
        await pill(button, name);
      };
      const newQuote = main(page).getByRole('link', {name: 'New quote', exact: true});
      await open(page, LIST_OF_QUOTES);
      await isMain(newQuote, 'New quote in the quotes');
      await open(page, SEARCH);
      await expectLook(newQuote, {background: COLOUR.white, colour: COLOUR.main, borderColour: COLOUR.card, borderWidth: 1}, 'New quote in the policies');
      await pill(newQuote, 'New quote in the policies');
      await pill(page.getByRole('button', {name: 'Next', exact: true}), 'Next');
      await open(page, NEW_QUOTE);
      await isMain(new QuoteForm(page).create, 'Create quote');
      await open(page, QUOTE_READY);
      await isMain(issueButton(page), 'Issue policy');
      await open(page, QUOTE_ISSUED);
      await isMain(main(page).getByRole('link', {name: 'Open policy', exact: true}), 'Open policy');
      await open(page, QUOTE_WAITING);
      await expect(reviewHeading(page)).toBeVisible();
      await isMain(new ReviewForm(page).approve, 'Approve');
      await isDanger(new ReviewForm(page).reject, 'Reject');
      await open(page, POLICY_SCHEDULED);
      await isMain(new CancelForm(page).endorsement.endorse, 'Review change');
      await isDanger(new CancelForm(page).cancel, 'Review cancellation');
    });

    test('S22_AC9 the fields, also with an error', async ({page}) => {
      const expectFields = async (fields: Locator, expected: object) => {
        for (const field of await fields.all()) {
          await expect(field).toBeVisible();
          await expect.poll(async () => {
            const {widths, colours, radius} = await outline(field);
            return {widths, colours, radius};
          }, await field.getAttribute('id') ?? '').toEqual(expected);
          expect((await outline(field)).height).toBeGreaterThanOrEqual(48);
        }
      };
      const fields = main(page).locator('input, select, textarea');
      for (const [view, count] of [[SEARCH, 2], [LIST_OF_QUOTES, 1], [NEW_QUOTE, 4], [QUOTE_WAITING, 1], [POLICY_SCHEDULED, 5]] as const) {
        await open(page, view);
        await expect(fields).toHaveCount(count);
        await expectFields(fields, {widths: [1], colours: [COLOUR.field], radius: 6});
      }
      await open(page, NEW_QUOTE_WITH_ERRORS);
      await expectFields(fields, {widths: [2], colours: [COLOUR.danger], radius: 6});
    });

    test('S22_AC9 the header of each table', async ({page}) => {
      const expectHeadings = async (headings: Locator, name: string) => {
        await expect(headings.first()).toBeVisible();
        for (const heading of await headings.all()) {
          // The text can be in an element of its own inside the heading.
          const text = heading.getByText(/\S/).last().or(heading).last();
          await expectLook(text, {background: COLOUR.tableHeader, colour: COLOUR.secondary, fontSize: 14}, name);
        }
      };
      for (const list of LISTS) {
        await open(page, list.path === '/quotes' ? LIST_OF_QUOTES : SEARCH);
        await expectHeadings(grid(page).getByRole('columnheader'), list.heading);
      }
      await open(page, POLICY_SCHEDULED);
      await expectHeadings(versionsTable(page).getByRole('columnheader'), 'Versions');
      await expectHeadings(movementsTable(page).getByRole('columnheader'), 'Premium movements');
    });
  });
}

test('S22_AC9 the content has a maximum width, in the middle of a wide window', async ({page}) => {
  await page.setViewportSize({width: 2000, height: 900});
  await open(page, SEARCH);
  // 1,200 px with a margin of 24 px at each side.
  await expectLook(title(page), {x: 424}, 'title');
  await expectLook(cardOf(main(page).getByRole('combobox', {name: 'Status', exact: true})), {x: 424, right: 1576}, 'filters');
  await open(page, NEW_QUOTE);
  await expectLook(cardOf(new QuoteForm(page).name), {x: 584, right: 1416}, 'form');
});

test('S22_AC9 the sizes follow the size of the text', async ({page}) => {
  await doubleText(page);
  await page.setViewportSize({width: 2400, height: 1000});
  await open(page, QUOTE_READY);
  await expectLook(title(page), {fontSize: 64}, 'title');
  await expectLook(page.getByRole('heading', {name: 'Issue policy', exact: true, level: 2}), {fontSize: 40}, 'second title');
  await expectLook(main(page).locator('dl').getByText('€1,050.00', {exact: true}).first(), {fontSize: 88}, 'premium of a quote');
  expect((await look(issueButton(page))).height).toBeGreaterThanOrEqual(88);
  await open(page, POLICY_SCHEDULED);
  await expectLook(main(page).locator('dl').getByText('€630.00', {exact: true}), {fontSize: 80}, 'premium in force');
  await expectLook(main(page).locator('dl').getByText('€1,386.00', {exact: true}), {fontSize: 56}, 'scheduled premium');
  await settled(page);
});

test('S22_AC9 no component has a colour of its own', () => {
  const files = readdirSync(APP, {recursive: true, encoding: 'utf8'}).filter((file) => /\.(ts|css|html)$/.test(file) && !/\.spec\.ts$/.test(file));
  expect(files.length).toBeGreaterThan(30);
  const own = files.flatMap((file) => Array.from(
    readFileSync(join(APP, file), 'utf8').matchAll(/[:"'(,]\s*#(?:[0-9a-f]{8}|[0-9a-f]{6}|[0-9a-f]{3,4})\b|\b(?:rgba?|hsla?|hwb|lab|lch|oklab|oklch)\(/gi),
    ([colour]) => `${file}: ${colour}`));
  expect(own).toEqual([]);
});
