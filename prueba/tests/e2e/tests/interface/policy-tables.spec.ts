import {expect, type Locator, type Page} from '@playwright/test';
import {test} from '../login/login';
import {CANCELLED, openPage, REVERSED} from '../policies/cancellations';
import {ENDORSED} from '../policies/endorsements';
import {AUDIT_COLUMNS, MOVEMENT_COLUMNS, movementsTable, scrollBox, VERSION_COLUMNS, versionsTable} from '../policies/history';
import {POLICY} from '../policies/policies';
import {measure} from './measure';
import {COMPUTER, settled, TABLET} from './pages';

const [ISSUE, ENDORSEMENT, CANCELLATION] = CANCELLED.movements;
const AGENT = {id: 'agent-a', name: 'Isabel Martinez'};
const BUSINESS = 'Harbour Street Bakery and Coffee';
const NEW_STOCK = 'The shop rented the unit next door for its winter stock. The owner sent the new inventory.';
const CLOSED = 'The owner retires and closes the shop. No other business will use the premises.';

const written = <T extends {reason: string}>(movement: T, reason: string) => ({...movement, reason, recordedBy: AGENT});

/** The data of an ordinary day, in each state that a policy goes through. */
const EVERYDAY = {
  issued: {...POLICY, businessName: BUSINESS, movements: [written(ISSUE, ISSUE.reason)]},
  endorsed: {...ENDORSED, businessName: BUSINESS, movements: [written(ISSUE, ISSUE.reason), written(ENDORSEMENT, NEW_STOCK)]},
  cancelled: {
    ...CANCELLED, businessName: BUSINESS,
    movements: [written(ISSUE, ISSUE.reason), written(ENDORSEMENT, NEW_STOCK), written(CANCELLATION, CLOSED)],
  },
  'cancelled before its endorsement': {
    ...REVERSED, businessName: BUSINESS,
    movements: REVERSED.movements.map((movement, index) => written(movement, [ISSUE.reason, NEW_STOCK,
      `Reversal of the endorsement from 2027-06-24 (version 2): ${CLOSED}`, CLOSED][index])),
  },
};

/** Words and amounts that are broken inside. A hyphen may end a line, as in the ID of a quote, but not the minus of an amount. */
function brokenWords(table: Locator): Promise<string[]> {
  return table.evaluate((element) => {
    const broken: string[] = [];
    const texts = document.createTreeWalker(element, NodeFilter.SHOW_TEXT);
    while (texts.nextNode()) {
      const text = texts.currentNode as Text;
      for (const {0: word, index} of text.data.matchAll(/-?[^\s-]+-?/g)) {
        const range = document.createRange();
        range.setStart(text, index);
        range.setEnd(text, index + word.length);
        const lines = new Set(Array.from(range.getClientRects(), ({top}) => Math.round(top)));
        if (lines.size > 1) {
          broken.push(word);
        }
      }
    }
    return broken;
  });
}

async function open(page: Page, policy: typeof EVERYDAY[keyof typeof EVERYDAY]): Promise<void> {
  await openPage(page, policy);
  await expect(versionsTable(page).locator('tbody tr')).toHaveCount(policy.versions.length);
  await expect(movementsTable(page).locator('tbody tr')).toHaveCount(policy.movements.length);
  await settled(page);
}

for (const size of [TABLET, COMPUTER]) {
  for (const [state, policy] of Object.entries(EVERYDAY)) {
    test(`S18_AC4 policy ${state}, ${size.width} px: both tables are whole without scrolling them`, async ({page}) => {
      await page.setViewportSize(size);
      await open(page, policy);
      for (const [table, columns] of [
        [versionsTable(page), VERSION_COLUMNS], [movementsTable(page), [...MOVEMENT_COLUMNS, ...AUDIT_COLUMNS]],
      ] as const) {
        await expect(table.getByRole('columnheader')).toHaveText([...columns]);
        expect.soft(Boolean(await scrollBox(table)), `the table of ${columns[0]} scrolls to the side`).toBe(false);
        expect.soft(await brokenWords(table), 'words in two lines').toEqual([]);
      }
      // Every text of the page, with each box as the agent finds it.
      expect(await measure(page, {scrollBoxes: false})).toEqual({sideways: 0, hidden: [], overlaps: [], scrolled: []});
    });
  }
}
