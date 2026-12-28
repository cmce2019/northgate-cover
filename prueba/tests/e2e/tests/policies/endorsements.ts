import {expect, type APIRequestContext, type Locator, type Page} from '@playwright/test';
import {randomUUID} from 'node:crypto';
import {day, json, problem, REFERENCE_DATA} from '../quotes/quotes';
import {POLICY, POLICY_ID} from './policies';

export const POLICY_API = `**/api/v1/policies/${POLICY_ID}`;
export const ENDORSE_API = '**/api/v1/policies/*/endorsements';
export const ENDORSE_PREVIEW_API = `${ENDORSE_API}/preview`;

const [firstVersion] = POLICY.versions;
const [issue] = POLICY.movements;

/** POLICY after a change to 600,000.00 from 24 June 2027. */
export const ENDORSED = {
  ...POLICY,
  versions: [
    firstVersion,
    {
      ...firstVersion, number: 2, insuredValue: '600000.00', annualPremium: '1386.00', effectiveFrom: '2027-06-24', state: 'SCHEDULED',
      rating: {...firstVersion.rating, loadingApplied: true},
    },
  ],
  movements: [
    issue,
    {
      ...issue, id: '019b4a5e-7c00-7abc-8def-bbbbbbbbbbbb', type: 'ENDORSEMENT', effectiveDate: '2027-06-24', amount: '376.96',
      reason: 'New stock',
    },
  ],
};

/** ENDORSED after another change, to 700,000.00 from the same day. */
export const ENDORSED_AGAIN = {
  ...ENDORSED,
  versions: [...ENDORSED.versions, {...ENDORSED.versions[1], number: 3, insuredValue: '700000.00', annualPremium: '1617.00'}],
  movements: [
    ...ENDORSED.movements, {...ENDORSED.movements[1], id: '019b4a5e-7c00-7abc-8def-eeeeeeeeeeee', amount: '115.18', reason: 'More stock'},
  ],
};

/** What the API says before the change from POLICY to ENDORSED. */
export const ENDORSEMENT_PREVIEW = {
  effectiveDate: '2027-06-24', daysRemaining: 182, daysInTerm: 365,
  before: {insuredValue: '300000.00', annualPremium: '630.00'}, after: {insuredValue: '600000.00', annualPremium: '1386.00'},
  amount: '376.96',
};

/** The answer of the API with a policy. */
export const withETag = (policy: object, etag: string) => ({...json(policy), headers: {etag}});

export const isEndorse = (request: {method(): string; url(): string}) =>
  request.method() === 'POST' && /^\/api\/v1\/policies\/[0-9a-f-]{36}\/endorsements$/.test(new URL(request.url()).pathname);

export const isEndorsePreview = (request: {method(): string; url(): string}) =>
  request.method() === 'POST' && /^\/api\/v1\/policies\/[0-9a-f-]{36}\/endorsements\/preview$/.test(new URL(request.url()).pathname);

/** What the page sent to change a policy. */
export type Sent = {key: string; ifMatch: string; body: unknown};
/** What the page sent to know the money of a change. `keyed` is true if it had the key that only a change has. */
export type Asked = {ifMatch: string; body: Record<string, string>; keyed: boolean};

/** Answers every preview in the browser and keeps what the page sent. */
export async function answerPreviews(page: Page, api: string,
  answers: (body: Record<string, string>, press: number) => ReturnType<typeof json>): Promise<Asked[]> {
  const asked: Asked[] = [];
  await page.route(api, (route) => {
    const request = route.request();
    const body: Record<string, string> = request.postDataJSON();
    asked.push({ifMatch: request.headers()['if-match'], body, keyed: 'idempotency-key' in request.headers()});
    return route.fulfill(answers(body, asked.length));
  });
  return asked;
}

/** The answer for a body: `VALIDATION_FAILED` if a field is empty, as the API does, or else the preview. */
export function previewFor(body: Record<string, string>, preview: object): ReturnType<typeof json> {
  const empty = Object.keys(body).filter((field) => !body[field].trim());
  return empty.length ? problem(400, 'VALIDATION_FAILED', {}, Object.fromEntries(empty.map((field) => [field, 'REQUIRED']))) : json(preview);
}

export class EndorseForm {
  readonly heading: Locator;
  readonly value: Locator;
  readonly date: Locator;
  readonly reason: Locator;
  /** The button of the form, `Review change`. It only asks what the change costs. */
  readonly endorse: Locator;
  readonly question: Locator;
  readonly back: Locator;
  readonly confirm: Locator;
  readonly reload: Locator;
  readonly alert: Locator;
  readonly saved: Locator;
  private previewed = false;

  constructor(readonly page: Page) {
    this.heading = page.getByRole('heading', {name: 'Endorse policy', exact: true});
    this.value = page.getByLabel('New insured value', {exact: true});
    this.date = page.getByLabel('Effective date', {exact: true});
    this.reason = page.getByLabel('Reason', {exact: true});
    this.endorse = page.getByRole('button', {name: 'Review change', exact: true});
    // A closed dialog has no role, so nothing in it is found either.
    this.question = page.getByRole('dialog');
    this.back = this.question.getByRole('button', {name: 'Go back', exact: true});
    this.confirm = this.question.getByRole('button', {name: 'Confirm change', exact: true});
    this.reload = page.getByRole('button', {name: 'Reload policy', exact: true});
    this.alert = page.getByRole('alert');
    this.saved = page.getByRole('status').filter({
      hasText: /^\s*Endorsement saved\. (Additional premium|Premium to give back|No change in the premium): €[\d,]+\.\d\d\.\s*$/,
    });
  }

  async open(policyId: string = POLICY_ID): Promise<void> {
    await this.page.goto(`/policies/${policyId}`);
    await expect(this.heading).toBeVisible();
    await expect(this.endorse).toBeEnabled();
  }

  /** Opens a policy that no API has. `current` is what the API answers now. */
  async openMocked(current: () => ReturnType<typeof withETag> = () => withETag(POLICY, '"0"')): Promise<void> {
    await this.page.route('**/api/v1/reference-data', (route) => route.fulfill(json(REFERENCE_DATA)));
    await this.page.route(POLICY_API, (route) => route.fulfill(current()));
    if (!this.previewed) {
      await this.answerPreview((body) => previewFor(body, {...ENDORSEMENT_PREVIEW, effectiveDate: body.effectiveDate}));
    }
    await this.open();
  }

  /** Answers every change in the browser and keeps what the page sent. */
  async answer(answers: (press: number) => ReturnType<typeof json>): Promise<Sent[]> {
    const sent: Sent[] = [];
    await this.page.route(ENDORSE_API, (route) => {
      const request = route.request();
      sent.push({key: request.headers()['idempotency-key'], ifMatch: request.headers()['if-match'], body: request.postDataJSON()});
      return route.fulfill(answers(sent.length));
    });
    return sent;
  }

  /** Answers every preview in the browser. Without it, `openMocked` answers with the money of ENDORSED. */
  answerPreview(answers: (body: Record<string, string>, press: number) => ReturnType<typeof json>): Promise<Asked[]> {
    this.previewed = true;
    return answerPreviews(this.page, ENDORSE_PREVIEW_API, answers);
  }

  /** Both presses that a change needs. */
  async send(): Promise<void> {
    await this.endorse.click();
    await this.confirm.click();
    await expect(this.question).toHaveCount(0);
  }

  async fill(value: string, date: string, reason: string): Promise<void> {
    await this.value.fill(value);
    await this.date.fill(date);
    await this.reason.fill(reason);
  }

  /**
   * An amount is compared without its commas and with two decimals: the field shows its format only while it does not have the focus,
   * which the tests of S39 check. Any other text must be exactly the same.
   */
  async expectValues(value: string, date: string, reason: string): Promise<void> {
    if (/^\d+(\.\d{1,2})?$/.test(value)) {
      const [whole, decimals = ''] = value.split('.');
      const plain = `${whole}.${decimals.padEnd(2, '0')}`;
      const inGroups = plain.replace(/\B(?=(\d{3})+\.)/g, ',');
      await expect(this.value).toHaveValue(new RegExp(`^(${plain}|${inGroups})$`.replaceAll('.', String.raw`\.`)));
    } else {
      await expect(this.value).toHaveValue(value);
    }
    await expect(this.date).toHaveValue(date);
    await expect(this.reason).toHaveValue(reason);
  }
}

/** A policy of the running API: Retail, 300,000.00, premium 630.00, from today. */
export async function issuePolicy(request: APIRequestContext, businessName: string): Promise<string> {
  const quote = await request.post('/api/v1/quotes', {
    data: {businessName, businessType: 'RETAIL_SHOP', insuredValue: '300000.00', startDate: day(0)},
  });
  expect(quote.status(), await quote.text()).toBe(201);
  const policy = await request.post('/api/v1/policies', {
    headers: {'Idempotency-Key': randomUUID()},
    data: {quoteId: (await quote.json()).id},
  });
  expect(policy.status(), await policy.text()).toBe(201);
  return (await policy.json()).id;
}

/** The visible text of the elements that `aria-describedby` names: the hint, and the error if there is one. */
export function description(field: Locator): Promise<string> {
  return field.evaluate((element) =>
    (element.getAttribute('aria-describedby') ?? '').split(/\s+/).filter(Boolean)
      .map((id) => document.getElementById(id)?.innerText.trim() ?? '').filter(Boolean).join(' '));
}

/** The field has an error next to it that it did not have `before`. */
export async function expectWrong(field: Locator, before: string): Promise<void> {
  await expect(field).toHaveAttribute('aria-invalid', 'true');
  await expect.poll(() => description(field)).not.toBe(before);
  expect(await description(field)).toMatch(/\w+ \w+/);
  expect(await description(field)).not.toMatch(/undefined|null|NaN|\[object|[A-Z]+_[A-Z]+|for other clients/);
}
