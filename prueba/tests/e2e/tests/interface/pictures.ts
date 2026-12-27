import {expect, type Locator, type Page} from '@playwright/test';
import {CANCEL_PREVIEW_API, CancelForm} from '../policies/cancellations';
import {ENDORSE_PREVIEW_API, withETag} from '../policies/endorsements';
import {POLICY, POLICY_ID} from '../policies/policies';
import {json, problem, QUOTE, QUOTE_ID, QuoteForm, REFERENCE_DATA, withStatus} from '../quotes/quotes';
import {settled, type View} from './pages';
import {markCards} from './theme';

const AGENT = {id: 'agent-a', name: 'Agent A'};
const idOf = (id: string, index: number) => `${id.slice(0, -4)}${2000 + index}`;

type QuoteRow = [name: string, type: string, insured: string, premium: string, start: string, valid: string, status: string];
/** The lists have the data of `Quotes.png` and `Main.png`, because the place of a text also follows from its length. */
const QUOTE_ROWS = ([
  ['Alder Court Offices', 'OFFICE', '1200000.00', '1584.00', '2027-01-04', '2027-01-23', 'PENDING_REVIEW'],
  ['Juniper Lane Deli', 'RESTAURANT', '250000.00', '850.00', '2027-01-04', '2027-01-23', 'ISSUED'],
  ['Riverside Grill', 'RESTAURANT', '550000.00', '2057.00', '2027-01-11', '2027-01-22', 'PENDING_REVIEW'],
  ['Tilda Print Studio', 'OFFICE', '90000.00', '150.00', '2027-01-02', '2027-01-21', 'READY'],
  ['Ferris Metalworks', 'WORKSHOP', '800000.00', '3960.00', '2027-01-01', '2027-01-18', 'REJECTED'],
  ['Plum Street Florist', 'RETAIL_SHOP', '40000.00', '150.00', '2026-11-20', '2026-12-10', 'EXPIRED'],
  ['Harbour Lane Books', 'RETAIL_SHOP', '300000.00', '630.00', '2026-10-01', '2026-10-31', 'ISSUED'],
] as QuoteRow[]).map(([businessName, businessType, insuredValue, annualPremium, startDate, validUntil, status], index) => ({
  id: idOf(QUOTE_ID, index), businessName, businessType, insuredValue, annualPremium, startDate, validUntil, status, createdBy: AGENT,
}));

type PolicyRow = [number: string, name: string, type: string, status: string, start: string, end: string];
const POLICY_ROWS = ([
  ['NC-000012', 'Harbour Lane Books', 'RETAIL_SHOP', 'ACTIVE', '2026-10-01', '2027-09-30'],
  ['NC-000011', 'Juniper Lane Deli', 'RESTAURANT', 'ACTIVE', '2027-01-04', '2028-01-03'],
  ['NC-000010', 'Marigold Lane Repairs', 'WORKSHOP', 'CANCELLED', '2026-09-15', '2027-09-14'],
  ['NC-000009', 'Lanes & Partners Architects', 'OFFICE', 'ACTIVE', '2026-09-01', '2027-08-31'],
  ['NC-000007', 'Copper Lane Ironworks', 'WORKSHOP', 'ACTIVE', '2026-07-20', '2027-07-19'],
  ['NC-000004', 'Orchard Lane Toys', 'RETAIL_SHOP', 'ACTIVE', '2026-03-02', '2027-03-01'],
  ['NC-000002', 'Mill Lane Bakery', 'RESTAURANT', 'EXPIRED', '2025-12-10', '2026-12-09'],
] as PolicyRow[]).map(([number, businessName, businessType, status, termStart, termEnd], index) => ({
  id: idOf(POLICY_ID, index), number, businessName, businessType, status, termStart, termEnd,
}));

const [version] = POLICY.versions;
const [issue] = POLICY.movements;
const POLICY_12 = {
  ...POLICY, number: 'NC-000012', businessName: 'Harbour Lane Books', termStart: '2026-10-01', termEnd: '2027-09-30',
  versions: [
    {...version, effectiveFrom: '2026-10-01'},
    {...version, number: 2, insuredValue: '600000.00', annualPremium: '1386.00', effectiveFrom: '2027-02-01', state: 'SCHEDULED'},
  ],
  movements: [
    {...issue, effectiveDate: '2026-10-01', recordedBy: AGENT, recordedAt: '2026-10-01T09:15:00Z'},
    {
      ...issue, id: idOf(POLICY_ID, 9), type: 'ENDORSEMENT', effectiveDate: '2027-02-01', amount: '501.24', reason: 'New stock room',
      recordedBy: AGENT, recordedAt: '2026-12-24T09:15:00Z',
    },
  ],
};

const ALDER = {
  ...QUOTE, ...QUOTE_ROWS[0], id: QUOTE_ID, reviewReasons: [{code: 'HIGH_VALUE', threshold: '1000000.00'}], issueBy: '2027-01-04', canReview: true,
};
const TILDA = {...QUOTE, ...QUOTE_ROWS[3], id: QUOTE_ID, issueBy: '2027-01-02'};
const HARBOUR = {...withStatus(QUOTE, 'ISSUED'), ...QUOTE_ROWS[6], id: QUOTE_ID, policy: {id: POLICY_ID, number: 'NC-000012'}};

async function visit(page: Page, path: string, answers: Record<string, ReturnType<typeof json>>): Promise<void> {
  await page.route('**/api/v1/reference-data', (route) => route.fulfill(json(REFERENCE_DATA)));
  for (const [api, answer] of Object.entries(answers)) {
    await page.route((url) => url.pathname === `/api/v1/${api}`, (route) => route.fulfill(answer));
  }
  await page.goto(path);
  await expect(page.getByRole('heading', {level: 1})).toBeVisible();
}

const listOf = (items: object[]) => json({items, page: 0, size: 20, totalItems: items.length, totalPages: 1});
const openQuote = (quote: object) => (page: Page) => visit(page, `/quotes/${QUOTE_ID}`, {[`quotes/${QUOTE_ID}`]: json(quote)});

/** The list of quotes with a page of 20 results for each list of premiums, which its rows take in turn. */
export async function openPremiums(page: Page, ...pages: string[][]): Promise<void> {
  await page.route('**/api/v1/reference-data', (route) => route.fulfill(json(REFERENCE_DATA)));
  await page.route((url) => url.pathname === '/api/v1/quotes', (route) => {
    const number = Number(new URL(route.request().url()).searchParams.get('page') ?? 0);
    const items = Array.from({length: 20}, (_, index) => ({
      ...QUOTE_ROWS[index % QUOTE_ROWS.length], id: idOf(QUOTE_ID, number * 20 + index), annualPremium: pages[number][index % pages[number].length],
    }));
    return route.fulfill(json({items, page: number, size: 20, totalItems: pages.length * 20, totalPages: pages.length}));
  });
  await page.goto('/quotes');
  await expect(page.getByText(`Page 1 of ${pages.length}`, {exact: true})).toBeVisible();
  await settled(page);
}

/** The seven pages of the 14 pictures. */
export const PICTURES = {
  policies: {name: 'Main', open: (page) => visit(page, '/policies', {policies: listOf(POLICY_ROWS)})},
  quotes: {name: 'Quotes', open: (page) => visit(page, '/quotes', {quotes: listOf(QUOTE_ROWS)})},
  newQuote: {
    name: 'NewQuote',
    open: async (page) => {
      await visit(page, '/quotes/new', {
        quotes: problem(400, 'VALIDATION_FAILED', {}, {insuredValue: 'INVALID_FORMAT', startDate: 'INVALID_FORMAT'}),
      });
      const form = new QuoteForm(page);
      await form.fill('Alder Court Offices', 'Office', '5000', '2026-12-01');
      await form.create.click();
      await expect(form.startDate).toHaveAttribute('aria-invalid', 'true');
    },
  },
  review: {name: 'QuoteReview', open: openQuote(ALDER)},
  ready: {name: 'QuoteReady', open: openQuote(TILDA)},
  issued: {name: 'QuoteIssued', open: openQuote(HARBOUR)},
  policy: {name: 'Policy', open: (page) => visit(page, `/policies/${POLICY_ID}`, {[`policies/${POLICY_ID}`]: withETag(POLICY_12, '"1"')})},
} satisfies Record<string, View>;

/** The question of `ConfirmChange.png` and `PhoneChange.png`: the change that made the second version of the policy above. */
export async function openChangePicture(page: Page): Promise<CancelForm> {
  const before = {...POLICY_12, versions: POLICY_12.versions.slice(0, 1), movements: POLICY_12.movements.slice(0, 1)};
  await page.route(ENDORSE_PREVIEW_API, (route) => route.fulfill(json({
    effectiveDate: '2027-02-01', daysRemaining: 242, daysInTerm: 365, before: {insuredValue: '300000.00', annualPremium: '630.00'},
    after: {insuredValue: '600000.00', annualPremium: '1386.00'}, amount: '501.24',
  })));
  await visit(page, `/policies/${POLICY_ID}`, {[`policies/${POLICY_ID}`]: withETag(before, '"0"')});
  const form = new CancelForm(page);
  await form.endorsement.fill('600000', '2027-02-01', 'New stock room');
  await form.endorsement.endorse.click();
  await expect(form.question).toBeVisible();
  await settled(page);
  return form;
}

/** The question of `ConfirmCancel.png` and `PhoneCancel.png`. */
export async function openCancelPicture(page: Page): Promise<CancelForm> {
  await page.route(CANCEL_PREVIEW_API, (route) => route.fulfill(json({
    effectiveDate: '2027-01-15', daysRemaining: 259, daysInTerm: 365, lastDayWithCover: '2027-01-14', refund: '-447.04',
    reversals: [{effectiveDate: '2027-02-01', amount: '-501.24'}], total: '-948.28',
  })));
  await PICTURES.policy.open(page);
  const form = new CancelForm(page);
  await form.fill('2027-01-15', 'The shop closes');
  await form.cancel.click();
  await expect(form.question).toBeVisible();
  await settled(page);
  return form;
}

export async function openPicture(page: Page, view: View): Promise<void> {
  await view.open(page);
  await expect(page.getByRole('term').or(page.getByRole('gridcell')).or(page.getByRole('textbox')).first()).toBeVisible();
  await settled(page);
  await markCards(page);
}

export type Place = {
  top: number; bottom: number; left: number; right: number; height: number;
  /** The middle of the first and of the last line of text. A browser puts the letters of any font in the middle of their line. */
  first: number; last: number; lines: number;
  textLeft: number; textRight: number; textWidth: number;
  paddings: number[]; radius: number;
  /** Of the element that has the text itself. */
  fontSize: number; weight: number; tabular: boolean; letterSpacing: number;
};

/** Where an element and its text are, as the browser draws them. For a field it is the outlined box around it. */
export async function place(element: Locator): Promise<Place> {
  await expect(element).toBeVisible();
  return element.evaluate((one) => {
    const outer = one.closest('.mat-mdc-text-field-wrapper') ?? one;
    const box = outer.getBoundingClientRect();
    const texts = document.createTreeWalker(one, NodeFilter.SHOW_TEXT);
    let holder: Element = one;
    const rects: DOMRect[] = [];
    while (texts.nextNode()) {
      if (texts.currentNode.textContent!.trim()) {
        holder = holder === one ? texts.currentNode.parentElement! : holder;
        const range = document.createRange();
        range.selectNodeContents(texts.currentNode);
        rects.push(...Array.from(range.getClientRects()).filter(({width}) => width > 0));
      }
    }
    const middles = rects.map(({top, bottom}) => (top + bottom) / 2);
    const [style, text] = [getComputedStyle(outer), getComputedStyle(holder)];
    const tenth = (value: number) => Math.round(value * 10) / 10;
    const [textLeft, textRight] = [Math.min(...rects.map(({left}) => left)), Math.max(...rects.map(({right}) => right))];
    return {
      top: tenth(box.top), bottom: tenth(box.bottom), left: tenth(box.left), right: tenth(box.right), height: tenth(box.height),
      first: tenth(Math.min(...middles)), last: tenth(Math.max(...middles)), lines: new Set(middles.map(Math.round)).size,
      textLeft: tenth(textLeft), textRight: tenth(textRight), textWidth: tenth(textRight - textLeft),
      paddings: [style.paddingLeft, style.paddingRight].map(Number.parseFloat), radius: Number.parseFloat(style.borderTopLeftRadius),
      fontSize: Number.parseFloat(text.fontSize), weight: Number(text.fontWeight), tabular: text.fontVariantNumeric.includes('tabular-nums'),
      letterSpacing: Number.parseFloat(text.letterSpacing) || 0,
    };
  });
}
