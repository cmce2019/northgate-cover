import {expect, test, type Locator} from '@playwright/test';
import {movementsTable, scrollBox, versionsTable} from '../policies/history';
import {doubleText, openView, POLICY_WITH_HISTORY, SIZES} from './pages';
import {different, pixels} from './pixels';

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
  return pixels(box.page(), area);
}

for (const size of SIZES) {
  for (const text of [100, 200]) {
    test(`S18_AC4 policy, ${size.width} px, text at ${text}%: a table that scrolls shows that there is more to see`, async ({page}) => {
      await page.setViewportSize(size);
      if (text === 200) {
        await doubleText(page);
      }
      await openView(page, POLICY_WITH_HISTORY);
      // The texts and columns move with the table and always look different, so only what is drawn around them can be the sign.
      await page.evaluate(() => {
        const empty = new CSSStyleSheet();
        empty.replaceSync(`th, td { color: transparent !important; border-inline-color: transparent !important; }
          th *, td * { visibility: hidden !important; }`);
        document.adoptedStyleSheets = [...document.adoptedStyleSheets, empty];
      });
      for (const [name, table] of [['versions', versionsTable(page)], ['movements', movementsTable(page)]] as const) {
        const box = await scrollBox(table);
        if (box) {
          await hidePassingScrollbar(box);
          const start = await look(box, 'start');
          expect.soft(different(start, await look(box, 'end')), `pixels of the ${name} that change at the end`).toBeGreaterThan(100);
        }
      }
    });
  }
}
