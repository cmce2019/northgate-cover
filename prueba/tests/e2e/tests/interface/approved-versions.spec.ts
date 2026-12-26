import {expect, type Page} from '@playwright/test';
import {test} from '../login/login';
import {MOVEMENT_COLUMNS, AUDIT_COLUMNS, movementsTable, VERSION_COLUMNS, versionsTable} from '../policies/history';
import {COMPUTER, doubleText, openView, PHONE, POLICY_SCHEDULED, settled, TABLET} from './pages';

/** The order in a box narrower than 37.5 rem. */
const NARROW_COLUMNS = ['From', 'Annual premium', 'State', 'Insured value', 'Version'];
const ROWS: Record<string, string>[] = [
  {Version: '1', From: '23 Dec 2026', 'Insured value': '€300,000.00', 'Annual premium': '€630.00', State: 'In force'},
  {Version: '2', From: '24 Jun 2027', 'Insured value': '€600,000.00', 'Annual premium': '€1,386.00', State: 'Scheduled'},
];

/** The headings and the cells of each row, in the order of the document and in the one of the screen. */
async function expectOrder(page: Page, columns: string[], when: string): Promise<void> {
  const expected = [columns, ...ROWS.map((row) => columns.map((column) => row[column]))];
  await expect.poll(() => versionsTable(page).evaluate((table) => {
    const rows = Array.from((table as HTMLTableElement).rows, (row) => Array.from(row.cells, (cell) => ({
      text: cell.innerText.replace(/\s+/g, ' ').trim(), left: cell.getBoundingClientRect().left,
    })));
    const texts = (cells: {text: string}[]) => cells.map(({text}) => text);
    return {document: rows.map(texts), screen: rows.map((cells) => texts([...cells].sort((one, other) => one.left - other.left)))};
  }), when).toEqual({document: expected, screen: expected});
  // One table, and a screen reader has the same columns.
  await expect(versionsTable(page)).toHaveCount(1);
  await expect(versionsTable(page).getByRole('columnheader')).toHaveText(columns);
  await expect(movementsTable(page).getByRole('columnheader')).toHaveText([...MOVEMENT_COLUMNS, ...AUDIT_COLUMNS]);
}

for (const [size, text, columns] of [
  [PHONE, 100, NARROW_COLUMNS], [PHONE, 200, NARROW_COLUMNS], [TABLET, 100, VERSION_COLUMNS], [TABLET, 200, NARROW_COLUMNS],
  [COMPUTER, 100, VERSION_COLUMNS], [COMPUTER, 200, NARROW_COLUMNS],
] as const) {
  test(`S22_AC8 versions, ${size.width} px, text at ${text}%: the order of the columns`, async ({page}) => {
    await page.setViewportSize(size);
    if (text === 200) {
      await doubleText(page);
    }
    await openView(page, POLICY_SCHEDULED);
    await expectOrder(page, [...columns], 'when it opens');
  });
}

test('S22_AC8 S18_AC6 versions: the order follows the width and the text, and the console stays empty', async ({page}) => {
  const written: string[] = [];
  page.on('console', (message) => written.push(`${message.type()}: ${message.text()}`));
  page.on('pageerror', (error) => written.push(`error: ${error.message}`));
  await page.setViewportSize(COMPUTER);
  await openView(page, POLICY_SCHEDULED);
  for (const [size, text, columns] of [
    [COMPUTER, 100, VERSION_COLUMNS], [PHONE, 100, NARROW_COLUMNS], [TABLET, 100, VERSION_COLUMNS], [TABLET, 200, NARROW_COLUMNS],
    [TABLET, 100, VERSION_COLUMNS], [COMPUTER, 200, NARROW_COLUMNS], [PHONE, 200, NARROW_COLUMNS], [PHONE, 100, NARROW_COLUMNS],
    [COMPUTER, 100, VERSION_COLUMNS],
  ] as const) {
    await page.setViewportSize(size);
    await page.evaluate((value) => (document.documentElement.style.fontSize = value), `${text}%`);
    await settled(page);
    await expectOrder(page, [...columns], `${size.width} px, ${text}%`);
  }
  expect(written).toEqual([]);
});
