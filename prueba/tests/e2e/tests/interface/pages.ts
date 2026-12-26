import {expect, type Locator, type Page} from '@playwright/test';
import {loginEnded} from '../login/login';
import {CancelForm} from '../policies/cancellations';
import {ENDORSED, POLICY_API, withETag} from '../policies/endorsements';
import {issueButton, POLICY, POLICY_ID} from '../policies/policies';
import {json, problem, QUOTE, QUOTE_ID, QuoteForm, REFERENCE_DATA, SUMMARY, withStatus} from '../quotes/quotes';
import {PENDING, reviewHeading} from '../quotes/review';

export const PHONE = {width: 360, height: 640};
export const TABLET = {width: 768, height: 1024};
export const COMPUTER = {width: 1280, height: 800};
export const SIZES = [PHONE, TABLET, COMPUTER];

/** The longest name that the API accepts, without a space where it could break. */
export const LONG_NAME = 'W'.repeat(200);

export const QUOTE_STATUSES = {
  READY: 'Ready', PENDING_REVIEW: 'Waiting for review', REJECTED: 'Rejected', EXPIRED: 'Expired', START_DATE_PASSED: 'Start date passed',
  ISSUED: 'Issued',
};
export const POLICY_STATUSES = {ACTIVE: 'Active', CANCELLED: 'Cancelled', EXPIRED: 'Expired'};

/** One of the two lists of the application, with 45 results that the test answers in the browser. */
export type List = {
  path: string;
  heading: string;
  api: string;
  /** Kept in the address together with the page. */
  filters: Record<string, string>;
  statuses: Record<string, string>;
  columns: string[];
  /** The ones that a phone shows without scrolling. */
  first: string[];
  row: (index: number) => {id: string; status: string};
  /** The column that a phone does not have, because its text is below the link in the first cell (S22_AC8). */
  below?: string;
  /** What each column shows for a row, in the order of `columns`. */
  texts: (index: number) => string[];
};

/** The columns of a list on a phone, in their order. */
export const phoneColumns = ({first, columns, below}: List): string[] =>
  [...first, ...columns.filter((column) => !first.includes(column) && column !== below)];

/** What the cells of a row show with these columns. */
export function cellTexts(list: List, index: number, columns: string[]): string[] {
  const text = (column: string) => list.texts(index)[list.columns.indexOf(column)];
  return columns.map((column) =>
    (list.below && !columns.includes(list.below) && column === list.first[0] ? `${text(column)} ${text(list.below)}` : text(column)));
}

const idOf = (id: string, index: number) => `${id.slice(0, -4)}${1000 + index}`;
const nameOf = (index: number) => (index === 1 ? LONG_NAME : `Corner Shop ${index + 1}`);
const at = <T>(values: T[], index: number): T => values[index % values.length];

export const QUOTES: List = {
  path: '/quotes',
  heading: 'Quotes',
  api: '/api/v1/quotes',
  filters: {status: 'PENDING_REVIEW'},
  statuses: QUOTE_STATUSES,
  columns: ['Business name', 'Business type', 'Insured value', 'Annual premium', 'Start date', 'Valid until', 'Status', 'Created by'],
  first: ['Business name', 'Annual premium', 'Status'],
  row: (index) => {
    return {
      ...SUMMARY, id: idOf(QUOTE_ID, index), businessName: nameOf(index), insuredValue: '1999999.99', annualPremium: '2000000.00',
      status: at(Object.keys(QUOTE_STATUSES), index),
    };
  },
  texts: (index) => [nameOf(index), 'Retail shop', '€1,999,999.99', '€2,000,000.00', '5 Jan 2027', '22 Jan 2027',
    at(Object.values(QUOTE_STATUSES), index), 'Agent B'],
};

export const POLICIES: List = {
  path: '/policies',
  heading: 'Policies',
  api: '/api/v1/policies',
  filters: {q: 'corner', status: 'ACTIVE'},
  statuses: POLICY_STATUSES,
  columns: ['Policy number', 'Business name', 'Business type', 'Status', 'Term start', 'Term end'],
  first: ['Policy number', 'Status', 'Term end'],
  below: 'Business name',
  row: (index) => ({
    id: idOf(POLICY_ID, index), number: `NC-${100001 + index}`, businessName: nameOf(index), businessType: 'RETAIL_SHOP',
    status: at(Object.keys(POLICY_STATUSES), index), termStart: '2026-12-23', termEnd: '2027-12-22',
  }),
  texts: (index) => [`NC-${100001 + index}`, nameOf(index), 'Retail shop', at(Object.values(POLICY_STATUSES), index), '23 Dec 2026',
    '22 Dec 2027'],
};

export const LISTS = [QUOTES, POLICIES];

export const grid = (page: Page): Locator => page.getByRole('main').getByRole('grid');
/** The rows with data: each has a link to its quote or policy. */
export const dataRows = (page: Page): Locator => grid(page).getByRole('row').filter({has: page.getByRole('link')});

/** Answers a list in the browser and returns the parameters of every request. `rows` limits the first page, to keep it short. */
export async function answerList(page: Page, list: List, rows = 20): Promise<Record<string, string>[]> {
  const asked: Record<string, string>[] = [];
  await page.route('**/api/v1/reference-data', (route) => route.fulfill(json(REFERENCE_DATA)));
  await page.route((url) => url.pathname === list.api, (route) => {
    if (route.request().method() !== 'GET') {
      return route.fallback();
    }
    const parameters = Object.fromEntries(new URL(route.request().url()).searchParams);
    asked.push(parameters);
    const [number, size, totalItems] = [Number(parameters['page'] ?? 0), Number(parameters['size'] ?? 20), 45];
    const count = Math.max(0, Math.min(size, rows, totalItems - number * size));
    return route.fulfill(json({
      items: Array.from({length: count}, (_, index) => list.row(number * size + index)),
      page: number, size, totalItems, totalPages: Math.ceil(totalItems / size),
    }));
  });
  return asked;
}

export async function openList(page: Page, list: List, rows = 20): Promise<void> {
  await answerList(page, list, rows);
  await page.goto(list.path);
  await expect(dataRows(page)).toHaveCount(rows);
}

/** Four versions and movements with every state, a long name and a long reason. */
const LONG_POLICY = {
  ...ENDORSED,
  businessName: LONG_NAME,
  premiumInForce: '2000000.00',
  versions: (['NOT_IN_FORCE', 'IN_FORCE', 'REVERSED', 'SCHEDULED'] as const).map((state, index) => ({
    ...ENDORSED.versions[1], number: index + 1, insuredValue: '1999999.99', annualPremium: '2000000.00', state,
  })),
  movements: [...ENDORSED.movements, ...ENDORSED.movements].map((movement, index) => ({
    ...movement, id: idOf(POLICY_ID, index), amount: '-2000000.00', reason: 'More stock for the winter season. '.repeat(6).trim(),
  })),
};

async function openQuote(page: Page, quote: object): Promise<void> {
  await page.route('**/api/v1/reference-data', (route) => route.fulfill(json(REFERENCE_DATA)));
  await page.route(`**/api/v1/quotes/${QUOTE_ID}`, (route) => route.fulfill(json(quote)));
  await page.goto(`/quotes/${QUOTE_ID}`);
  await expect(page.getByRole('heading', {name: 'Quote', exact: true})).toBeVisible();
  await expect(page.getByRole('term').first()).toBeVisible();
}

export async function openQuoteWith(page: Page, status: string): Promise<void> {
  await openQuote(page, {...withStatus(QUOTE, status), ...(status === 'ISSUED' ? {policy: {id: POLICY_ID, number: POLICY.number}} : {})});
}

export async function openPolicyWith(page: Page, status: string): Promise<void> {
  await page.route('**/api/v1/reference-data', (route) => route.fulfill(json(REFERENCE_DATA)));
  const cancelled = status === 'CANCELLED' ? {cancelledFrom: '2027-06-06'} : {};
  await page.route(POLICY_API, (route) => route.fulfill(withETag({...POLICY, status, ...cancelled}, '"0"')));
  await page.goto(`/policies/${POLICY_ID}`);
  await expect(page.getByRole('heading', {name: `Policy ${POLICY.number}`, exact: true})).toBeVisible();
}

const openNewQuote = async (page: Page): Promise<QuoteForm> => {
  await page.route('**/api/v1/reference-data', (route) => route.fulfill(json(REFERENCE_DATA)));
  const form = new QuoteForm(page);
  await form.open();
  return form;
};

const openPolicy = async (page: Page): Promise<CancelForm> => {
  const form = new CancelForm(page);
  await form.openMocked(() => withETag(LONG_POLICY, '"1"'));
  return form;
};

/** A state of a page. `section` is the link of the navigation that it belongs to. */
export type View = {name: string; section?: 'Quotes' | 'Policies'; dialog?: true; open: (page: Page) => Promise<unknown>};

export const LIST_OF_QUOTES: View = {name: 'list of quotes', section: 'Quotes', open: (page) => openList(page, QUOTES, 6)};
export const NEW_QUOTE: View = {name: 'new quote', section: 'Quotes', open: openNewQuote};
export const NEW_QUOTE_WITH_ERRORS: View = {
  name: 'new quote with errors',
  section: 'Quotes',
  open: async (page) => {
    const fields = {businessName: 'REQUIRED', businessType: 'REQUIRED', insuredValue: 'REQUIRED', startDate: 'REQUIRED'};
    await page.route((url) => url.pathname === '/api/v1/quotes', (route) =>
      route.fulfill(problem(400, 'VALIDATION_FAILED', {}, fields)));
    const form = await openNewQuote(page);
    await form.create.click();
    for (const field of [form.name, form.type, form.value, form.startDate]) {
      await expect(field).toHaveAttribute('aria-invalid', 'true');
    }
  },
};
export const QUOTE_WAITING: View = {
  name: 'quote waiting for review',
  section: 'Quotes',
  open: async (page) => {
    await openQuote(page, {...PENDING, businessName: LONG_NAME, insuredValue: '2000000.00', annualPremium: '1999999.99'});
    await expect(reviewHeading(page)).toBeVisible();
  },
};
const openQuoteReady = async (page: Page) => {
  await openQuoteWith(page, 'READY');
  await expect(issueButton(page)).toBeEnabled();
};
export const QUOTE_READY: View = {name: 'quote ready to issue', section: 'Quotes', open: openQuoteReady};
export const QUOTE_ISSUED: View = {name: 'issued quote', section: 'Quotes', open: (page) => openQuoteWith(page, 'ISSUED')};
export const POLICY_SCHEDULED: View = {
  name: 'policy with a scheduled change',
  section: 'Policies',
  open: (page) => new CancelForm(page).openMocked(() => withETag(ENDORSED, '"1"')),
};
export const POLICY_WITH_HISTORY: View = {name: 'policy with its history', section: 'Policies', open: openPolicy};
export const CANCELLATION_QUESTION: View = {
  name: 'question before a cancellation',
  section: 'Policies',
  dialog: true,
  open: async (page) => {
    const form = await openPolicy(page);
    await form.fill('2027-06-06', 'Shop closed');
    await form.cancel.click();
    await expect(form.question).toBeVisible();
  },
};
export const CHANGE_QUESTION: View = {
  name: 'question before a change',
  section: 'Policies',
  dialog: true,
  open: async (page) => {
    const {endorsement} = await openPolicy(page);
    await endorsement.fill('600000.00', '2027-06-24', 'New stock');
    await endorsement.endorse.click();
    await expect(endorsement.question).toBeVisible();
  },
};
export const SESSION_ENDED_TEXT = 'Your session has ended. Log in again to continue.';
export const SESSION_ENDED: View = {
  name: 'list of quotes after the session ended',
  section: 'Quotes',
  open: async (page) => {
    await page.route((url) => url.pathname === '/api/v1/quotes', (route) => route.fulfill(problem(401, 'UNAUTHENTICATED')));
    await page.goto('/quotes');
    await expect(page.getByRole('main').getByText(SESSION_ENDED_TEXT)).toBeVisible();
    await expect(page.getByRole('main').getByRole('button', {name: 'Log in again', exact: true})).toBeVisible();
  },
};
export const SEARCH: View = {name: 'search of policies', section: 'Policies', open: (page) => openList(page, POLICIES, 6)};
export const UNKNOWN_ADDRESS: View = {
  name: 'address that does not exist',
  open: async (page) => {
    await page.goto('/any/page');
    await expect(page.getByRole('main')).toContainText('This page does not exist.');
  },
};

/** The six that S18_AC5 names, the question of S23_AC6 and the message of E19_AC5. */
export const CHECKED_BY_AXE = [
  LIST_OF_QUOTES, NEW_QUOTE_WITH_ERRORS, QUOTE_WAITING, POLICY_WITH_HISTORY, CANCELLATION_QUESTION, CHANGE_QUESTION, SEARCH,
  SESSION_ENDED,
];
/** The pages that S22 made, with everyday data. */
export const APPROVED = [QUOTE_READY, QUOTE_ISSUED, POLICY_SCHEDULED];
export const VIEWS = [...CHECKED_BY_AXE, NEW_QUOTE, UNKNOWN_ADDRESS, ...APPROVED];

/** The header of the application, which no page had before this story. A closed page would also have no violation. */
export const header = (page: Page): Locator => page.getByRole('banner');

export async function openView(page: Page, view: View): Promise<void> {
  await view.open(page);
  // Under an open question the rest of the page has no role.
  await expect(view.dialog ? page.locator('header').filter({hasText: 'Northgate Cover'}) : header(page)).toBeVisible();
  await settled(page);
}

/**
 * Waits until the login has ended and nothing changes its place: the grid gives its rows their height after it has drawn them.
 * A page that is loaded again after its login did that by itself, which is a fault of the application.
 */
export async function settled(page: Page): Promise<void> {
  await loginEnded(page);
  const look = () => page.evaluate(() => ({
    loaded: performance.timeOrigin,
    places: Array.from(document.querySelectorAll('body *'), (element) => {
      const {x, y, width, height} = element.getBoundingClientRect();
      return [x, y, width, height].map(Math.round).join();
    }).join(' '),
  }));
  const {loaded} = await look();
  let before = '';
  let equal = 0;
  await expect.poll(async () => {
    const now = await look();
    expect(now.loaded, 'the page was loaded again by itself').toBe(loaded);
    equal = now.places === before ? equal + 1 : 0;
    before = now.places;
    return equal;
  }, {message: 'the page stops moving', intervals: [100]}).toBeGreaterThanOrEqual(3);
}

/** Call it before the page is opened. A style of the browser would not count as the font size of `html`. */
export async function doubleText(page: Page): Promise<void> {
  await page.addInitScript(() => {
    const style = new CSSStyleSheet();
    style.replaceSync('html { font-size: 200% !important; }');
    document.adoptedStyleSheets = [style];
  });
}
