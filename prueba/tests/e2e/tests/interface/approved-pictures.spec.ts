import {expect, type Locator, type Page} from '@playwright/test';
import {test} from '../login/login';
import {column, movementsTable, versionsTable} from '../policies/history';
import {detail, titleName, titleStatus} from '../quotes/quotes';
import {COMPUTER, dataRows, grid, PHONE, settled, type View} from './pages';
import {openPicture, openPremiums, PICTURES, place, type Place} from './pictures';
import {cardOf, COLOUR, expectLook, look, outline, swipeLine} from './theme';

/*
 * The parts of the 14 pictures that `approved-measures.spec.ts` does not have. Each number was measured in the pixels of the picture, and
 * the ones that the table of measures of S22 gives are the same.
 *
 * Nothing here depends on the width or the height of a letter, so the system font of another computer gives the same numbers: a place
 * is the edge of a box, the start or the end of a text at its column, or the middle of a line.
 */

/** Pixels that a place may differ. The pictures have whole pixels, and S22 does not count up to 3 px as a difference. */
const NEAR = 3;

const main = (page: Page) => page.getByRole('main');
const heading = (page: Page, name: string) => page.getByRole('heading', {name, exact: true, level: 2});
const term = (page: Page, name: string) => page.getByRole('term').filter({hasText: new RegExp(`^\\s*${name}\\s*$`)});
const label = (page: Page, name: string) => main(page).locator('label').filter({hasText: new RegExp(`^\\s*${name}\\s*$`)});
const cell = (page: Page, row: number, text: string | RegExp) => dataRows(page).nth(row).getByRole('gridcell').getByText(text, {exact: true});
/** The label of a status: the element with the border. */
const status = (text: Locator) => text.locator('xpath=ancestor-or-self::*[contains(concat(" ", @class, " "), " status ")][1]').or(text).first();

/** Says every difference of a page at once. */
function expectNear(found: Record<string, number>, expected: Record<string, number>, by = NEAR): void {
  const far = Object.entries(expected).filter(([name, value]) => !(Math.abs(found[name] - value) <= by))
    .map(([name, value]) => `${name}: ${found[name]} px, in the picture ${value} px`);
  expect(Object.keys(found)).toEqual(Object.keys(expected));
  expect.soft(far).toEqual([]);
}

/** From the bottom or last line of one part to the top or first line of the next. */
type Side = 'top' | 'first' | 'last' | 'bottom';
type Space = [name: string, from: Locator, side: Side, to: Locator, end: Side, px: number];

async function expectSpaces(spaces: Space[]): Promise<void> {
  const found: Record<string, number> = {};
  for (const [name, from, side, to, end] of spaces) {
    found[name] = Math.round(((await place(to))[end] - (await place(from))[side]) * 10) / 10;
  }
  expectNear(found, Object.fromEntries(spaces.map(([name, , , , , px]) => [name, px])));
}

for (const size of [COMPUTER, PHONE]) {
  const phone = size === PHONE;

  test.describe(`${size.width} px`, () => {
    test.use({viewport: size});

    test('S22_AC9 a status label is 27 px high, or 25 px in the quotes of a phone, with 10 px at each side', async ({page}) => {
      const looks: Record<string, Place> = {};
      for (const [view, text] of [['review', 'Waiting for review'], ['ready', 'Ready'], ['issued', 'Issued'], ['policy', 'Active']] as const) {
        await openPicture(page, PICTURES[view]);
        looks[`title, ${text}`] = await place(status(titleStatus(page)));
      }
      for (const text of ['In force', 'Scheduled']) {
        looks[`Versions, ${text}`] = await place(status(versionsTable(page).getByText(text, {exact: true})));
      }
      await openPicture(page, PICTURES.policies);
      for (const [row, text] of [[0, 'Active'], [2, 'Cancelled'], [6, 'Expired']] as const) {
        looks[`Policies, ${text}`] = await place(status(cell(page, row, text)));
      }
      await openPicture(page, PICTURES.quotes);
      for (const [row, text] of [[0, 'Waiting for review'], [1, 'Issued'], [3, 'Ready'], [4, 'Rejected'], [5, 'Expired']] as const) {
        looks[`Quotes, ${text}`] = await place(status(cell(page, row, text)));
      }
      const far = Object.entries(looks).flatMap(([name, {height, lines, paddings, radius}]) => {
        // On a phone `Waiting for review` has two lines in the list of quotes, and 44 px.
        const [low, high] = phone && name.startsWith('Quotes, ') ? [25 + (lines - 1) * 19 - 1, 25 + (lines - 1) * 19 + 1]
          : [27 + (lines - 1) * 18 - 1, 27 + (lines - 1) * 21 + 1];
        return [
          ...(height < low || height > high ? [`${name}: ${height} px high`] : []),
          ...(paddings.some((padding) => Math.abs(padding - 10) > 1) ? [`${name}: ${paddings.join(' and ')} px at the sides`] : []),
          ...(lines === 1 && radius < height / 2 - 1 ? [`${name}: the ends are not round, ${radius} px`] : []),
        ];
      });
      expect(far).toEqual([]);
    });

    test('S22_AC9 the digits of an amount in a list, a table and a premium have one width', async ({page}) => {
      const amounts: Record<string, Locator> = {};
      const other: string[] = [];
      const check = async () => {
        for (const [name, amount] of Object.entries(amounts)) {
          if (!(await place(amount)).tabular) {
            other.push(name);
          }
          delete amounts[name];
        }
      };
      await openPicture(page, PICTURES.quotes);
      amounts['Annual premium in the list'] = cell(page, 0, '€1,584.00');
      amounts['Insured value in the list'] = cell(page, 0, '€1,200,000.00');
      await check();
      await openPicture(page, PICTURES.review);
      amounts['premium of a quote'] = detail(page, 'Annual premium');
      await check();
      await openPicture(page, PICTURES.policy);
      amounts['premium in force'] = detail(page, 'Annual premium in force today');
      amounts['scheduled premium'] = detail(page, 'Scheduled from 1 Feb 2027');
      amounts['Annual premium of a version'] = (await column(versionsTable(page), 'Annual premium')).first();
      amounts['Insured value of a version'] = (await column(versionsTable(page), 'Insured value')).first();
      amounts['Amount of a movement'] = (await column(movementsTable(page), 'Amount')).first();
      await check();
      expect(other).toEqual([]);
    });

    test('S22_AC9 the letters of each title are 0.01em closer', async ({page}) => {
      const found: Record<string, number> = {};
      for (const [name, view] of Object.entries(PICTURES)) {
        await openPicture(page, view);
        found[name] = (await place(page.getByRole('heading', {level: 1}))).letterSpacing;
      }
      const closer = phone ? -0.3 : -0.32;
      expect(found).toEqual(Object.fromEntries(Object.keys(PICTURES).map((name) => [name, expect.closeTo(closer, 3)])));
    });

    test('S22_AC9 23 px from the edge of a button to its text', async ({page}) => {
      const found: Record<string, number[]> = {};
      for (const [view, names] of [
        ['policies', ['New quote', 'Previous', 'Next']], ['quotes', ['New quote', 'Previous', 'Next']], ['newQuote', ['Create quote']],
        ['review', ['Approve', 'Reject']], ['ready', ['Issue policy']], ['issued', ['Open policy']],
        ['policy', phone ? ['Review change', 'Review cancellation', 'link Endorse', 'link Cancel policy'] : ['Review change', 'Review cancellation']],
      ] as const) {
        await openPicture(page, PICTURES[view]);
        for (const name of names) {
          const button = main(page).getByRole('button', {name, exact: true});
          const link = main(page).getByRole('link', {name: name.replace('link ', ''), exact: true});
          const one = name.startsWith('link ') || await button.count() === 0 ? link : button;
          await expect(one, name).toBeVisible();
          // As wide as its text needs: a button that uses the whole width has its text far from both edges.
          await one.evaluate((element) => {
            (element as HTMLElement).style.cssText += '; width: max-content !important; min-width: 0 !important; flex: none !important';
          });
          const {left, right, textLeft, textRight} = await place(one);
          found[`${view}, ${name}`] = [textLeft - left, right - textRight];
        }
      }
      const near = expect.closeTo(23, 0);
      expect(found).toEqual(Object.fromEntries(Object.keys(found).map((name) => [name, [near, near]])));
    });

    test('S22_AC9 16 px between Previous, the page and Next', async ({page}) => {
      for (const view of [PICTURES.policies, PICTURES.quotes]) {
        await openPicture(page, view);
        const [previous, number, next] = await Promise.all([page.getByRole('button', {name: 'Previous', exact: true}),
          page.getByText('Page 1 of 1', {exact: true}), page.getByRole('button', {name: 'Next', exact: true})].map(place));
        expect([number.textLeft - previous.right, next.left - number.textRight], view.name)
          .toEqual([expect.closeTo(16, 0), expect.closeTo(16, 0)]);
      }
    });

    test('S22_AC9 the weight of titles, premiums, labels, headings of tables, links, values and buttons', async ({page}) => {
      const other: string[] = [];
      const check = async (parts: Record<string, [Locator, number]>) => {
        for (const [name, [part, weight]] of Object.entries(parts)) {
          const found = (await place(part)).weight;
          if (found !== weight) {
            other.push(`${name}: ${found}, in the picture ${weight}`);
          }
        }
      };
      const button = (name: string) =>
        main(page).getByRole('button', {name, exact: true}).or(main(page).getByRole('link', {name, exact: true})).last();
      const nav = page.getByRole('navigation');
      await openPicture(page, PICTURES.policies);
      await check({
        'current link of the header, Policies': [nav.getByRole('link', {name: 'Policies', exact: true}), 600],
        'other link of the header, Quotes': [nav.getByRole('link', {name: 'Quotes', exact: true}), 400],
        'heading of the policies': [grid(page).getByRole('columnheader').first(), 600],
        'number of a policy': [dataRows(page).first().getByRole('link'), 600], 'status of a policy in the list': [cell(page, 0, 'Active'), 600],
        'title of a list': [page.getByRole('heading', {level: 1}), 700],
      });
      await openPicture(page, PICTURES.quotes);
      await check({
        'current link of the header': [nav.getByRole('link', {name: 'Quotes', exact: true}), 600],
        'other link of the header': [nav.getByRole('link', {name: 'Policies', exact: true}), 400],
        'New quote': [button('New quote'), 600], 'label of a filter': [label(page, 'Status'), 600],
        'heading of a list': [grid(page).getByRole('columnheader').first(), 600], 'link of a row': [dataRows(page).first().getByRole('link'), 600],
        'status in a list': [cell(page, 3, 'Ready'), 600], Previous: [button('Previous'), 600],
      });
      await openPicture(page, PICTURES.newQuote);
      await check({
        'label of a field': [label(page, 'Business name'), 600], 'Create quote': [button('Create quote'), 600],
        'Back to quotes': [button('Back to quotes'), 600],
        'message next to a field': [main(page).locator('#insuredValue-error'), 600],
        'sentence of the box': [page.getByText('Correct 2 fields to create the quote.', {exact: true}), 700],
      });
      await openPicture(page, PICTURES.review);
      await check({
        'title of a quote': [page.getByRole('heading', {level: 1}), 700], 'title Review': [heading(page, 'Review'), 700],
        'premium of a quote': [detail(page, 'Annual premium'), 700],
        'status of a title': [titleStatus(page), 600], 'value of a quote': [detail(page, 'Start date'), 600],
        'title of the yellow box': [page.getByText('Why it needs a review', {exact: true}), 700], Approve: [button('Approve'), 600],
        Reject: [button('Reject'), 600],
      });
      await openPicture(page, PICTURES.policy);
      await check({
        'title of a policy': [page.getByRole('heading', {level: 1}), 700], 'title Versions': [heading(page, 'Versions'), 700],
        'premium in force': [detail(page, 'Annual premium in force today'), 700],
        'scheduled premium': [detail(page, 'Scheduled from 1 Feb 2027'), 600],
        'heading of the movements': [movementsTable(page).getByRole('columnheader').first(), 600],
        'value of a policy': [detail(page, 'Term start'), 600], 'heading of a table': [versionsTable(page).getByRole('columnheader').first(), 600],
        'state of a version': [versionsTable(page).getByText('In force', {exact: true}), 600], 'label of a form': [label(page, 'Reason'), 600],
        'button of a form': [main(page).getByRole('button', {name: 'Review change', exact: true}), 600],
      });
      expect(other).toEqual([]);
    });

    test('S22_AC9 the vertical spaces of a new quote', async ({page}) => {
      await openPicture(page, PICTURES.newQuote);
      const field = (id: string) => main(page).locator(`#${id}`);
      const create = main(page).getByRole('button', {name: 'Create quote', exact: true});
      await expectSpaces([
        ['a field without hint and the next label', field('businessName'), 'bottom',
          label(page, phone ? 'Business type' : 'Insured value'), 'first', 40],
        ...(phone ? [
          ['a hint and the next label', field('insuredValue-hint'), 'last', label(page, 'Start date'), 'first', 50.5],
          ['the last hint and the button', field('startDate-hint'), 'last', create, 'top', 38.5],
        ] as Space[] : [
          ['the last hint and the button', field('insuredValue-hint'), 'last', create, 'top', 38.5],
        ] as Space[]),
      ]);
    });

    test('S22_AC9 the vertical spaces of a quote', async ({page}) => {
      await openPicture(page, PICTURES.review);
      const why = page.getByText('Why it needs a review', {exact: true}).locator('xpath=ancestor::*[1]');
      const decision = page.getByText('Your decision is final. If you reject, the agent must create a new quote.', {exact: true});
      await expectSpaces([
        ['Review and the yellow box', heading(page, 'Review'), 'first', why, 'top', 29.5],
        ['the edge of the yellow box and its title', why, 'top', page.getByText('Why it needs a review', {exact: true}), 'first', 25],
        ['the hint and the sentence', page.getByText('Do not write personal or health data.', {exact: true}), 'last', decision, 'first', 37],
        ['the sentence and the button', decision, 'last', page.getByRole('button', {name: 'Approve', exact: true}), 'top', 26.5],
      ]);

      await openPicture(page, PICTURES.ready);
      const lines = main(page).getByRole('list').filter({hasText: 'First day with cover'});
      const last = lines.getByRole('listitem').last();
      const note = page.getByText('After issue, you can only change the insured value or cancel the policy.', {exact: true});
      await expectSpaces([
        ['Issue policy and its first line', heading(page, 'Issue policy'), 'first', lines, 'top', 29.5],
        ['the last line and the sentence', last, 'bottom', note, 'first', 26.5],
        ['the first value of the summary and who created the quote', term(page, 'Insured value'), 'first', term(page, 'Created by'), 'first',
          phone ? 252 : 63],
        ['the first and the last value of the summary', term(page, 'Insured value'), 'first', term(page, 'Issue by'), 'first', phone ? 315 : 63],
        ...(phone ? [
          // The page that draws both texts in the same pixels as the picture has this space.
          ['the premium and the next value', detail(page, 'Annual premium'), 'last', term(page, 'Insured value'), 'first', 81.3],
        ] as Space[] : []),
        ['a term and its value', term(page, 'Start date'), 'first', detail(page, 'Start date'), 'first', 21.5],
      ]);
      // A line above each value, and none below the last one.
      expect(await lines.evaluate((list) => [list, ...list.children].map((one) => {
        const {borderTopWidth, borderBottomWidth} = getComputedStyle(one);
        return [borderTopWidth, borderBottomWidth].map(parseFloat);
      }))).toEqual([[0, 0], [1, 0], [1, 0]]);
    });

    test('S22_AC9 the vertical spaces of a policy', async ({page}) => {
      await openPicture(page, PICTURES.policy);
      const insured = (value: string) => page.getByText(`Insured value ${value}`, {exact: true});
      const quote = main(page).getByRole('link', {name: 'Open quote', exact: true});
      const [versions, movements] = [versionsTable(page), movementsTable(page)];
      await expectSpaces([
        ...(phone ? [
          ['the premium in force and the scheduled one', insured('€300,000.00'), 'first', term(page, 'Scheduled from 1 Feb 2027'), 'first', 46.5],
          ['the scheduled premium and the term', insured('€600,000.00'), 'first', term(page, 'Term start'), 'first', 46.5],
          ['Versions and its line', heading(page, 'Versions'), 'first', swipeLine(cardOf(versions)), 'first', 28],
          ['Premium movements and its line', heading(page, 'Premium movements'), 'first', swipeLine(cardOf(movements)), 'first', 28],
          ['the line and its table', swipeLine(cardOf(versions)), 'last', versions, 'top', 22.5],
        ] as Space[] : [
          ['Versions and its table', heading(page, 'Versions'), 'first', versions, 'top', 25.5],
          ['Premium movements and its table', heading(page, 'Premium movements'), 'first', movements, 'top', 25.5],
        ] as Space[]),
        ['Open quote and the end of its card', quote, 'first', cardOf(quote), 'bottom', phone ? 41.5 : 47.5],
        ['Endorse policy and its first label', heading(page, 'Endorse policy'), 'first', label(page, 'New insured value'), 'first', 43.5],
        ['Cancel policy and its first label', heading(page, 'Cancel policy'), 'first', label(page, 'Cancellation date'), 'first', 43.5],
      ]);
    });

    test('S22_AC9 the height of a row in the lists and in the versions', async ({page}) => {
      const found: Record<string, number> = {};
      const expected: Record<string, number> = {};
      const add = (name: string, height: number, px: number) => {
        found[name] = height;
        expected[name] = px;
      };
      await openPicture(page, PICTURES.quotes);
      // On a phone the name is what makes the row high, with 22.5 px for each of its lines.
      const name = await place(dataRows(page).nth(3).getByRole('link'));
      add('Quotes', (await look(dataRows(page).nth(3))).height, phone ? 21 + 22.5 * name.lines : 52);
      await openPicture(page, PICTURES.policies);
      const number = await place(dataRows(page).nth(1).getByRole('link'));
      const business = await place(cell(page, 1, 'Juniper Lane Deli'));
      add('Policies', (await look(dataRows(page).nth(1))).height, phone ? 25 + 24 * number.lines + 19 * business.lines : 52);
      await openPicture(page, PICTURES.policy);
      add('Versions', (await look(versionsTable(page).getByRole('row').nth(1))).height, 52);
      expectNear(found, expected);
    });

    test('S22_AC9 the box of the wrong fields has dark red texts', async ({page}) => {
      await openPicture(page, PICTURES.newQuote);
      const sentence = page.getByText('Correct 2 fields to create the quote.', {exact: true});
      await expectLook(sentence, {colour: '#6b0f0f', background: '#ffedea'}, 'sentence');
      for (const name of ['Insured value', 'Start date']) {
        await expectLook(page.getByRole('alert').getByRole('link', {name, exact: true}), {colour: '#6b0f0f'}, `link ${name}`);
      }
    });

    test('S22_AC9 the box with the reasons of a review is yellow', async ({page}) => {
      await openPicture(page, PICTURES.review);
      const title = page.getByText('Why it needs a review', {exact: true});
      await expectLook(title, {colour: COLOUR.text, background: '#fff3d6'}, 'title');
      await expectLook(title.locator('xpath=ancestor::*[1]'), {borderColour: '#d9ae4e', borderWidth: 1}, 'box');
    });
  });
}

/** The places of the headings of a list or table. An amount and its heading end at the same place, and other texts start there. */
async function expectColumns(headings: Locator, amounts: string[], expected: Record<string, number>, by = NEAR): Promise<void> {
  const found: Record<string, number> = {};
  for (const one of await headings.all()) {
    const text = (await one.innerText()).replace(/\s+/g, ' ').trim();
    if (text in expected) {
      const {textLeft, textRight} = await place(one);
      found[text] = amounts.includes(text) ? textRight : textLeft;
    }
  }
  expectNear(found, expected, by);
}

test.describe('only on a computer', () => {
  test.use({viewport: COMPUTER});

  // The width of each heading in the picture.
  for (const [view, widths] of [
    [PICTURES.quotes, {
      'Business name': 101, 'Business type': 94, 'Insured value': 91, 'Annual premium': 111, 'Start date': 68, 'Valid until': 67, Status: 45,
      'Created by': 75,
    }],
    [PICTURES.policies, {'Policy number': 96, 'Business name': 101, 'Business type': 94, Status: 45, 'Term start': 71, 'Term end': 64}],
  ] as [View, Record<string, number>][]) {
    test(`S22_AC9 ${view.name}: every heading of the list is in one line`, async ({page}) => {
      await openPicture(page, view);
      const headings = grid(page).getByRole('columnheader');
      await expect(headings).toHaveText(Object.keys(widths));
      const broken: string[] = [];
      for (const [index, [text, width]] of Object.entries(widths).entries()) {
        const {lines} = await place(headings.nth(index));
        // The font of another computer can be wider than the one of the picture, and then a heading may need a second line. So it counts
        // only when it needs no more room than in the picture. 5 px are for its weight. The canvas has no limit of a column.
        const needs = await headings.nth(index).getByText(text, {exact: true}).last().evaluate((element) => {
          const context = new OffscreenCanvas(1, 1).getContext('2d')!;
          const {fontWeight, fontSize, fontFamily} = getComputedStyle(element);
          context.font = `${fontWeight} ${fontSize} ${fontFamily}`;
          return context.measureText(element.textContent!.trim()).width;
        });
        if (lines !== 1 && needs <= width + 5) {
          broken.push(`${text}: ${lines} lines for ${Math.round(needs)} px`);
        }
      }
      expect(broken).toEqual([]);
    });
  }

  test('S22_AC9 the columns of the lists are where the pictures have them', async ({page}) => {
    await openPicture(page, PICTURES.quotes);
    await expectColumns(grid(page).getByRole('columnheader'), ['Insured value', 'Annual premium'], {
      'Business name': 77, 'Business type': 284, 'Insured value': 536, 'Annual premium': 674, 'Start date': 698, 'Valid until': 825,
      Status: 951, 'Created by': 1124,
    });
    await openPicture(page, PICTURES.policies);
    await expectColumns(grid(page).getByRole('columnheader'), [], {
      'Policy number': 79, 'Business name': 240, 'Business type': 585, Status: 758, 'Term start': 907, 'Term end': 1068,
    });
  });

  test('S22_AC9 the filters of the policies have the widths of the picture', async ({page}) => {
    await openPicture(page, PICTURES.policies);
    const [search, state] = [main(page).getByLabel('Policy number or business name', {exact: true}), main(page).getByRole('combobox')];
    expectNear({
      'start of the search': (await place(search)).left, 'end of the search': (await place(search)).right,
      'start of the status': (await place(state)).left, 'end of the status': (await place(state)).right,
    }, {'start of the search': 81, 'end of the search': 838, 'start of the status': 854, 'end of the status': 1199});
  });

  test('S22_AC9 who recorded a movement and when is in one line', async ({page}) => {
    await openPicture(page, PICTURES.policy);
    const recorded = await column(movementsTable(page), 'Recorded');
    await expect(recorded).toHaveText(['Agent A, 1 Oct 2026, 09:15 UTC', 'Agent A, 24 Dec 2026, 09:15 UTC']);
    for (const one of await recorded.all()) {
      expect((await place(one)).lines).toBe(1);
    }
  });

  test('S22_AC9 the columns of a quote, a policy and its versions are where the pictures have them', async ({page}) => {
    const starts = async (names: string[]) => Object.fromEntries(await Promise.all(names.map(async (name) =>
      [name, (await place(term(page, name))).textLeft] as const)));
    await openPicture(page, PICTURES.ready);
    const quote = {'Insured value': 89, 'Business type': 286, 'Start date': 482, 'Valid until': 89, 'Created by': 286, 'Issue by': 482};
    expectNear(await starts(Object.keys(quote)), quote);
    await openPicture(page, PICTURES.policy);
    const policy = {'Annual premium in force today': 89, 'Scheduled from 1 Feb 2027': 470, 'Term start': 850, 'Term end': 1029, Quote: 850};
    expectNear(await starts(Object.keys(policy)), policy);
    await expectColumns(versionsTable(page).getByRole('columnheader'), ['Insured value', 'Annual premium'],
      {Version: 79, From: 195, 'Insured value': 549, 'Annual premium': 731, State: 760});
  });
});

/** In the list of quotes of a phone: the start of the name, the end of the premium and the start of the status. */
const QUOTES_AT = {'Business name': 29, 'Annual premium': 217, Status: 235};

test.describe('only on a phone', () => {
  test.use({viewport: PHONE});

  test('S22_AC9 the two links below the title have a border that is easy to see', async ({page}) => {
    await openPicture(page, PICTURES.policy);
    for (const name of ['Endorse', 'Cancel policy']) {
      const link = main(page).getByRole('link', {name, exact: true});
      await expectLook(link, {background: COLOUR.white, borderColour: COLOUR.field, borderWidth: 1}, name);
      expect(await outline(link)).toMatchObject({widths: [1], colours: [COLOUR.field]});
      expect((await place(link)).weight, name).toBe(600);
    }
  });

  test('S22_AC9 versions: amounts of 16 px, dates of 15 px, and the first three columns as in the picture', async ({page}) => {
    await openPicture(page, PICTURES.policy);
    const versions = versionsTable(page);
    const sizes: Record<string, number> = {};
    for (const name of ['From', 'Annual premium', 'State', 'Insured value', 'Version']) {
      sizes[name] = (await place((await column(versions, name)).first())).fontSize;
    }
    // The picture hides the last two columns. An amount has one size.
    expect(sizes).toMatchObject({From: 15, 'Annual premium': 16, State: 14, 'Insured value': 16});
    for (const name of ['Effective date', 'Amount']) {
      expect((await place((await column(movementsTable(page), name)).first())).fontSize, name).toBe(16);
    }
    // Here nothing is left over, so a font with wider digits than the 78 px of the picture may move what comes after the amount.
    const {textWidth} = await place(versions.getByText('€1,386.00', {exact: true}));
    await expectColumns(versions.getByRole('columnheader'), ['Annual premium'], {From: 27, 'Annual premium': 214, State: 230},
      NEAR + Math.max(0, textWidth - 78));
    // Whole: the end of the table is not inside the third column.
    const box = await look(cardOf(versions));
    for (const text of ['In force', 'Scheduled']) {
      expect((await place(status(versions.getByText(text, {exact: true})))).right, text).toBeLessThanOrEqual(box.right - 1);
    }
  });

  test('S22_AC9 lists: names and amounts of quotes of 15 px, and numbers of policies of 16 px', async ({page}) => {
    await openPicture(page, PICTURES.quotes);
    const size = async (part: Locator) => (await place(part)).fontSize;
    expect({name: await size(dataRows(page).first().getByRole('link')), premium: await size(cell(page, 0, '€1,584.00'))})
      .toEqual({name: 15, premium: 15});
    await openPicture(page, PICTURES.policies);
    expect({
      number: await size(dataRows(page).first().getByRole('link')), business: await size(cell(page, 0, 'Harbour Lane Books')),
      end: await size(cell(page, 0, '30 Sep 2027')),
    }).toEqual({number: 16, business: 14, end: 14});
  });

  test('S22_AC9 the headings of the lists are where the pictures have them, in a header of 48 px', async ({page}) => {
    await openPicture(page, PICTURES.quotes);
    await expectColumns(grid(page).getByRole('columnheader'), ['Annual premium'], QUOTES_AT);
    expect((await look(grid(page).getByRole('columnheader').first())).height).toBe(48);
    await openPicture(page, PICTURES.policies);
    await expectColumns(grid(page).getByRole('columnheader'), [], {'Policy number': 29, Status: 150, 'Term end': 252});
    expect((await look(grid(page).getByRole('columnheader').first())).height).toBe(48);
  });

  test('S22_AC9 S18_AC4 a premium over €9,999.99 is whole, takes room only in its page of results, and the console stays empty', async ({page}) => {
    const written: string[] = [];
    page.on('console', (message) => written.push(`${message.type()}: ${message.text()}`));
    page.on('pageerror', (error) => written.push(`error: ${error.message}`));
    const premiums = [['€150.00', '€9,999.99', '€9,900.00'], ['€150.00', '€10,000.00', '€9,999.99'], ['€150.00', '€2,000,000.00', '€12,345.67'],
      ['€9,900.00', '€850.00', '€9,999.99']];
    await openPremiums(page, ...premiums.map((texts) => texts.map((text) => text.replace(/[€,]/g, ''))));
    for (const [number, move] of [[1, 'Next'], [2, 'Next'], [3, 'Next'], [4, 'Previous'], [3, 'Previous'], [2, 'Previous'], [1, '']] as const) {
      const texts = premiums[number - 1];
      const isShort = number === 1 || number === 4;
      await test.step(`page ${number}`, async () => {
        await expect(page.getByText(`Page ${number} of 4`, {exact: true})).toBeVisible();
        await expect(cell(page, 1, texts[1])).toBeVisible();
        await settled(page);
        const box = await look(grid(page));
        for (const [row, premium] of texts.entries()) {
          const cells = dataRows(page).nth(row).getByRole('gridcell');
          const [name, amount, state] = [
            await place(cells.nth(0)), await place(cell(page, row, premium)), await place(status(cells.nth(2).getByText(/\S/).last())),
          ];
          expect(amount.lines, `${premium} in one line`).toBe(1);
          expect(amount.textLeft, `${premium} starts after the name`).toBeGreaterThanOrEqual(name.textRight);
          expect(amount.textLeft, `${premium} is not cut`).toBeGreaterThanOrEqual((await place(cells.nth(1))).left);
          expect(amount.textRight, `${premium} ends before the status`).toBeLessThanOrEqual(state.left);
          expect(state.right, 'the status is whole').toBeLessThanOrEqual(box.right);
          if (isShort) {
            expectNear({name: name.textLeft, premium: amount.textRight, status: state.left}, {name: 29, premium: 217, status: 235});
          }
        }
        if (isShort) {
          await expectColumns(grid(page).getByRole('columnheader'), ['Annual premium'], QUOTES_AT);
        }
      });
      if (move) {
        await page.getByRole('button', {name: move, exact: true}).click();
      }
    }
    expect(written).toEqual([]);
  });

  test('S22_AC9 the space between the line above a list and the list', async ({page}) => {
    for (const view of [PICTURES.policies, PICTURES.quotes]) {
      await openPicture(page, view);
      await expectSpaces([[`the line and the list of ${view.name}`, swipeLine(main(page)), 'last', grid(page), 'top', 30.5]]);
    }
  });

  test('S22_AC9 the links of the header have 14 px at each side', async ({page}) => {
    await openPicture(page, PICTURES.policies);
    const links = page.getByRole('navigation').getByRole('link');
    await expect(links).toHaveText(['Policies', 'Quotes']);
    for (const link of await links.all()) {
      for (const padding of (await place(link)).paddings) {
        expect(Math.abs(padding - 14), `${padding} px`).toBeLessThanOrEqual(1);
      }
    }
    // The text starts where the page does, and only the white line of the current link goes further.
    expect((await place(links.first())).textLeft).toBeCloseTo(16, 0);
  });
});
