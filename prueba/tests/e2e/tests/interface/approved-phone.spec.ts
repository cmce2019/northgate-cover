import {expect, type Locator, type Page} from '@playwright/test';
import {test} from '../login/login';
import {CancelForm, openPage} from '../policies/cancellations';
import {ENDORSED, withETag} from '../policies/endorsements';
import {MOVEMENT_COLUMNS, movementsTable, scrollBox, versionsTable} from '../policies/history';
import {issueButton, POLICY} from '../policies/policies';
import {QuoteForm, titleName, titleStatus} from '../quotes/quotes';
import {ReviewForm} from '../quotes/review';
import {expectFocusSeen, rememberUnfocused} from './focus';
import {
  cellTexts, COMPUTER, dataRows, doubleText, grid, NEW_QUOTE, openList, openPolicyWith, openView, PHONE, phoneColumns, POLICIES, POLICY_SCHEDULED,
  QUOTE_READY, QUOTE_WAITING, QUOTES, settled, SIZES, TABLET, type List,
} from './pages';
import {cardOf, look, markCards, swipeLine} from './theme';

/** The exact texts of the story. */
const LINES: {list: List; line: string}[] = [
  {list: POLICIES, line: 'Swipe the table for the business type and term start.'},
  {list: QUOTES, line: 'Swipe the table for insured value, dates and author.'},
];

/** The columns that are whole in the box before anybody scrolls it. */
async function columnsOf(headings: Locator, box: Locator): Promise<{whole: string[]}> {
  const {x, right} = await look(box);
  const whole: string[] = [];
  for (const heading of await headings.all()) {
    const place = await look(heading);
    if (place.x >= x - 1 && place.right <= right + 1) {
      whole.push((await heading.innerText()).replace(/\s+/g, ' ').trim());
    }
  }
  return {whole};
}

for (const {list, line} of LINES) {
  test(`S22_AC8 ${list.heading}: a line above the list says what is to the side, only while it scrolls`, async ({page}) => {
    await page.setViewportSize(PHONE);
    await openList(page, list, 6);
    await settled(page);
    const said = swipeLine(page.getByRole('main'));
    await expect(said).toHaveText(line);
    await expect(said).toBeVisible();
    expect((await look(said)).bottom, 'above the list').toBeLessThanOrEqual((await look(grid(page))).y);
    expect((await columnsOf(grid(page).getByRole('columnheader'), grid(page))).whole).toEqual(expect.arrayContaining(list.first));

    await page.setViewportSize(COMPUTER);
    await settled(page);
    await expect(said).toBeHidden();
    await page.setViewportSize(PHONE);
    await settled(page);
    await expect(said).toBeVisible();
  });

  for (const size of [TABLET, COMPUTER]) {
    for (const text of [100, 200]) {
      test(`S22_AC8 ${list.heading}, ${size.width} px, text at ${text}%: no line, because other columns are out of sight`, async ({page}) => {
        await page.setViewportSize(size);
        if (text === 200) {
          await doubleText(page);
        }
        await openList(page, list, 6);
        await settled(page);
        await expect(swipeLine(page.getByRole('main')).filter({visible: true})).toHaveCount(0);
      });
    }
  }
}

test('S22_AC8 on a phone the business name is below the number, and nowhere else', async ({page}) => {
  await page.setViewportSize(PHONE);
  await openList(page, POLICIES, 6);
  await settled(page);
  await expect(grid(page).getByRole('columnheader')).toHaveText(phoneColumns(POLICIES));
  const row = dataRows(page).first();
  const cell = row.getByRole('gridcell').first();
  const name = row.getByText('Corner Shop 1', {exact: true});
  await expect(name).toHaveCount(1);
  await expect(cell.getByText('Corner Shop 1', {exact: true})).toHaveCount(1);
  const link = cell.getByRole('link', {name: 'NC-100001', exact: true});
  expect((await look(name)).y).toBeGreaterThanOrEqual((await look(link)).bottom - 4);
  await expect(name).toBeInViewport();

  // From a tablet up it has its own column again.
  await page.setViewportSize(TABLET);
  await expect(grid(page).getByRole('columnheader')).toHaveText(POLICIES.columns);
  await expect(row.getByRole('gridcell').first()).toHaveText('NC-100001');
  await expect(row.getByRole('gridcell').nth(1)).toHaveText('Corner Shop 1');
});

for (const size of SIZES) {
  test(`S22_AC8 policies, ${size.width} px, text at 200%: the business name is in the cell of the number`, async ({page}) => {
    await doubleText(page);
    await page.setViewportSize(size);
    await openList(page, POLICIES, 6);
    await settled(page);
    const columns = phoneColumns(POLICIES);
    await expect(grid(page).getByRole('columnheader')).toHaveText(columns);
    for (const row of [0, 1, 2]) {
      await expect.poll(async () => (await dataRows(page).nth(row).getByRole('gridcell').allInnerTexts())
        .map((text) => text.replace(/\s+/g, ' ').trim())).toEqual(cellTexts(POLICIES, row, columns));
    }
  });
}

test('S22_AC8 a line above each table of a policy says what is to the side', async ({page}) => {
  await page.setViewportSize(PHONE);
  await openView(page, POLICY_SCHEDULED);
  await markCards(page);
  for (const {table, line, inSight} of [
    {table: versionsTable(page), line: 'Swipe the table for insured value and version.', inSight: ['From', 'Annual premium', 'State']},
    {table: movementsTable(page), line: 'Swipe the table for reason and author.', inSight: MOVEMENT_COLUMNS},
  ]) {
    const said = swipeLine(cardOf(table));
    await expect(said).toBeVisible();
    await expect(said).toHaveText(line);
    expect((await look(said)).bottom, 'above the table').toBeLessThanOrEqual((await look(table)).y);
    const box = await scrollBox(table);
    expect(box, 'the table scrolls').toBeTruthy();
    // What the line does not name is whole.
    expect((await columnsOf(table.getByRole('columnheader'), box!)).whole).toEqual(expect.arrayContaining(inSight));
  }
});

for (const size of SIZES) {
  for (const text of [100, 200]) {
    test(`S22_AC8 policy, ${size.width} px, text at ${text}%: a line is there only on a phone, while its table scrolls`, async ({page}) => {
      await page.setViewportSize(size);
      if (text === 200) {
        await doubleText(page);
      }
      await openView(page, POLICY_SCHEDULED);
      await markCards(page);
      for (const table of [versionsTable(page), movementsTable(page)]) {
        const scrolls = Boolean(await scrollBox(table));
        await expect(swipeLine(cardOf(table)).filter({visible: true})).toHaveCount(size === PHONE && scrolls ? 1 : 0);
      }
    });
  }
}

test('S22_AC8 the line of a table comes and goes with its scroll', async ({page}) => {
  await page.setViewportSize(PHONE);
  await openView(page, POLICY_SCHEDULED);
  const lines = swipeLine(page.getByRole('main')).filter({visible: true});
  await expect(lines).toHaveCount(2);
  await page.setViewportSize(COMPUTER);
  await expect(lines).toHaveCount(0);
  await page.setViewportSize(PHONE);
  await expect(lines).toHaveCount(2);
});

/** The button goes from one side of its card or question to the other, with the same space on both. */
async function expectWholeWidth(button: Locator, around: Locator, name: string): Promise<void> {
  await expect(button, name).toBeVisible();
  const [inner, outer] = [await look(button), await look(around)];
  const [left, right] = [inner.x - outer.x, outer.right - inner.right];
  expect(Math.abs(left - right), `${name}: ${left} px and ${right} px`).toBeLessThanOrEqual(1);
  expect(left, `${name}: only the padding of the card`).toBeLessThanOrEqual(26);
}

test('S22_AC8 on a phone the buttons that send or confirm use the whole width', async ({page}) => {
  await page.setViewportSize(PHONE);
  await openView(page, NEW_QUOTE);
  await markCards(page);
  const quote = new QuoteForm(page);
  await expectWholeWidth(quote.create, cardOf(quote.create), 'Create quote');

  await openView(page, QUOTE_READY);
  await markCards(page);
  await expectWholeWidth(issueButton(page), cardOf(issueButton(page)), 'Issue policy');

  await openView(page, QUOTE_WAITING);
  await markCards(page);
  const review = new ReviewForm(page);
  await expectWholeWidth(review.approve, cardOf(review.approve), 'Approve');
  await expectWholeWidth(review.reject, cardOf(review.reject), 'Reject');

  await openView(page, POLICY_SCHEDULED);
  await markCards(page);
  const policy = new CancelForm(page);
  await expectWholeWidth(policy.endorsement.endorse, cardOf(policy.endorsement.endorse), 'Review change');
  await expectWholeWidth(policy.cancel, cardOf(policy.cancel), 'Review cancellation');
  await policy.fill('2027-06-06', 'Shop closed');
  await policy.cancel.click();
  await expectWholeWidth(policy.confirm, policy.question, 'Confirm cancellation');
});

const shortcuts = (page: Page) => ['Endorse', 'Cancel policy'].map((name) =>
  page.getByRole('main').getByRole('link', {name, exact: true}).filter({visible: true}));

for (const how of ['a click', 'the keyboard']) {
  test(`S22_AC8 on a phone two links below the title lead to the forms with ${how}`, async ({page}) => {
    await page.setViewportSize(PHONE);
    const form = new CancelForm(page);
    await form.openMocked(() => withETag(ENDORSED, '"1"'));
    await settled(page);
    const [endorse, cancel] = shortcuts(page);
    for (const link of [endorse, cancel]) {
      const place = await look(link);
      expect(place.y, 'below the title').toBeGreaterThanOrEqual((await look(titleName(page))).bottom - 1);
      expect(place.bottom, 'above the summary').toBeLessThan((await look(page.getByRole('term').first())).y);
      expect(place.height).toBeGreaterThanOrEqual(44);
    }
    await form.endorsement.fill('700000.00', '2027-10-01', 'More stock');
    const address = new URL(page.url()).pathname;
    await rememberUnfocused(page);
    for (const [link, heading] of [[endorse, form.endorsement.heading], [cancel, form.heading]] as const) {
      if (how === 'a click') {
        await link.click();
      } else {
        await link.focus();
        await page.keyboard.press('Enter');
      }
      await expect(heading).toBeFocused();
      await expect(heading).toBeInViewport();
      if (how === 'the keyboard') {
        await expectFocusSeen(page);
        // The next stop of Tab is the first field of that form.
        await page.keyboard.press('Tab');
        await expect(heading === form.heading ? form.date : form.endorsement.value).toBeFocused();
      }
    }
    // Only links: the page is the same one, with what was typed, and no question opened.
    expect(new URL(page.url()).pathname).toBe(address);
    await form.endorsement.expectValues('700000.00', '2027-10-01', 'More stock');
    await expect(form.question).toHaveCount(0);
  });
}

test('S22_AC8 the two links are only on a phone, and only for an active policy', async ({page}) => {
  await page.setViewportSize(PHONE);
  await openPage(page, POLICY);
  await expect(titleStatus(page)).toHaveText('Active');
  for (const link of shortcuts(page)) {
    await expect(link).toHaveCount(1);
  }
  await page.setViewportSize(COMPUTER);
  for (const link of shortcuts(page)) {
    await expect(link).toHaveCount(0);
  }
  await page.setViewportSize(PHONE);
  for (const [status, text] of [['CANCELLED', 'Cancelled'], ['EXPIRED', 'Expired']]) {
    await page.unrouteAll({behavior: 'wait'});
    await openPolicyWith(page, status);
    await expect(titleStatus(page)).toHaveText(text);
    for (const link of shortcuts(page)) {
      await expect(link).toHaveCount(0);
    }
  }
});
