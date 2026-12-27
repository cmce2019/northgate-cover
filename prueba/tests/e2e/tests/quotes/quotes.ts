import {expect, type Locator, type Page} from '@playwright/test';

export const QUOTE_ID = '019b4a5e-7c00-7abc-8def-0123456789ab';

/** The answer of the API for a quote. Tests change it to reach what the running application cannot show today. */
export const QUOTE = {
  id: QUOTE_ID,
  businessName: 'Corner Shop',
  businessType: 'RETAIL_SHOP',
  insuredValue: '500000.00',
  startDate: '2027-01-05',
  annualPremium: '1050.00',
  validUntil: '2027-01-22',
  status: 'READY',
  createdAt: '2026-12-23T09:15:30.123456Z',
  createdBy: {id: 'agent-b', name: 'Agent B'},
  reviewReasons: [],
  issueBy: '2027-01-05',
  canReview: false,
};

/** The quote with another status. As the contract says, only an open quote has a last day to issue, and only a waiting one can be reviewed. */
export function withStatus<Q extends {issueBy?: string}>(quote: Q, status: string) {
  const {issueBy, ...others} = quote;
  return {
    ...others, status, canReview: status === 'PENDING_REVIEW', ...(['READY', 'PENDING_REVIEW'].includes(status) ? {issueBy} : {}),
  };
}

/** A row of the list: it has no more than these. */
const {createdAt: _, reviewReasons: __, issueBy: ___, canReview: ____, ...summary} = QUOTE;
export const SUMMARY = summary;

export const REFERENCE_DATA = {
  businessTypes: [
    {code: 'OFFICE', name: 'Office', ratePerThousand: '1.20'},
    {code: 'RETAIL_SHOP', name: 'Retail shop', ratePerThousand: '2.10'},
    {code: 'RESTAURANT', name: 'Restaurant', ratePerThousand: '3.40'},
    {code: 'WORKSHOP', name: 'Workshop', ratePerThousand: '4.50'},
  ],
  minInsuredValue: '10000.00',
  maxInsuredValue: '2000000.00',
  maxStartDaysAhead: 60,
  quoteValidityDays: 30,
  businessTimeZone: 'Europe/Madrid',
};

export const json = (body: unknown, status = 200) => ({status, contentType: 'application/json', body: JSON.stringify(body)});

export function problem(status: number, code: string, params: Record<string, string> = {}, fields: Record<string, string> = {}) {
  const errors = Object.entries(fields).map(([field, fieldCode]) => ({field, code: fieldCode, message: 'Message for other clients'}));
  return {
    status,
    contentType: 'application/problem+json',
    body: JSON.stringify({
      type: `urn:northgate:error:${code}`, title: 'Title for other clients', status, detail: 'Detail for other clients',
      code, correlationId: '3f2b8c5e9d0a4c1f', params, ...(errors.length > 0 ? {errors} : {}),
    }),
  };
}

/** A date in the business time zone, some days from today, as `2026-12-23`. */
export function day(offset: number): string {
  const today = new Intl.DateTimeFormat('en-CA', {timeZone: 'Europe/Madrid', year: 'numeric', month: '2-digit', day: '2-digit'})
    .format(new Date());
  const date = new Date(`${today}T00:00:00Z`);
  date.setUTCDate(date.getUTCDate() + offset);
  return date.toISOString().slice(0, 10);
}

/** `2027-01-05` as the page shows it: `5 Jan 2027`. */
export function shown(date: string): string {
  const months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  const [year, month, dayOfMonth] = date.split('-').map(Number);
  return `${dayOfMonth} ${months[month - 1]} ${year}`;
}

export class QuoteForm {
  readonly name: Locator;
  readonly type: Locator;
  readonly value: Locator;
  readonly startDate: Locator;
  readonly create: Locator;
  readonly alert: Locator;

  constructor(readonly page: Page) {
    this.name = page.getByLabel('Business name', {exact: true});
    this.type = page.getByLabel('Business type', {exact: true});
    this.value = page.getByLabel('Insured value', {exact: true});
    this.startDate = page.getByLabel('Start date', {exact: true});
    this.create = page.getByRole('button', {name: 'Create quote', exact: true});
    this.alert = page.getByRole('alert');
  }

  async open(): Promise<void> {
    await this.page.goto('/quotes/new');
    await expect(this.page.getByRole('heading', {name: 'New quote', exact: true})).toBeVisible();
    await expect(this.create).toBeEnabled();
  }

  async fill(name: string, type: string, value: string, startDate: string): Promise<void> {
    await this.name.fill(name);
    await this.type.selectOption({label: type});
    await this.value.fill(value);
    await this.startDate.fill(startDate);
  }
}

/** The value next to a term of a description list. */
export function detail(page: Page, term: string): Locator {
  return page.getByRole('term').filter({hasText: new RegExp(String.raw`^\s*${term}\s*$`)}).locator('xpath=following-sibling::dd[1]');
}

const STATUS_TEXTS = ['Ready', 'Waiting for review', 'Rejected', 'Expired', 'Start date passed', 'Issued', 'Active', 'Cancelled'];

/** The status next to the title of a quote or a policy (S22_AC3). The decision of a review can have the same text, but it is in a `dl`. */
export function titleStatus(page: Page): Locator {
  const isStatus = STATUS_TEXTS.map((text) => `normalize-space()="${text}"`).join(' or ');
  return page.getByRole('main').getByRole('heading', {level: 1})
    .locator(`xpath=following::*[not(*) and not(ancestor-or-self::dl) and (${isStatus})][1]`);
}

/** The first text after the status: the business name of a quote, or the name and the type of a policy (S22_AC3). */
export const titleName = (page: Page): Locator => titleStatus(page).locator('xpath=following::*[normalize-space()][1]');

function valueOf(page: Page, term: string): Locator {
  if (term === 'Status') {
    return titleStatus(page);
  }
  if (term === 'Business name') {
    return titleName(page);
  }
  return detail(page, term);
}

export async function expectDetails(page: Page, details: Record<string, string>): Promise<void> {
  await expect(page.getByRole('heading', {name: 'Quote', exact: true})).toBeVisible();
  for (const [term, value] of Object.entries(details)) {
    await expect(valueOf(page, term), term).toHaveText(value);
  }
}

/** Any usual way to say that the page is waiting. Only in `main`: the state of the service at the bottom is always a status. */
export function loading(page: Page): Locator {
  const main = page.getByRole('main');
  return main.getByText(/loading/i).or(main.getByRole('status')).or(main.getByRole('progressbar')).first();
}
