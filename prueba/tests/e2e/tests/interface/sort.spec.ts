import {expect, type Locator, type Page} from '@playwright/test';
import {test} from '../login/login';
import {issuePolicy} from '../policies/endorsements';
import {day, json, REFERENCE_DATA} from '../quotes/quotes';
import {different, picture, pixels} from './pixels';
import {COMPUTER, dataRows, doubleText, grid, LISTS, PHONE, POLICIES, QUOTES, settled, SIZES, type List} from './pages';
import {COLOUR} from './theme';

/** The columns of the story, with their value of `sort`. */
const SORTS = new Map<List, Record<string, string>>([
  [QUOTES, {
    'Business name': 'BUSINESS_NAME', 'Insured value': 'INSURED_VALUE', 'Annual premium': 'ANNUAL_PREMIUM', 'Start date': 'START_DATE',
    'Valid until': 'VALID_UNTIL',
  }],
  [POLICIES, {'Policy number': 'NUMBER', 'Business name': 'BUSINESS_NAME', 'Term start': 'TERM_START', 'Term end': 'TERM_END'}],
]);
const sortsOf = (list: List): Record<string, string> => SORTS.get(list)!;

/** What was asked, or what the address says. Without a direction a sort is ascending. The first page may be named or not. */
type Asked = {q: string; status: string; page: string; sort: string; direction: string};
const NOTHING: Asked = {q: '', status: '', page: '0', sort: '', direction: ''};

function read(address: string): Asked {
  const found = {...NOTHING, ...Object.fromEntries(new URL(address).searchParams)};
  return {
    q: found.q, status: found.status, page: found.page, sort: found.sort,
    direction: found.direction || (found.sort ? 'ASC' : ''),
  };
}

const label = ({q, status, page, sort, direction}: Asked): string =>
  [sort || 'NEWEST', direction || 'FIRST', status || 'ALL', q || 'NO-TEXT', page].join(' ');
const answered = (page: Page, asked: Asked): Locator => page.getByRole('main').getByText(`${label(asked)} row 1`, {exact: true});

/** Answers in the browser. The name of each row says what was asked. `hold` can make an answer wait. */
async function answer(page: Page, list: List, hold: (asked: Asked) => Promise<void> | undefined = () => undefined): Promise<Asked[]> {
  const all: Asked[] = [];
  await page.route('**/api/v1/reference-data', (route) => route.fulfill(json(REFERENCE_DATA)));
  await page.route((url) => url.pathname === list.api, async (route) => {
    const asked = read(route.request().url());
    all.push(asked);
    await hold(asked);
    const items = Array.from({length: 4}, (_, index) => ({...list.row(index), businessName: `${label(asked)} row ${index + 1}`}));
    // The page may have cancelled the request.
    await route.fulfill(json({items, page: Number(asked.page), size: 20, totalItems: 45, totalPages: 3})).catch(() => {});
  });
  return all;
}

const open = (page: Page, list: List, parameters: Partial<Asked> = {}) =>
  page.goto(`${list.path}?${new URLSearchParams(parameters as Record<string, string>)}`);

const heading = (page: Page, name: string): Locator => grid(page).getByRole('columnheader', {name, exact: true});
const headings = (page: Page): Locator => grid(page).getByRole('columnheader');
const statusOf = (page: Page): Locator => page.getByRole('main').getByRole('combobox', {name: 'Status', exact: true});
const next = (page: Page): Locator => page.getByRole('button', {name: 'Next', exact: true});

/** The rows are the answer to this and in its order, the address says the same, and the header shows it. */
async function expectOrder(page: Page, list: List, asked: Asked): Promise<void> {
  await expect(answered(page, asked)).toBeVisible();
  await expect(dataRows(page)).toContainText([1, 2, 3, 4].map((row) => `${label(asked)} row ${row}`));
  expect(read(page.url())).toEqual(asked);
  for (const [name, sort] of Object.entries(sortsOf(list))) {
    if (await heading(page, name).count() > 0) {
      const way = asked.direction === 'DESC' ? 'descending' : 'ascending';
      await expect(heading(page, name), name).toHaveAttribute('aria-sort', sort === asked.sort ? way : 'none');
    }
  }
}

function consoleOf(page: Page): string[] {
  const written: string[] = [];
  page.on('console', (message) => written.push(`${message.type()}: ${message.text()}`));
  page.on('pageerror', (error) => written.push(`error: ${error.message}`));
  return written;
}

for (const list of LISTS) {
  const filters = {...NOTHING, ...list.filters};
  const [[firstColumn, firstSort], [secondColumn, secondSort]] = Object.entries(sortsOf(list));

  for (const [column, sort] of Object.entries(sortsOf(list))) {
    test(`S19_AC3 ${list.heading}: three clicks on ${column} sort up, down and newest first, from the first page and with the filters`, async ({page}) => {
      const written = consoleOf(page);
      const asked = await answer(page, list);
      const expected: Asked[] = [];
      for (const start of [{...filters, page: '1'}, {...filters, page: '2'}]) {
        // Each round starts at another page, so that also the third click has one to leave.
        await open(page, list, start);
        await expectOrder(page, list, start);
        expected.push(start);
        for (const direction of ['ASC', 'DESC', '']) {
          await heading(page, column).click();
          const now = {...filters, sort: direction && sort, direction};
          await expectOrder(page, list, now);
          expected.push(now);
          if (direction === 'DESC') {
            await next(page).click();
            const second = {...now, page: '1'};
            await expectOrder(page, list, second);
            expected.push(second);
          }
        }
        // For newest first neither of the two is in the address.
        expect([...new URL(page.url()).searchParams.keys()]).not.toEqual(expect.arrayContaining(['sort']));
        expect([...new URL(page.url()).searchParams.keys()]).not.toEqual(expect.arrayContaining(['direction']));
      }
      await settled(page);
      expect(asked, 'one request for each change').toEqual(expected);
      expect(written).toEqual([]);
    });
  }

  test(`S19_AC3 ${list.heading}: another column replaces the order, and starts with ascending`, async ({page}) => {
    const asked = await answer(page, list);
    await open(page, list, {sort: firstSort, direction: 'DESC', page: '1'});
    const first = {...NOTHING, sort: firstSort, direction: 'DESC', page: '1'};
    await expectOrder(page, list, first);
    await heading(page, secondColumn).click();
    const second = {...NOTHING, sort: secondSort, direction: 'ASC'};
    await expectOrder(page, list, second);
    await settled(page);
    expect(asked).toEqual([first, second]);
  });

  test(`S19_AC3 ${list.heading}: a new status goes to the first page and keeps the order, and so do the pages`, async ({page}) => {
    const asked = await answer(page, list);
    const [[firstStatus], [secondStatus, secondText]] = Object.entries(list.statuses);
    const start = {...NOTHING, status: firstStatus, sort: secondSort, direction: 'DESC', page: '1'};
    await open(page, list, start);
    await expectOrder(page, list, start);
    const steps: [() => Promise<unknown>, Partial<Asked>][] = [
      [() => statusOf(page).selectOption({label: secondText}), {status: secondStatus, page: '0'}],
      [() => next(page).click(), {status: secondStatus, page: '1'}],
      [() => next(page).click(), {status: secondStatus, page: '2'}],
      [() => page.getByRole('button', {name: 'Previous', exact: true}).click(), {status: secondStatus, page: '1'}],
      [() => statusOf(page).selectOption({label: 'All'}), {status: '', page: '0'}],
    ];
    const expected = [start];
    for (const [step, change] of steps) {
      await step();
      expected.push({...start, ...change});
      await expectOrder(page, list, {...start, ...change});
    }
    await settled(page);
    expect(asked).toEqual(expected);
  });

  test(`S19_AC3 ${list.heading}: the order survives a reload and the back button`, async ({page}) => {
    await answer(page, list);
    await open(page, list, list.filters);
    const orders = [
      filters, {...filters, sort: firstSort, direction: 'ASC'}, {...filters, sort: firstSort, direction: 'DESC'},
      {...filters, sort: secondSort, direction: 'ASC'},
    ];
    await expectOrder(page, list, orders[0]);
    for (const [column, order] of [[firstColumn, orders[1]], [firstColumn, orders[2]], [secondColumn, orders[3]]] as const) {
      await heading(page, column).click();
      await expectOrder(page, list, order);
    }
    await page.reload();
    await expectOrder(page, list, orders[3]);
    for (const order of [orders[2], orders[1], orders[0]]) {
      await page.goBack();
      await expectOrder(page, list, order);
    }
    await page.goForward();
    await expectOrder(page, list, orders[1]);
    // The next click goes on from the order of the address.
    await heading(page, firstColumn).click();
    await expectOrder(page, list, orders[2]);
  });

  for (const size of [COMPUTER, PHONE]) {
    test(`S19_AC3 ${list.heading}, ${size.width} px: Enter three times on a header gives the three orders, and the focus stays`, async ({page}) => {
      await page.setViewportSize(size);
      await answer(page, list);
      await open(page, list);
      await expectOrder(page, list, NOTHING);
      await settled(page);
      const inGrid = () => grid(page).evaluate((element) => element.contains(document.activeElement));
      for (let presses = 0; presses < 20 && !(await inGrid()); presses++) {
        await page.keyboard.press('Tab');
      }
      // The headers come before the cells. The arrows move between them, also over one that cannot be sorted.
      await expect(headings(page).first()).toBeFocused();
      const names = (await headings(page).allInnerTexts()).map((text) => text.replace(/\s+/g, ' ').trim());
      const sortable = names.filter((name) => name in sortsOf(list));
      expect(sortable.length).toBeGreaterThanOrEqual(2);
      const target = names.indexOf(sortable[1]);
      for (let index = 1; index <= target; index++) {
        await page.keyboard.press('ArrowRight');
        await expect(headings(page).nth(index)).toBeFocused();
      }

      for (const direction of ['ASC', 'DESC', '']) {
        await page.keyboard.press('Enter');
        await expectOrder(page, list, {...NOTHING, sort: direction && sortsOf(list)[sortable[1]], direction});
        await expect(headings(page).nth(target)).toBeFocused();
        await settled(page);
        await expect(headings(page).nth(target)).toBeFocused();
        await expect(headings(page).nth(target)).toBeInViewport();
      }
      // One stop of Tab for all the headers.
      await page.keyboard.press('Tab');
      await expect(headings(page).and(page.locator(':focus'))).toHaveCount(0);
    });
  }

  test(`S19_AC3 ${list.heading}: only a sort puts the focus on a header, not the next page, a status or the back button`, async ({page}) => {
    await answer(page, list);
    await open(page, list);
    await expectOrder(page, list, NOTHING);
    const focused = headings(page).and(page.locator(':focus'));
    const sorted = {...NOTHING, sort: secondSort, direction: 'ASC'};
    const [[status, text]] = Object.entries(list.statuses);
    const steps: [() => Promise<unknown>, Asked][] = [
      [() => next(page).click(), {...sorted, page: '1'}],
      [() => statusOf(page).selectOption({label: text}), {...sorted, status}],
      [() => page.goBack(), {...sorted, page: '1'}],
      [() => page.goBack(), sorted],
    ];
    await heading(page, secondColumn).focus();
    await page.keyboard.press('Enter');
    await expectOrder(page, list, sorted);
    await expect(heading(page, secondColumn)).toBeFocused();
    for (const [step, order] of steps) {
      await step();
      await expectOrder(page, list, order);
      await settled(page);
      await expect(focused).toHaveCount(0);
    }
  });

  test(`S19_AC3 ${list.heading}: a slow older answer never replaces the one of a newer order`, async ({page}) => {
    let release = () => {};
    const held = new Promise<void>((done) => (release = done));
    let left = () => {};
    const late = new Promise<void>((done) => (left = done));
    const old = {...NOTHING, sort: firstSort, direction: 'ASC'};
    const asked = await answer(page, list, (one) => (one.sort === firstSort ? held.then(left) : undefined));
    await open(page, list);
    await expectOrder(page, list, NOTHING);
    await heading(page, firstColumn).click();
    await expect.poll(() => asked).toContainEqual(old);
    // Back to newest first before the answer comes, and then another column.
    await page.goBack();
    await expectOrder(page, list, NOTHING);
    await heading(page, secondColumn).click();
    const newer = {...NOTHING, sort: secondSort, direction: 'ASC'};
    await expectOrder(page, list, newer);

    release();
    await late;
    await settled(page);
    await expectOrder(page, list, newer);
    await expect(answered(page, old)).toHaveCount(0);
  });

  test(`S19_AC2 ${list.heading}: a wrong order in the address shows the error of the API, and the header leads out`, async ({page}) => {
    for (const wrong of [{sort: 'STATUS'}, {sort: secondSort, direction: 'UP'}]) {
      // The running API answers.
      await open(page, list, wrong);
      await expect(page.getByRole('main').getByRole('alert')).toHaveText('Some values are not valid. Check them and try again.');
      await expect(grid(page)).toHaveCount(0);
      await page.getByRole('navigation').getByRole('link', {name: list.heading, exact: true}).click();
      await expect(page.getByRole('main').getByRole('alert')).toHaveCount(0);
      expect(new URL(page.url()).search).toBe('');
    }
  });

  test(`S19_AC4 ${list.heading}: only the columns that can be sorted say and look so`, async ({page}) => {
    const asked = await answer(page, list);
    await open(page, list);
    await expectOrder(page, list, NOTHING);
    await expect(headings(page)).toHaveText(list.columns);
    const cursor = (name: string) => heading(page, name).evaluate((element) => {
      const {left, top, width, height} = element.getBoundingClientRect();
      return getComputedStyle(document.elementFromPoint(left + width / 2, top + height / 2)!).cursor;
    });
    const others = list.columns.filter((name) => !(name in sortsOf(list)));
    expect(others).toContain('Status');
    for (const name of others) {
      await expect(heading(page, name), name).not.toHaveAttribute('aria-sort');
      expect(await cursor(name), name).not.toBe('pointer');
      await heading(page, name).click();
      await heading(page, name).focus();
      await page.keyboard.press('Enter');
    }
    for (const name of Object.keys(sortsOf(list))) {
      await expect(heading(page, name), name).toHaveAttribute('aria-sort', 'none');
      expect(await cursor(name), name).toBe('pointer');
    }
    // A click that did something would be here before the one that does.
    await heading(page, secondColumn).click();
    const sorted = {...NOTHING, sort: secondSort, direction: 'ASC'};
    await expectOrder(page, list, sorted);
    for (const name of others) {
      await expect(heading(page, name), name).not.toHaveAttribute('aria-sort');
    }
    expect(asked).toEqual([NOTHING, sorted]);
  });
}

test('S19_AC3 Policies: a new text goes to the first page and keeps the order', async ({page}) => {
  const asked = await answer(page, POLICIES);
  const start = {...NOTHING, q: 'corner', status: 'ACTIVE', sort: 'TERM_END', direction: 'DESC', page: '1'};
  await open(page, POLICIES, start);
  await expectOrder(page, POLICIES, start);
  const text = page.getByRole('searchbox', {name: 'Policy number or business name', exact: true});
  await text.fill('harbour');
  await expectOrder(page, POLICIES, {...start, q: 'harbour', page: '0'});
  await text.fill('');
  await expectOrder(page, POLICIES, {...start, q: '', page: '0'});
  await settled(page);
  expect(asked).toEqual([start, {...start, q: 'harbour', page: '0'}, {...start, q: '', page: '0'}]);
});

test('S19_AC3 Policies: on a phone, which has no column for the name, an address with its order still works', async ({page}) => {
  await page.setViewportSize(PHONE);
  const asked = await answer(page, POLICIES);
  const byName = {...NOTHING, sort: 'BUSINESS_NAME', direction: 'DESC'};
  await open(page, POLICIES, {sort: 'BUSINESS_NAME', direction: 'DESC'});
  await expectOrder(page, POLICIES, byName);
  await expect(heading(page, 'Business name')).toHaveCount(0);
  await heading(page, 'Term end').click();
  await expectOrder(page, POLICIES, {...NOTHING, sort: 'TERM_END', direction: 'ASC'});
  expect(asked).toEqual([byName, {...NOTHING, sort: 'TERM_END', direction: 'ASC'}]);
});

// With the running API

/** The names of these rows, in the order of the page. */
const namesOf = async (page: Page, part: string): Promise<string[]> =>
  (await dataRows(page).filter({hasText: part}).allInnerTexts()).map((text) => /(?:alpha|Beta|gamma)$/m.exec(text)?.[0] ?? text);

test('S19_AC3 Policies: the running application sorts by a click', async ({page, request}) => {
  const part = `Sorted ${Date.now()}`;
  for (const name of ['Beta', 'gamma', 'alpha']) {
    await issuePolicy(request, `${part} ${name}`);
  }
  await page.goto(`/policies?q=${encodeURIComponent(part)}`);
  await expect.poll(() => namesOf(page, part)).toEqual(['alpha', 'gamma', 'Beta']);
  await heading(page, 'Business name').click();
  await expect.poll(() => namesOf(page, part)).toEqual(['alpha', 'Beta', 'gamma']);
  await heading(page, 'Business name').click();
  await expect.poll(() => namesOf(page, part)).toEqual(['gamma', 'Beta', 'alpha']);
  await heading(page, 'Business name').click();
  await expect.poll(() => namesOf(page, part)).toEqual(['alpha', 'gamma', 'Beta']);
});

test('S19_AC3 Quotes: the running application sorts by a click', async ({page, request}) => {
  // The first names of all, and a later run comes before an earlier one, so the three are on the first page.
  const part = `!!! ${10_000_000_000_000 - Date.now()}`;
  for (const name of ['Beta', 'gamma', 'alpha']) {
    const created = await request.post('/api/v1/quotes', {
      data: {businessName: `${part} ${name}`, businessType: 'RETAIL_SHOP', insuredValue: '300000.00', startDate: day(5)},
    });
    expect(created.status()).toBe(201);
  }
  await page.goto('/quotes');
  await heading(page, 'Business name').click();
  await expect.poll(() => namesOf(page, part)).toEqual(['alpha', 'Beta', 'gamma']);
  await expect(heading(page, 'Business name')).toHaveAttribute('aria-sort', 'ascending');
});

// The sign of the order

const SIGN = '.ag-icon, svg';

/** What is wrong with the headers while one is sorted, by their places. The sign is the icon of the grid. */
function signProblems(page: Page, sorted: string): Promise<string[]> {
  return headings(page).evaluateAll((cells, {sorted, SIGN}) => cells.flatMap((cell) => {
    // The grid also has the number of the order in it, hidden.
    const name = (cell as HTMLElement).innerText.replace(/\s+/g, ' ').trim();
    const signs = Array.from(cell.querySelectorAll(SIGN)).filter((one) => !one.parentElement!.closest(SIGN)
      && one.checkVisibility({opacityProperty: true, visibilityProperty: true}) && one.getBoundingClientRect().width > 0);
    const texts = document.createTreeWalker(cell, NodeFilter.SHOW_TEXT);
    const lines: DOMRect[] = [];
    while (texts.nextNode()) {
      if (texts.currentNode.textContent!.trim() && texts.currentNode.parentElement!.checkVisibility({visibilityProperty: true})) {
        const range = document.createRange();
        range.selectNodeContents(texts.currentNode);
        lines.push(...Array.from(range.getClientRects()).filter(({width, height}) => width > 0 && height > 0));
      }
    }
    const room = cell.getBoundingClientRect();
    const out = (box: DOMRect) => Math.max(room.left - box.left, box.right - room.right, room.top - box.top, box.bottom - room.bottom);
    const problems: string[] = [];
    if (signs.length !== (name === sorted ? 1 : 0)) {
      problems.push(`${name}: ${signs.length} signs`);
    }
    // Half a pixel is only how the browser rounds.
    for (const line of lines) {
      if (out(line) > 0.5) {
        problems.push(`${name}: the text is ${out(line).toFixed(1)} px out of the header`);
      }
    }
    for (const sign of signs.map((one) => one.getBoundingClientRect())) {
      if (out(sign) > 0.5) {
        problems.push(`${name}: the sign is ${out(sign).toFixed(1)} px out of the header`);
      }
    }
    return problems;
  }), {sorted, SIGN});
}

/**
 * How many pixels of its text the sign of a header covers. By what is drawn and not by the boxes, because both have empty edges: apart,
 * the text and the sign change as many pixels of the empty header as together. Fewer together means that one is over the other.
 */
async function coveredPixels(page: Page, name: string): Promise<{covered: number; text: number; sign: number}> {
  const area = (await heading(page, name).boundingBox())!;
  const without = async (...styles: string[]): Promise<Buffer> => {
    await page.evaluate((styles) => {
      const sheet = new CSSStyleSheet();
      sheet.replaceSync(styles.join('\n'));
      // A copy: the list itself changes with the document.
      const before = [...document.adoptedStyleSheets];
      document.adoptedStyleSheets = [...before, sheet];
      Object.assign(window, {asBefore: () => (document.adoptedStyleSheets = before)});
    }, styles);
    const drawn = await picture(page, area);
    await page.evaluate(() => {
      (window as unknown as {asBefore: () => void}).asBefore();
    });
    return drawn;
  };
  const NO_SIGN = `[role=columnheader] :is(${SIGN}) { visibility: hidden !important; }`;
  const NO_TEXT = '[role=columnheader], [role=columnheader] * { -webkit-text-fill-color: transparent !important; }';
  const empty = await without(NO_SIGN, NO_TEXT);
  const [text, sign, both] = [
    await different(page, empty, await without(NO_SIGN)), await different(page, empty, await without(NO_TEXT)),
    await different(page, empty, await without()),
  ];
  return {covered: text + sign - both, text, sign};
}

/** A premium above €9,999.99 gives the columns of a phone other widths. */
const WITH_USUAL_PREMIUMS: List = {
  ...QUOTES, heading: 'Quotes with usual premiums', row: (index) => ({...QUOTES.row(index), annualPremium: '9999.99'}),
};
SORTS.set(WITH_USUAL_PREMIUMS, sortsOf(QUOTES));

for (const list of [QUOTES, WITH_USUAL_PREMIUMS, POLICIES]) {
  for (const size of SIZES) {
    for (const text of [100, 200]) {
      test(`S19_AC4 ${list.heading}, ${size.width} px, text at ${text}%: the sign covers no text and no header is cut`, async ({page}) => {
        test.slow();
        const written = consoleOf(page);
        await page.setViewportSize(size);
        if (text === 200) {
          await doubleText(page);
        }
        await answer(page, list);
        await open(page, list);
        await expectOrder(page, list, NOTHING);
        const columns = Object.entries(sortsOf(list));
        const found: Record<string, string[]> = {};
        for (const [column, sort] of columns) {
          if (await heading(page, column).count() === 0) {
            // Only the name of a policy, in a narrow grid.
            expect([list, column]).toEqual([POLICIES, 'Business name']);
            continue;
          }
          for (const direction of ['ASC', 'DESC']) {
            await heading(page, column).click();
            await expectOrder(page, list, {...NOTHING, sort, direction});
            await settled(page);
            await heading(page, column).scrollIntoViewIfNeeded();
            const {covered, text: letters, sign} = await coveredPixels(page, column);
            // Both are really drawn: a picture of nothing would have nothing covered.
            expect(Math.min(letters, sign), `${column}: ${letters} pixels of text and ${sign} of the sign`).toBeGreaterThan(10);
            found[`${column} ${direction}`] = [
              ...await signProblems(page, column),
              // Two pixels may be the soft edges of a letter and the sign next to each other.
              ...(covered > 2 ? [`the sign covers ${covered} pixels of the text`] : []),
            ];
          }
        }
        expect(Object.keys(found).length).toBeGreaterThanOrEqual(6);
        expect(Object.fromEntries(Object.entries(found).filter(([, problems]) => problems.length > 0))).toEqual({});
        expect(written).toEqual([]);
      });
    }
  }
}

for (const list of LISTS) {
  test(`S19_AC4 ${list.heading}: the sign of ascending is not the one of descending`, async ({page}) => {
    await answer(page, list);
    await open(page, list);
    await expectOrder(page, list, NOTHING);
    const [column, sort] = Object.entries(sortsOf(list))[1];
    const pictures: Buffer[] = [];
    for (const direction of ['ASC', 'DESC', '', 'ASC']) {
      await heading(page, column).click();
      await expectOrder(page, list, {...NOTHING, sort: direction && sort, direction});
      await settled(page);
      const sign = heading(page, column).locator(SIGN).filter({visible: true});
      await expect(sign).toHaveCount(direction ? 1 : 0);
      if (direction) {
        // Without the mouse over the header, which can change its colour.
        await page.mouse.move(0, 0);
        pictures.push(await picture(page, (await sign.boundingBox())!));
      }
    }
    expect(await different(page, pictures[0], pictures[1]), 'pixels that change with the direction').toBeGreaterThan(10);
    expect(await different(page, pictures[0], pictures[2]), 'pixels that change between two times of ascending').toBe(0);
  });
}

// The line below the sorted header

/** A header in a picture. `bottom` is the first row of pixels below it, and `textBottom` the end of the box of its lowest line of text. */
type Header = {name: string; left: number; right: number; bottom: number; textBottom: number};
type DrawnHeaders = {width: number; data: number[]; headers: Header[]};

/** The height of the line at 100%. */
const LINE = 3;
/** The width of the shadow for more to the side, at 100%. */
const SHADOW = 16;

/** The same colour for an eye, as in `different`. */
function same(one: DrawnHeaders, at: number, other: number[]): boolean {
  return other.every((value, colour) => Math.abs(one.data[at * 4 + colour] - value) < 20);
}
const colours = (hex: string): number[] => [1, 3, 5].map((start) => Number.parseInt(hex.slice(start, start + 2), 16));
// Their contrast is 5.6, so whatever looks like the first on the second has more than the 3 that a person needs.
const [PRIMARY, PLAIN] = [colours(COLOUR.main), colours(COLOUR.tableHeader)];

/** The columns of pixels of a header, without the first and the last, where the browser rounds. */
const across = ({left, right}: Header): number[] => Array.from({length: right - left - 2}, (_, index) => left + 1 + index);
const headerOf = ({headers}: DrawnHeaders, name: string): Header => headers.find((header) => header.name === name)!;

/** The visible part of all headers and one row of pixels below them, with this column in the middle, and without the mouse and the focus. */
async function drawnHeaders(page: Page, column: string): Promise<DrawnHeaders> {
  await page.mouse.move(0, 0);
  const {clip, headers} = await headings(page).evaluateAll(async (cells, column) => {
    (document.activeElement as HTMLElement).blur();
    const nameOf = (cell: Element) => (cell as HTMLElement).innerText.replace(/\s+/g, ' ').trim();
    cells.find((cell) => nameOf(cell) === column)?.scrollIntoView({block: 'center', inline: 'center', behavior: 'instant'});
    // What follows the scroll is drawn in the next frame.
    await new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done)));
    const boxes = cells.map((cell) => cell.getBoundingClientRect());
    const room = cells[0].closest('[role=grid]')!.getBoundingClientRect();
    const [left, right] = [Math.ceil(room.left), Math.floor(room.right)];
    const top = Math.round(Math.min(...boxes.map((box) => box.top)));
    const bottom = Math.round(Math.max(...boxes.map((box) => box.bottom)));
    const textBottom = (cell: Element) => {
      const texts = document.createTreeWalker(cell, NodeFilter.SHOW_TEXT);
      const ends: number[] = [];
      while (texts.nextNode()) {
        if (texts.currentNode.textContent!.trim() && texts.currentNode.parentElement!.checkVisibility({visibilityProperty: true})) {
          const range = document.createRange();
          range.selectNodeContents(texts.currentNode);
          ends.push(...Array.from(range.getClientRects(), (box) => box.bottom - top));
        }
      }
      return Math.max(...ends);
    };
    return {
      clip: {x: left, y: top, width: right - left, height: bottom - top + 1},
      headers: cells.map((cell, index) => ({
        name: nameOf(cell), textBottom: textBottom(cell), bottom: Math.round(boxes[index].bottom) - top,
        left: Math.max(left, Math.round(boxes[index].left)) - left, right: Math.min(right, Math.round(boxes[index].right)) - left,
      })).filter((header) => header.right - header.left > 2),
    };
  }, column);
  return {...await pixels(page, clip), headers};
}

/** Where the bottom edge of a header is empty with newest first. The shadow for more to the side may lie over the rest. */
const emptyEdge = (newest: DrawnHeaders, name: string, scale: number): number[] => {
  const header = headerOf(newest, name);
  return across(header).filter((x) => Array.from({length: LINE * scale}, (_, row) => header.bottom - 1 - row)
    .every((y) => same(newest, y * newest.width + x, PLAIN)));
};

/** With newest first no header has a line, also not one that is always there. */
const newestProblems = (newest: DrawnHeaders, scale: number): string[] => newest.headers.flatMap((header) => {
  const empty = new Set(emptyEdge(newest, header.name, scale));
  const drawn = across(header).filter((x) => !empty.has(x) && x >= SHADOW * scale && x < newest.width - SHADOW * scale);
  return drawn.length > 0 ? [`${header.name}: something is drawn along ${drawn.length} px of its edge`] : [];
});

/** The headers whose bottom edge is not the one of the other picture, twice as high as the line. Their heights may be different. */
const edgeProblems = (now: DrawnHeaders, before: DrawnHeaders, scale: number, names: string[]): string[] => names.flatMap((name) => {
  const [header, old] = [headerOf(now, name), headerOf(before, name)];
  if (!header || !old || header.left !== old.left || header.right !== old.right) {
    return [`${name}: it is not where it was`];
  }
  const rows = Array.from({length: 2 * LINE * scale + 1}, (_, row) => row);
  const changed = across(header).filter((x) => rows.some((row) => {
    const at = ((old.bottom - row) * before.width + x) * 4;
    return !same(now, (header.bottom - row) * now.width + x, before.data.slice(at, at + 3));
  }));
  return changed.length > 0 ? [`${name}: its edge changed along ${changed.length} px`] : [];
});

/** What is wrong with the line of the sorted header, by what is drawn. */
function lineProblems(now: DrawnHeaders, newest: DrawnHeaders, scale: number, name: string): string[] {
  const [header, old] = [headerOf(now, name), headerOf(newest, name)];
  if (!header) {
    return [`${name}: it is not in the picture`];
  }
  const isLine = (x: number, y: number) => y >= 0 && same(now, y * now.width + x, PRIMARY);
  // The border below the headers may be a part of the line.
  const heights = emptyEdge(newest, name, scale).map((x) => {
    const start = isLine(x, header.bottom) ? header.bottom : header.bottom - 1;
    let end = start;
    while (isLine(x, end)) {
      end--;
    }
    return start - end;
  });
  const low = heights.filter((height) => height < LINE * scale);
  if (low.length > 0 || heights.length === 0) {
    return [`${name}: ${low.length} of ${heights.length} px of its edge have no line of ${LINE * scale} px, the lowest has ${Math.min(...heights)}`];
  }
  // With newest first nothing else is drawn, so the lowest pixel is the end of a letter, and the sorted text ends as far above the end of its box.
  let ink = old.bottom - 1;
  while (ink > 0 && across(old).every((x) => same(newest, ink * newest.width + x, PLAIN))) {
    ink--;
  }
  const [text, line] = [header.textBottom - old.textBottom + ink + 1, header.bottom - Math.max(...heights)];
  return text > line ? [`${name}: its text ends ${(text - line).toFixed(1)} px below the start of the line`] : [];
}

for (const list of LISTS) {
  for (const text of [100, 200]) {
    test(`S19_AC4 ${list.heading}, text at ${text}%: a line below the whole header marks the sorted column, and no other`, async ({page}) => {
      // One login for the three widths. Each one goes on after a problem in another.
      test.slow();
      const scale = text / 100;
      if (text === 200) {
        await doubleText(page);
      }
      await answer(page, list);
      const found: string[] = [];
      let measured = 0;
      /** The page can still be drawing, so it is looked at until it is right. */
      const look = async (when: string, column: string, problems: (now: DrawnHeaders) => string[]): Promise<DrawnHeaders> => {
        let now!: DrawnHeaders;
        let wrong: string[] = [];
        await expect(async () => {
          now = await drawnHeaders(page, column);
          wrong = problems(now);
          expect(wrong).toEqual([]);
        }).toPass({timeout: 3_000, intervals: [100]}).catch((error: unknown) => {
          if (wrong.length === 0) {
            throw error;
          }
        });
        found.push(...wrong.map((problem) => `${when}: ${problem}`));
        measured++;
        return now;
      };

      for (const size of SIZES) {
        await page.setViewportSize(size);
        await open(page, list);
        await expectOrder(page, list, NOTHING);
        await settled(page);
        const names = (await headings(page).allInnerTexts()).map((name) => name.replace(/\s+/g, ' ').trim());
        const before = found.length;
        for (const [column, sort] of Object.entries(sortsOf(list)).filter(([name]) => names.includes(name))) {
          const when = `${size.width} px, ${column}`;
          const newest = await look(`${when}, newest first`, column, (now) => newestProblems(now, scale));
          const visible = newest.headers.map(({name}) => name);
          const others = visible.filter((name) => name !== column);
          const pictures: DrawnHeaders[] = [];
          for (const direction of ['ASC', 'DESC']) {
            await heading(page, column).click();
            await expectOrder(page, list, {...NOTHING, sort, direction});
            pictures.push(await look(`${when} ${direction}`, column, (now) => [
              ...lineProblems(now, newest, scale, column), ...edgeProblems(now, newest, scale, others),
              ...(pictures.length > 0 ? edgeProblems(now, pictures[0], scale, [column]) : []),
            ]));
          }
          await heading(page, column).click();
          await expectOrder(page, list, NOTHING);
          await look(`${when}, after the third click`, column, (now) => edgeProblems(now, newest, scale, visible));
          if (found.length > before) {
            // The other columns would only say it again, slowly.
            break;
          }
        }
      }
      expect(found).toEqual([]);
      // Four pictures of each column. Only the list of policies has fewer in a narrow grid, without the name.
      const narrow = text === 200 ? 3 : 1;
      expect(measured).toBe(4 * (3 * Object.keys(sortsOf(list)).length - (list === POLICIES ? narrow : 0)));
    });
  }
}
