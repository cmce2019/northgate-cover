import {expect, test, type Locator} from '@playwright/test';
import {detail} from '../quotes/quotes';
import {
  dataRows, openList, openPolicyWith, openQuoteWith, POLICIES, POLICY_STATUSES, QUOTE_STATUSES, QUOTES, type List,
} from './pages';

/**
 * The colours of the label inside a cell or a description: of its text, its background, its border and what CSS adds.
 * The cell itself does not count, so a plain text has none.
 */
function labelColours(around: Locator): Promise<string> {
  return around.evaluate((container) => {
    const colours = Array.from(container.querySelectorAll('*')).flatMap((element) =>
      ['', '::before', '::after'].flatMap((part) => {
        const style = getComputedStyle(element, part || null);
        if (part && (style.content === 'none' || style.content === 'normal')) {
          return [];
        }
        const ownText = Array.from(element.childNodes).some((node) => node.nodeType === Node.TEXT_NODE && node.textContent!.trim());
        const transparent = /^transparent$|, 0\)$|\/ 0\)$/.test(style.backgroundColor);
        return [
          ...(ownText && !part ? [`text ${style.color}`] : []),
          ...(transparent ? [] : [`background ${style.backgroundColor}`]),
          ...(parseFloat(style.borderTopWidth) > 0 ? [`border ${style.borderTopColor}`] : []),
        ];
      }));
    return Array.from(new Set(colours)).sort().join(', ');
  });
}

/** The colours of the label of each status, by its text, on the first rows of a list. */
async function coloursInList(rows: Locator, list: List): Promise<Record<string, string>> {
  const colours: Record<string, string> = {};
  for (const [index, text] of Object.values(list.statuses).entries()) {
    const cell = rows.nth(index).getByRole('gridcell', {name: text, exact: true});
    await expect(cell).toHaveText(text);
    colours[text] = await labelColours(cell);
  }
  return colours;
}

function expectOwnColours(colours: Record<string, string>): void {
  for (const [text, colour] of Object.entries(colours)) {
    expect(colour, `the colours of ${text}`).not.toBe('');
  }
  expect(new Set(Object.values(colours)).size, JSON.stringify(colours, null, 2)).toBe(Object.keys(colours).length);
}

const PAGES = [
  {list: QUOTES, statuses: QUOTE_STATUSES, open: openQuoteWith, one: 'quote'},
  {list: POLICIES, statuses: POLICY_STATUSES, open: openPolicyWith, one: 'policy'},
];

for (const {list, statuses, open, one} of PAGES) {
  test(`S18_AC3 each status of a ${one} has its own colour on its page, always next to its text`, async ({page}) => {
    const colours: Record<string, string> = {};
    for (const [status, text] of Object.entries(statuses)) {
      await open(page, status);
      await expect(detail(page, 'Status')).toHaveText(text);
      colours[text] = await labelColours(detail(page, 'Status'));
    }
    expectOwnColours(colours);
  });

  test(`S18_AC3 the list says each status of a ${one} with the text and the colour of its page`, async ({page}) => {
    await openList(page, list);
    const inList = await coloursInList(dataRows(page), list);
    expectOwnColours(inList);
    // The same status in another row has the same colour, so the colour adds nothing to the text.
    const amount = Object.keys(statuses).length;
    const [first] = Object.values(statuses);
    expect(await labelColours(dataRows(page).nth(amount).getByRole('gridcell', {name: first, exact: true}))).toBe(inList[first]);

    for (const [status, text] of Object.entries(statuses)) {
      await open(page, status);
      await expect(detail(page, 'Status')).toHaveText(text);
      expect(await labelColours(detail(page, 'Status')), text).toBe(inList[text]);
    }
  });
}
