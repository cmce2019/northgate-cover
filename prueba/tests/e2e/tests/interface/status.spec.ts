import {expect, type Locator} from '@playwright/test';
import {test} from '../login/login';
import {versionsTable} from '../policies/history';
import {titleStatus} from '../quotes/quotes';
import {
  dataRows, openList, openPolicyWith, openQuoteWith, openView, POLICIES, POLICY_STATUSES, POLICY_WITH_HISTORY, QUOTE_STATUSES, QUOTES,
  type List,
} from './pages';
import {labelLook, LABELS, type LabelLook} from './theme';

/** The look of the label of each status, by its text, on the first rows of a list. */
async function looksInList(rows: Locator, list: List): Promise<Record<string, LabelLook>> {
  const looks: Record<string, LabelLook> = {};
  for (const [index, text] of Object.values(list.statuses).entries()) {
    const cell = rows.nth(index).getByRole('gridcell', {name: text, exact: true});
    await expect(cell).toHaveText(text);
    looks[text] = await labelLook(cell.getByText(text, {exact: true}).last());
  }
  return looks;
}

/** Each text has the colours of the story, and no two statuses of one kind have the same. */
function expectOwnColours(looks: Record<string, LabelLook>): void {
  expect(looks).toEqual(Object.fromEntries(Object.keys(looks).map((text) => [text, LABELS[text]])));
  expect(new Set(Object.values(looks).map((look) => JSON.stringify(look))).size).toBe(Object.keys(looks).length);
}

const PAGES = [
  {list: QUOTES, statuses: QUOTE_STATUSES, open: openQuoteWith, one: 'quote'},
  {list: POLICIES, statuses: POLICY_STATUSES, open: openPolicyWith, one: 'policy'},
];

for (const {list, statuses, open, one} of PAGES) {
  test(`S18_AC3 S22_AC9 each status of a ${one} has its own colour on its page, always next to its text`, async ({page}) => {
    const looks: Record<string, LabelLook> = {};
    for (const [status, text] of Object.entries(statuses)) {
      await open(page, status);
      await expect(titleStatus(page)).toHaveText(text);
      looks[text] = await labelLook(titleStatus(page));
    }
    expectOwnColours(looks);
  });

  test(`S18_AC3 S22_AC9 the list says each status of a ${one} with the text and the colour of its page`, async ({page}) => {
    await openList(page, list);
    const inList = await looksInList(dataRows(page), list);
    expectOwnColours(inList);
    // The same status in another row has the same colour, so the colour adds nothing to the text.
    const amount = Object.keys(statuses).length;
    const [first] = Object.values(statuses);
    const again = dataRows(page).nth(amount).getByRole('gridcell', {name: first, exact: true}).getByText(first, {exact: true}).last();
    expect(await labelLook(again)).toEqual(inList[first]);

    for (const [status, text] of Object.entries(statuses)) {
      await open(page, status);
      await expect(titleStatus(page)).toHaveText(text);
      expect(await labelLook(titleStatus(page)), text).toEqual(inList[text]);
    }
  });
}

test('S22_AC6 S22_AC9 the state of each version is a label with the colours of the story', async ({page}) => {
  await openView(page, POLICY_WITH_HISTORY);
  const rows = versionsTable(page).locator('tbody tr');
  const states = ['Not in force', 'In force', 'Reversed', 'Scheduled'];
  await expect(rows).toHaveCount(states.length);
  for (const [index, text] of states.entries()) {
    const label = rows.nth(index).getByText(text, {exact: true}).last();
    expect(await labelLook(label), text).toEqual(LABELS[text]);
  }
});
