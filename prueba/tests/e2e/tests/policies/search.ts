import {expect, type Locator, type Page} from '@playwright/test';
import {json} from '../quotes/quotes';
import {POLICY, POLICY_ID} from './policies';

export const STATUS_TEXTS = {ACTIVE: 'Active', CANCELLED: 'Cancelled', EXPIRED: 'Expired'};

/** The answer of the API for one row. */
export const SUMMARY = {
  id: POLICY_ID, number: POLICY.number, businessName: POLICY.businessName, businessType: POLICY.businessType, status: 'ACTIVE',
  termStart: POLICY.termStart, termEnd: POLICY.termEnd,
};

/** What the page asked the API for. Without a text, `q` is empty. */
export type Asked = {q: string; status: string | null; page: number};
type Response = ReturnType<typeof json>;

export const isSearch = (url: URL) => url.pathname === '/api/v1/policies';

/** One page of `totalItems` policies. The name of each says what was asked, for example `corner ACTIVE 1 row 3`. */
export function found({q, status, page}: Asked, totalItems = 45): Response {
  const size = 20;
  const rows = Math.max(0, Math.min(size, totalItems - page * size));
  return json({
    items: Array.from({length: rows}, (_, row) => ({
      ...SUMMARY, id: `${POLICY_ID.slice(0, -4)}${1000 + row}`, number: `NC-${String(page * size + row + 1).padStart(6, '0')}`,
      businessName: `${nameOf({q, status, page})} row ${row + 1}`, status: status ?? 'ACTIVE',
    })),
    page, size, totalItems, totalPages: Math.ceil(totalItems / size),
  });
}

const nameOf = ({q, status, page}: Asked): string => `${q || 'NO-TEXT'} ${status ?? 'ALL'} ${page}`;

/** The search page, with answers of the test instead of the ones of the API. */
export class SearchPage {
  readonly main: Locator;
  readonly heading: Locator;
  readonly text: Locator;
  readonly status: Locator;
  readonly previous: Locator;
  readonly next: Locator;
  readonly loading: Locator;
  readonly nothing: Locator;
  readonly firstPage: Locator;
  readonly alert: Locator;
  readonly tryAgain: Locator;
  readonly asked: Asked[] = [];

  constructor(readonly page: Page) {
    this.main = page.getByRole('main');
    this.heading = this.main.getByRole('heading', {name: 'Policies', exact: true});
    this.text = this.main.getByRole('searchbox', {name: 'Policy number or business name', exact: true});
    this.status = this.main.getByRole('combobox', {name: 'Status', exact: true});
    this.previous = this.main.getByRole('button', {name: 'Previous', exact: true});
    this.next = this.main.getByRole('button', {name: 'Next', exact: true});
    this.loading = this.main.getByText('Loading…', {exact: true});
    this.nothing = this.main.getByText('No policies found.', {exact: true});
    this.firstPage = this.main.getByRole('link', {name: 'First page', exact: true});
    this.alert = this.main.getByRole('alert');
    this.tryAgain = this.main.getByRole('button', {name: 'Try again', exact: true});
  }

  async answer(respond: (asked: Asked) => Response | Promise<Response> = found): Promise<void> {
    await this.page.route(isSearch, async (route) => {
      const parameters = new URL(route.request().url()).searchParams;
      const asked = {q: parameters.get('q') ?? '', status: parameters.get('status') || null, page: Number(parameters.get('page') ?? 0)};
      this.asked.push(asked);
      // The page may have cancelled the request.
      await route.fulfill(await respond(asked)).catch(() => {});
    });
  }

  /** The value of the API in the address. Empty if the address does not have it. */
  address(name: 'q' | 'status' | 'page'): string {
    return new URL(this.page.url()).searchParams.get(name) ?? '';
  }

  /** The first page may be in the address or not. */
  async expectAddress(q: string, status = '', page = 0): Promise<void> {
    await expect.poll(() => [this.address('q'), this.address('status'), this.address('page') || '0']).toEqual([q, status, String(page)]);
  }

  /** The rows on the page are the answer to this search. */
  async expectRows(q: string, status: string | null = null, page = 0): Promise<void> {
    await expect(this.main.getByRole('gridcell', {name: `${nameOf({q, status, page})} row 1`, exact: true})).toBeVisible();
  }

  /** The text of the chosen option. */
  async expectStatus(text: string): Promise<void> {
    await expect(this.status.locator('option:checked')).toHaveText(text);
  }

  /**
   * Types, and does something else before the browser runs any timer. So it is always inside the 300 ms, however slow the
   * computer is.
   */
  async typeAndThen(text: string, then: {back: true} | {status: string} | {click: Locator}): Promise<void> {
    const target = 'click' in then ? await then.click.elementHandle() : null;
    const option = 'status' in then ? then.status : null;
    const select = await this.status.elementHandle();
    await this.text.evaluate((element, {text, option, target, select}) => {
      const field = element as HTMLInputElement;
      field.focus();
      field.value = text;
      field.dispatchEvent(new Event('input', {bubbles: true}));
      if (option !== null) {
        const list = select as HTMLSelectElement;
        list.selectedIndex = [...list.options].findIndex((one) => one.text.trim() === option);
        list.dispatchEvent(new Event('input', {bubbles: true}));
        list.dispatchEvent(new Event('change', {bubbles: true}));
      } else if (target) {
        (target as HTMLElement).click();
      } else {
        history.back();
      }
    }, {text, option, target, select});
  }
}

/** When the agent typed or chose something, and when the address changed, in milliseconds of the browser. */
export type Moment = {at: number; what: 'text' | 'status' | 'address'; q: string; status: string};

/** Call it before the page is opened. */
export async function recordMoments(page: Page): Promise<() => Promise<Moment[]>> {
  await page.addInitScript(() => {
    const moments: unknown[] = [];
    Object.assign(window, {moments});
    const record = (what: string) => {
      const parameters = new URL(location.href).searchParams;
      moments.push({at: performance.now(), what, q: parameters.get('q') ?? '', status: parameters.get('status') ?? ''});
    };
    window.addEventListener('input', (event) => {
      if (event.target instanceof HTMLInputElement) {
        record('text');
      }
    }, true);
    window.addEventListener('change', (event) => {
      if (event.target instanceof HTMLSelectElement) {
        record('status');
      }
    }, true);
    for (const name of ['pushState', 'replaceState'] as const) {
      const original = history[name].bind(history);
      history[name] = (...parameters) => {
        original(...parameters);
        record('address');
      };
    }
  });
  return () => page.evaluate(() => (window as unknown as {moments: Moment[]}).moments);
}

/** For each change of `name` in the address, the time since the agent last typed or chose. */
export function waits(moments: Moment[], name: 'q' | 'status'): number[] {
  const action = name === 'q' ? 'text' : 'status';
  return moments.flatMap((moment, index) => {
    const before = moments.slice(0, index);
    const lastAddress = before.findLast(({what}) => what === 'address');
    const lastAction = before.findLast(({what}) => what === action);
    const changed = moment.what === 'address' && moment[name] !== (lastAddress?.[name] ?? '');
    return changed && lastAction ? [moment.at - lastAction.at] : [];
  });
}
