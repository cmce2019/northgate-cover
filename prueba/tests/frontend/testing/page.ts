/* What a person sees on a page and does there. Of the unit tests, only this file knows the elements of a page. */

/** A `wbr` only says where a line may end. Every other element parts the words. */
function read(node: Node): string {
  const inside = node instanceof Text ? node.data : Array.from(node.childNodes, read).join('');
  return node instanceof HTMLElement && node.tagName !== 'WBR' ? ` ${inside} ` : inside;
}

/** The words in the order in which they are read, with one space between them. */
export function text(element: Element | null | undefined): string {
  return element ? read(element).replace(/\s+/g, ' ').trim() : '';
}

const all = <E extends HTMLElement>(page: HTMLElement, selector: string): E[] =>
  Array.from(page.querySelectorAll<E>(selector));
const named = <E extends HTMLElement>(page: HTMLElement, selector: string, name: string) =>
  all<E>(page, selector).find((element) => text(element) === name);

export const alerts = (page: HTMLElement) => all(page, '[role=alert]').map(text);
export const alert = (page: HTMLElement): string | undefined => alerts(page)[0];
/** What the page says without an alert, such as `Loading…`. */
export const messages = (page: HTMLElement) => all(page, '[role=status]').map(text).filter(Boolean);

export const buttons = (page: HTMLElement) => all(page, 'button').map(text);
export const button = (page: HTMLElement, name: string) =>
  named<HTMLButtonElement>(page, 'button', name);
export const link = (page: HTMLElement, name: string) => named<HTMLAnchorElement>(page, 'a', name);

export function press(page: HTMLElement, name: string): void {
  const found = button(page, name);
  if (!found) {
    throw new Error(`There is no button ${name}, only: ${buttons(page).join(', ')}`);
  }
  found.click();
}

export function field(page: HTMLElement, label: string): HTMLInputElement | undefined {
  const control = named<HTMLLabelElement>(page, 'label', label)?.control;
  return (control as HTMLInputElement | null | undefined) ?? undefined;
}

/** Types into a field, or chooses in a list. */
export function fill(page: HTMLElement, label: string, value: string): void {
  const found = field(page, label);
  if (!found) {
    throw new Error(`There is no field ${label}`);
  }
  found.value = value;
  found.dispatchEvent(new Event(found.tagName === 'SELECT' ? 'change' : 'input'));
}

/** What is said next to a field: its hint and its error. */
export function noteOf(page: HTMLElement, label: string): string {
  const ids = field(page, label)?.getAttribute('aria-describedby')?.split(' ') ?? [];
  return ids.map((id) => text(page.querySelector(`#${id}`))).join(' ');
}

/** The rows of the table with this heading, without the names of its columns. */
export function rows(page: HTMLElement, heading: string): string[] {
  const id = named(page, 'h2', heading)?.id;
  return all(page, `table[aria-labelledby="${id}"] tbody tr`).map(text);
}

/** The cells of a list. The grid draws them a little later. */
export const cells = (page: HTMLElement) => all(page, '[role=gridcell]').map(text);

export function pressEnterOn(page: HTMLElement, cell: string): void {
  const key = new KeyboardEvent('keydown', { key: 'Enter', bubbles: true });
  named(page, '[role=gridcell]', cell)?.dispatchEvent(key);
}

/** By its label: a sorted header also has a hidden number. */
const header = (page: HTMLElement, name: string) =>
  named(page, '.ag-header-cell-text', name)?.closest('[role=columnheader]');

/** The order that the header of a list shows: `ascending`, `descending` or `none`. */
export const orderOf = (page: HTMLElement, name: string) =>
  header(page, name)?.getAttribute('aria-sort') ?? undefined;

export function pressHeader(page: HTMLElement, name: string): void {
  const label = header(page, name)?.querySelector('.ag-header-cell-label');
  label?.dispatchEvent(new MouseEvent('click', { bubbles: true }));
}
