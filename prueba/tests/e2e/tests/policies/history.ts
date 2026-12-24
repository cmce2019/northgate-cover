import {expect, type Locator, type Page} from '@playwright/test';

export const VERSION_COLUMNS = ['Version', 'From', 'Insured value', 'Annual premium', 'State'];
export const MOVEMENT_COLUMNS = ['Type', 'Effective date', 'Amount'];
export const AUDIT_COLUMNS = ['Reason', 'Recorded by', 'Recorded on'];

export const versionsTable = (page: Page): Locator => page.getByRole('table', {name: 'Versions', exact: true});
export const movementsTable = (page: Page): Locator => page.getByRole('table', {name: 'Premium movements', exact: true});

/** The texts of the rows under the header, only of these columns. */
function rows(table: Locator, columns: string[]): Promise<string[][]> {
  return table.evaluate((element, names) => {
    const text = (cell: Element) => (cell.textContent ?? '').replace(/\s+/g, ' ').trim();
    const [header, ...others] = Array.from((element as HTMLTableElement).rows);
    const headers = Array.from(header.cells).map(text);
    return others.map((row) => names.map((name) => {
      const cell = row.cells[headers.indexOf(name)];
      return cell ? text(cell) : `no column ${name}`;
    }));
  }, columns);
}

export async function expectRows(table: Locator, columns: string[], expected: string[][]): Promise<void> {
  await expect(table).toBeVisible();
  await expect.poll(() => rows(table, columns)).toEqual(expected);
}

/** The cells of one column, without its header. */
export async function column(table: Locator, name: string): Promise<Locator> {
  const headers = (await table.getByRole('columnheader').allTextContents()).map((header) => header.trim());
  expect(headers).toContain(name);
  return table.locator(`td:nth-child(${headers.indexOf(name) + 1})`);
}

/** Every value of a term, also when it has more than one. */
export const values = (page: Page, term: string): Locator =>
  page.locator(`xpath=//dt[normalize-space()="${term}"]/following-sibling::dd[normalize-space(preceding-sibling::dt[1])="${term}"]`);

/** The box around the table that has more to the side than it shows, if there is one. */
export async function scrollBox(table: Locator): Promise<Locator | undefined> {
  const scrolls = await table.locator('xpath=ancestor::*').evaluateAll((boxes) => boxes.map((box) =>
    box.scrollWidth > box.clientWidth + 1 && getComputedStyle(box).overflowX !== 'visible'));
  const index = scrolls.lastIndexOf(true);
  return index < 0 ? undefined : table.locator('xpath=ancestor::*').nth(index);
}
