import {expect, type Locator, type Page} from '@playwright/test';
import {shown} from '../quotes/quotes';
import {column, MOVEMENT_COLUMNS, movementsTable, versionsTable} from './history';

export const IN_FORCE = 'Annual premium in force today';
/** The label without a premium in force. Its value is a sentence. */
export const NOT_IN_FORCE = 'Premium in force';
export const scheduledFrom = (date: string): string => `Scheduled from ${shown(date)}`;

const INSURED = ' Insured value ';

/** Each label of the summary with all the text below it, in the order of the page. */
export function summary(page: Page): Promise<{label: string; text: string}[]> {
  return page.getByRole('main').evaluate((main) => {
    const plain = (element: Element) => (element as HTMLElement).innerText.replace(/\s+/g, ' ').trim();
    return Array.from(main.querySelectorAll('dl dt'), (label) => {
      const texts: string[] = [];
      for (let next = label.nextElementSibling; next?.tagName === 'DD'; next = next.nextElementSibling) {
        texts.push(plain(next));
      }
      return {label: plain(label), text: texts.join(' ')};
    });
  });
}

/** The label is there once, with this premium and this insured value below it (S22_AC5). */
export async function expectFigure(page: Page, label: string, premium: string, insuredValue: string): Promise<void> {
  await expect.poll(async () => (await summary(page)).filter((one) => one.label === label).map(({text}) => text), label)
    .toEqual([premium + INSURED + insuredValue]);
}

/** What the page says about today: the premium in force, or the sentence that says why there is none. */
export async function expectInForce(page: Page, text: string): Promise<void> {
  const label = text.startsWith('None.') ? NOT_IN_FORCE : IN_FORCE;
  await expect.poll(async () => (await summary(page)).filter((one) => [IN_FORCE, NOT_IN_FORCE].includes(one.label))
    .map((one) => [one.label, one.text.split(INSURED)[0]]), label).toEqual([[label, text]]);
}

/** The scheduled premiums in the order of the page, each as `€1,386.00 from 24 Jun 2027`. */
export async function expectScheduled(page: Page, premiums: string[]): Promise<void> {
  await expect.poll(async () => (await summary(page)).filter(({label}) => label.startsWith('Scheduled'))
    .map(({label, text}) => `${text.split(INSURED)[0]} from ${label.replace('Scheduled from ', '')}`), 'scheduled premiums')
    .toEqual(premiums);
}

/** The texts of one column, from the first row to the last. */
const texts = async (table: Locator, name: string): Promise<string[]> =>
  (await (await column(table, name)).allInnerTexts()).map((text) => text.replace(/\s+/g, ' ').trim());

/** The last value of each column. */
const last = async (table: Locator, names: string[]): Promise<string[]> =>
  Promise.all(names.map(async (name) => (await texts(table, name)).at(-1) ?? ''));

/** The last row of the movements, as `Endorsement, 24 Jun 2027, €376.96`. */
export async function expectLatestMovement(page: Page, text: string): Promise<void> {
  await expect.poll(async () => (await last(movementsTable(page), MOVEMENT_COLUMNS)).join(', '), 'latest movement').toBe(text);
}

/** The newest version that is not reversed. For a policy without a premium in force, only the table has its values. */
export async function expectNewestVersion(page: Page, insuredValue: string, premium: string): Promise<void> {
  await expect.poll(async () => {
    const table = versionsTable(page);
    const [states, values, premiums] = await Promise.all(['State', 'Insured value', 'Annual premium'].map((name) => texts(table, name)));
    const newest = states.findLastIndex((state) => state !== 'Reversed');
    return [values[newest], premiums[newest]];
  }, 'newest version').toEqual([insuredValue, premium]);
}
