import {expect, type APIRequestContext, type Locator, type Page} from '@playwright/test';
import {randomUUID} from 'node:crypto';
import {day, json, REFERENCE_DATA} from '../quotes/quotes';
import {POLICY, POLICY_ID} from './policies';

export const POLICY_API = `**/api/v1/policies/${POLICY_ID}`;
export const ENDORSE_API = '**/api/v1/policies/*/endorsements';

const [firstVersion] = POLICY.versions;
const [issue] = POLICY.movements;

/** POLICY after a change to 600,000.00 from 24 June 2027. */
export const ENDORSED = {
  ...POLICY,
  versions: [
    firstVersion,
    {
      ...firstVersion, number: 2, insuredValue: '600000.00', annualPremium: '1386.00', effectiveFrom: '2027-06-24', inForceToday: false,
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

/** The answer of the API with a policy. */
export const withETag = (policy: object, etag: string) => ({...json(policy), headers: {etag}});

export const isEndorse = (request: {method(): string; url(): string}) =>
  request.method() === 'POST' && /^\/api\/v1\/policies\/[0-9a-f-]{36}\/endorsements$/.test(new URL(request.url()).pathname);

/** What the page sent to change a policy. */
export type Sent = {key: string; ifMatch: string; body: unknown};

export class EndorseForm {
  readonly heading: Locator;
  readonly value: Locator;
  readonly date: Locator;
  readonly reason: Locator;
  readonly endorse: Locator;
  readonly reload: Locator;
  readonly alert: Locator;
  readonly saved: Locator;

  constructor(readonly page: Page) {
    this.heading = page.getByRole('heading', {name: 'Endorse policy', exact: true});
    this.value = page.getByLabel('New insured value', {exact: true});
    this.date = page.getByLabel('Effective date', {exact: true});
    this.reason = page.getByLabel('Reason', {exact: true});
    this.endorse = page.getByRole('button', {name: 'Endorse', exact: true});
    this.reload = page.getByRole('button', {name: 'Reload policy', exact: true});
    this.alert = page.getByRole('alert');
    this.saved = page.getByRole('status').filter({hasText: /^\s*Endorsement saved\.\s*$/});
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

  async fill(value: string, date: string, reason: string): Promise<void> {
    await this.value.fill(value);
    await this.date.fill(date);
    await this.reason.fill(reason);
  }

  async expectValues(value: string, date: string, reason: string): Promise<void> {
    await expect(this.value).toHaveValue(value);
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
