import {expect, type APIRequestContext, type Locator, type Page} from '@playwright/test';
import {authorization} from '../login/login';
import {day, QUOTE, withStatus} from './quotes';

export const REVIEW_API = '**/api/v1/quotes/*/review';
export const WAITING_SENTENCE = 'Another agent must review this quote before a policy can be issued.';
/** What the creator of a quote that waits sees in place of the form (S31_AC4). */
export const OWN_QUOTE_SENTENCE = 'You created this quote, so another agent must review it.';

/** Two reasons, with thresholds that no configuration has: the page must take them from here. */
export const PENDING = {
  ...withStatus(QUOTE, 'PENDING_REVIEW'),
  businessType: 'RESTAURANT',
  insuredValue: '1500000.00',
  annualPremium: '5610.00',
  reviewReasons: [{code: 'HIGH_VALUE', threshold: '1234567.89'}, {code: 'HIGH_RISK_BUSINESS', threshold: '345678.90'}],
};

export const REVIEW = {
  decision: 'APPROVED',
  comment: 'Seen on site',
  reviewedBy: {id: 'agent-c', name: 'Agent C'},
  reviewedAt: '2026-12-23T09:15:30.123456Z',
};

export const APPROVED = {...withStatus(PENDING, 'READY'), review: REVIEW};

export const reviewHeading = (page: Page): Locator => page.getByRole('heading', {name: 'Review', exact: true});

export class ReviewForm {
  readonly comment: Locator;
  readonly approve: Locator;
  readonly reject: Locator;

  constructor(page: Page) {
    this.comment = page.getByRole('textbox', {name: 'Comment', exact: true});
    this.approve = page.getByRole('button', {name: 'Approve', exact: true});
    this.reject = page.getByRole('button', {name: 'Reject', exact: true});
  }

  async expectAbsent(): Promise<void> {
    for (const control of [this.comment, this.approve, this.reject]) {
      await expect(control).toHaveCount(0);
    }
  }
}

/** A Restaurant with 600,000.00, which waits for a review. Returns its ID. */
export async function createWaiting(request: APIRequestContext, businessName: string, headers: Record<string, string> = {}): Promise<string> {
  const created = await request.post('/api/v1/quotes', {
    headers,
    data: {businessName, businessType: 'RESTAURANT', insuredValue: '600000.00', startDate: day(1)},
  });
  expect(created.status(), await created.text()).toBe(201);
  return (await created.json()).id;
}

/** Of Bruno Field, so that Alba Marsh, who is logged in, can review it. */
export async function createWaitingOfAnotherAgent(request: APIRequestContext, businessName: string): Promise<string> {
  return createWaiting(request, businessName, await authorization(process.env['BASE_URL']!, 'agent-b'));
}
