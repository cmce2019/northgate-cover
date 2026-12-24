import {expect, type APIRequestContext, type Locator, type Page} from '@playwright/test';
import {execFileSync} from 'node:child_process';
import {day, QUOTE} from './quotes';

export const REVIEW_API = '**/api/v1/quotes/*/review';
export const WAITING_SENTENCE = 'Another agent must review this quote before a policy can be issued.';

/** Two reasons, with thresholds that no configuration has: the page must take them from here. */
export const PENDING = {
  ...QUOTE,
  businessType: 'RESTAURANT',
  insuredValue: '1500000.00',
  annualPremium: '5610.00',
  status: 'PENDING_REVIEW',
  reviewReasons: [{code: 'HIGH_VALUE', threshold: '1234567.89'}, {code: 'HIGH_RISK_BUSINESS', threshold: '345678.90'}],
};

export const REVIEW = {
  decision: 'APPROVED',
  comment: 'Seen on site',
  reviewedBy: {id: 'agent-c', name: 'Agent C'},
  reviewedAt: '2026-12-23T09:15:30.123456Z',
};

export const APPROVED = {...PENDING, status: 'READY', review: REVIEW};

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
export async function createWaiting(request: APIRequestContext, businessName: string): Promise<string> {
  const created = await request.post('/api/v1/quotes', {
    data: {businessName, businessType: 'RESTAURANT', insuredValue: '600000.00', startDate: day(1)},
  });
  expect(created.status(), await created.text()).toBe(201);
  return (await created.json()).id;
}

/** The running copy has one agent. The quote gets another creator in the database, so that this agent can review it. */
export function giveToAnotherAgent(baseURL: string | undefined, quoteId: string): void {
  expect(quoteId).toMatch(/^[0-9a-f-]{36}$/);
  const docker = (...args: string[]) => execFileSync('docker', args, {encoding: 'utf8'}).trim();
  const port = new URL(baseURL ?? '').port;
  const project = docker('ps', '--filter', `publish=${port}`, '--format', '{{.Label "com.docker.compose.project"}}');
  expect(project, `the project that publishes port ${port}`).toMatch(/^\S+$/);
  const database = docker('ps', '-q', '--filter', `label=com.docker.compose.project=${project}`,
    '--filter', 'label=com.docker.compose.service=db');
  expect(database, 'its database').toMatch(/^\w+$/);
  const changed = docker('exec', database, 'psql', '-U', 'northgate', '-d', 'northgate', '-v', 'ON_ERROR_STOP=1', '-c',
    `update quote set created_by_id = 'agent-z', created_by_name = 'Agent Z' where id = '${quoteId}'`);
  expect(changed).toBe('UPDATE 1');
}
