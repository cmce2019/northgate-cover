import {readFileSync} from 'node:fs';
import {join} from 'node:path';
import {expect, type Locator, type Page} from '@playwright/test';
import {test} from '../login/login';
import {
  answerList, cellTexts, COMPUTER, dataRows, grid, LISTS, openList, PHONE, phoneColumns, settled, TABLET, type List,
} from './pages';

const headers = (page: Page): Locator => grid(page).getByRole('columnheader');
const search = (page: Page) => Object.fromEntries(new URL(page.url()).searchParams);

/** The columns that an agent can sort since S19. `sort.spec.ts` has their tests. */
const SORTED: Record<string, RegExp> = {
  '/quotes': /^\s*(Business name|Insured value|Annual premium|Start date|Valid until)\s*$/,
  '/policies': /^\s*(Policy number|Business name|Term start|Term end)\s*$/,
};

/** The texts of these cells in the order of the document, and in the order of their place on the screen. */
async function orders(cells: Locator): Promise<{document: string[]; screen: string[]}> {
  const found = await cells.evaluateAll((elements) =>
    elements.map((element) => ({text: (element as HTMLElement).innerText.replace(/\s+/g, ' ').trim(), left: element.getBoundingClientRect().left})));
  return {
    document: found.map(({text}) => text),
    screen: [...found].sort((one, other) => one.left - other.left).map(({text}) => text),
  };
}

/** Headers and the first two rows, for the eye and for a screen reader. */
async function expectOrder(page: Page, list: List, columns: string[]): Promise<void> {
  await expect.poll(() => orders(headers(page))).toEqual({document: columns, screen: columns});
  for (const row of [0, 1]) {
    const texts = cellTexts(list, row, columns);
    await expect.poll(() => orders(dataRows(page).nth(row).getByRole('gridcell'))).toEqual({document: texts, screen: texts});
  }
  // AG Grid also says the number of each column, which a screen reader can use instead of the order of the document.
  const numbers = await headers(page).evaluateAll((cells) => cells.map((cell) => Number(cell.getAttribute('aria-colindex'))));
  expect(numbers).toEqual([...numbers].sort((one, other) => one - other));
}

for (const list of LISTS) {
  test(`S18_AC1 ${list.heading}: the grid says the same as the table of before`, async ({page}) => {
    await openList(page, list);
    await expect(headers(page)).toHaveText(list.columns);
    for (let row = 0; row < 20; row++) {
      await expect(dataRows(page).nth(row).getByRole('gridcell')).toHaveText(list.texts(row));
      await expect(dataRows(page).nth(row).getByRole('link')).toHaveAttribute('href', `${list.path}/${list.row(row).id}`);
    }
  });

  test(`S18_AC7 ${list.heading}: with 45 results each page asks only for its rows, and the address keeps page and filters`, async ({page}) => {
    const asked = await answerList(page, list);
    const [firstColumn] = list.columns;
    const expectPage = async (number: number, rows: number) => {
      await expect(page.getByText(`Page ${number + 1} of 3`, {exact: true})).toBeVisible();
      await expect(dataRows(page)).toHaveCount(rows);
      const texts = list.texts(number * 20);
      await expect(dataRows(page).first().getByRole('gridcell', {name: texts[0], exact: true}), firstColumn).toBeVisible();
      expect({...search(page), page: search(page)['page'] ?? '0'}).toEqual({...list.filters, page: String(number)});
    };
    await page.goto(`${list.path}?${new URLSearchParams(list.filters)}`);
    await expectPage(0, 20);
    await expect(page.locator('ag-grid-angular')).toHaveCount(1);
    await page.getByRole('button', {name: 'Next', exact: true}).click();
    await expectPage(1, 20);
    await page.getByRole('button', {name: 'Next', exact: true}).click();
    await expectPage(2, 5);
    await page.reload();
    await expectPage(2, 5);
    await page.goBack();
    await expectPage(1, 20);

    expect(asked.map((one) => ({...one, page: one['page'] ?? '0', size: one['size'] ?? '20'})))
      .toEqual(['0', '1', '2', '2', '1'].map((number) => ({...list.filters, page: number, size: '20'})));
  });

  test(`S18_AC7 ${list.heading}: no column offers to filter or an order that the API does not have, and no cell can be edited`, async ({page}) => {
    const asked = await answerList(page, list);
    await page.goto(list.path);
    await expect(dataRows(page)).toHaveCount(20);
    const texts = () => grid(page).getByRole('gridcell').allInnerTexts();
    const before = await texts();

    const unsorted = headers(page).filter({hasNotText: SORTED[list.path]});
    await expect(unsorted).toHaveText(list.columns.filter((column) => !SORTED[list.path].test(column)));
    await expect(unsorted.and(page.locator('[aria-sort]'))).toHaveCount(0);
    for (const role of ['button', 'textbox', 'combobox', 'searchbox', 'checkbox', 'menu'] as const) {
      await expect(grid(page).getByRole(role)).toHaveCount(0);
    }
    for (const header of await unsorted.all()) {
      await header.hover();
      await header.click();
      await header.click({button: 'right'});
      await expect(header.locator('svg, .ag-icon').filter({visible: true})).toHaveCount(0);
      await expect(page.getByRole('menu')).toHaveCount(0);
    }
    const cells = dataRows(page).nth(1).getByRole('gridcell');
    for (const cell of await cells.filter({hasNot: page.getByRole('link')}).all()) {
      await cell.dblclick();
      await page.keyboard.press('F2');
      await page.keyboard.type('9');
      await page.keyboard.press('Delete');
      await expect(grid(page).locator('input, textarea, select, [contenteditable=true]')).toHaveCount(0);
    }
    expect(await texts()).toEqual(before);
    expect(asked).toHaveLength(1);
    expect(new URL(page.url()).pathname).toBe(list.path);
  });

  test(`S18_AC7 ${list.heading}: a click on the link of a row opens it`, async ({page}) => {
    await openList(page, list);
    await dataRows(page).nth(2).getByRole('link').click();
    await expect(page).toHaveURL(new RegExp(`${list.path}/${list.row(2).id}$`));
  });

  for (const size of [COMPUTER, PHONE]) {
    test(`S18_AC7 ${list.heading}: the keyboard opens a row, ${size.width} px`, async ({page}) => {
      await page.setViewportSize(size);
      await openList(page, list, 6);
      await settled(page);
      const inGrid = () => grid(page).evaluate((element) => element.contains(document.activeElement));
      for (let presses = 0; presses < 20 && !(await inGrid()); presses++) {
        await page.keyboard.press('Tab');
      }
      expect(await inGrid(), 'Tab reaches the grid').toBe(true);

      // From a cell of the third row, not from its link. The headers can come before the first row.
      const row = dataRows(page).nth(2);
      const focused = row.getByRole('gridcell').and(page.locator(':focus'));
      const inRow = () => row.evaluate((element) => element.contains(document.activeElement));
      for (let presses = 0; presses < 3 && !(await inRow()); presses++) {
        await page.keyboard.press('ArrowDown');
      }
      await expect(focused).toHaveCount(1);
      await page.keyboard.press('ArrowRight');
      await expect(focused).toHaveCount(1);
      await expect(focused).toBeInViewport();
      await page.keyboard.press('Enter');
      await expect(page).toHaveURL(new RegExp(`${list.path}/${list.row(2).id}$`));
    });
  }

  test(`S18_AC7 ${list.heading}: the columns keep their order on the screen and for a screen reader, also after the size changed`, async ({page}) => {
    const onAPhone = phoneColumns(list);
    await page.setViewportSize(TABLET);
    await openList(page, list, 6);
    await expectOrder(page, list, list.columns);

    await page.setViewportSize(PHONE);
    await expectOrder(page, list, onAPhone);
    await page.setViewportSize(COMPUTER);
    await expectOrder(page, list, list.columns);

    // The other way: opened on a phone.
    await page.setViewportSize(PHONE);
    await page.reload();
    await expect(dataRows(page)).toHaveCount(6);
    await expectOrder(page, list, onAPhone);
    await page.setViewportSize(COMPUTER);
    await expectOrder(page, list, list.columns);
    await page.setViewportSize(TABLET);
    await expectOrder(page, list, list.columns);
  });
}

test('S18_AC7 the grid is AG Grid Community 37, without the part that needs a paid licence', () => {
  const {packages} = JSON.parse(readFileSync(join(__dirname, '../../../../src/frontend/package-lock.json'), 'utf8'));
  const installed = Object.keys(packages).filter((path) => /(^|\/)(ag-grid|ag-charts|@ag-grid)/.test(path.replace(/^node_modules\//, '')));
  expect(installed).toContain('node_modules/ag-grid-community');
  expect(packages['node_modules/ag-grid-community'].version).toMatch(/^37\./);
  expect(packages['node_modules/ag-grid-community'].license).toBe('MIT');
  expect(installed.filter((path) => path.includes('enterprise'))).toEqual([]);
});
