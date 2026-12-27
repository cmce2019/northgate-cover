import {expect, type Locator, type Page} from '@playwright/test';
import {test} from '../login/login';
import {movementsTable, scrollBox, versionsTable} from '../policies/history';
import {doubleText, openView, POLICY_WITH_HISTORY, settled, SIZES} from './pages';
import {different, picture} from './pixels';

// Playwright hides every scrollbar, also one that the page draws itself and that would be a good sign.
test.use({launchOptions: {ignoreDefaultArgs: ['--hide-scrollbars']}});

/** Left out of the comparison: a sign on the left says that there is something before, not that there is more to come. */
const LEFT = 48;

/** A Mac shows its scrollbar only for a moment after somebody scrolls. That is no sign for who has not scrolled yet. */
async function hidePassingScrollbar(box: Locator): Promise<void> {
  await box.evaluate((element) => {
    const {borderTopWidth, borderBottomWidth} = getComputedStyle(element);
    const room = (element as HTMLElement).offsetHeight - element.clientHeight - parseFloat(borderTopWidth) - parseFloat(borderBottomWidth);
    if (room < 1) {
      (element as HTMLElement).style.setProperty('scrollbar-width', 'none', 'important');
    }
  });
}

/** Scrolls the box and gives what is drawn on it and just around it. */
async function look(box: Locator, place: 'start' | 'end') {
  const area = await box.evaluate((element, {to, side}) => {
    element.scrollLeft = to === 'end' ? element.scrollWidth : 0;
    element.scrollIntoView({block: 'end'});
    const {left, right, top, bottom} = element.getBoundingClientRect();
    const from = Math.max(0, Math.floor(top) - 8);
    return {
      x: Math.ceil(left) + side, y: from, width: Math.floor(right - left) - side + 8, height: Math.min(Math.ceil(bottom) + 8, innerHeight) - from,
    };
  }, {to: place, side: LEFT});
  return picture(box.page(), area);
}

/** The texts and columns move with the table and always look different, so only what is drawn around them can be the sign. */
async function hideTexts(page: Page): Promise<void> {
  await page.evaluate(() => {
    const empty = new CSSStyleSheet();
    empty.replaceSync(`th, td { color: transparent !important; border-inline-color: transparent !important; }
      th *, td * { visibility: hidden !important; }`);
    document.adoptedStyleSheets = [...document.adoptedStyleSheets, empty];
  });
}

/**
 * Makes the table 4 px wider than its box and the empty space at the end of its rows: the least that cuts a text. It depends on no font.
 * With less only that empty space is hidden, and there is nothing more to see.
 */
async function hideEnd(table: Locator): Promise<void> {
  await table.evaluate((element) => {
    const space = Math.min(...Array.from(element.querySelectorAll('tr > :last-child'), (cell) => parseFloat(getComputedStyle(cell).paddingRight)));
    element.setAttribute('data-end', '');
    const wider = new CSSStyleSheet();
    wider.replaceSync(`[data-end][data-end] { table-layout: fixed !important; min-width: 0 !important; max-width: none !important;
        width: calc(100% + ${space + 4}px) !important; }
      [data-end] :is(th, td) { overflow: hidden !important; }`);
    document.adoptedStyleSheets = [...document.adoptedStyleSheets, wider];
  });
}

async function expectSign(box: Locator, name: string): Promise<void> {
  await hidePassingScrollbar(box);
  const start = await look(box, 'start');
  const end = await look(box, 'end');
  expect.soft(await different(box.page(), start, end), `pixels of the ${name} that change at the end`).toBeGreaterThan(100);
}

for (const size of SIZES) {
  for (const text of [100, 200]) {
    test(`S18_AC4 policy, ${size.width} px, text at ${text}%: a table that scrolls shows that there is more to see`, async ({page}) => {
      await page.setViewportSize(size);
      if (text === 200) {
        await doubleText(page);
      }
      await openView(page, POLICY_WITH_HISTORY);
      await hideTexts(page);
      for (const [name, table] of [['versions', versionsTable(page)], ['movements', movementsTable(page)]] as const) {
        const box = await scrollBox(table);
        if (box) {
          await expectSign(box, name);
        }
      }
    });

    test(`S18_AC4 policy, ${size.width} px, text at ${text}%: a table that hides only the end of a text shows it too`, async ({page}) => {
      await page.setViewportSize(size);
      if (text === 200) {
        await doubleText(page);
      }
      await openView(page, POLICY_WITH_HISTORY);
      await hideTexts(page);
      for (const [name, table] of [['versions', versionsTable(page)], ['movements', movementsTable(page)]] as const) {
        await hideEnd(table);
        // The page answers to the new width a moment later and moves the table. Then every pixel changes, also without a sign.
        await settled(page);
        const box = await scrollBox(table);
        expect(box, `the table of ${name} scrolls`).toBeTruthy();
        await expectSign(box!, name);
      }
    });
  }
}
