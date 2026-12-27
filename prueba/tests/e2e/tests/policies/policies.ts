import {expect, type Locator, type Page} from '@playwright/test';
import {day, detail, QUOTE, QUOTE_ID, titleName, titleStatus, withStatus} from '../quotes/quotes';

export const POLICY_ID = '019b4a5e-7c00-7abc-8def-ba9876543210';
export const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

const rating = {
  ratePerThousand: '2.10', loadingThreshold: '500000.00', loadingFactor: '1.10', minimumPremium: '150.00', loadingApplied: false,
  minimumApplied: false,
};

/** The answer of the API for a policy. Tests change it to reach what the running application cannot show today. */
export const POLICY = {
  id: POLICY_ID,
  number: 'NC-000123',
  quoteId: QUOTE_ID,
  businessName: 'Corner Shop',
  businessType: 'RETAIL_SHOP',
  status: 'ACTIVE',
  termStart: '2026-12-23',
  termEnd: '2027-12-22',
  premiumInForce: '630.00',
  versions: [
    {number: 1, insuredValue: '300000.00', annualPremium: '630.00', effectiveFrom: '2026-12-23', state: 'IN_FORCE', rating},
  ],
  movements: [{
    id: '019b4a5e-7c00-7abc-8def-aaaaaaaaaaaa', type: 'ISSUE', effectiveDate: '2026-12-23', amount: '630.00',
    reason: `Issued from quote ${QUOTE_ID}`, recordedBy: {id: 'agent-b', name: 'Agent B'}, recordedAt: '2026-12-23T09:15:30.123456Z',
  }],
};

export const ISSUED_QUOTE = {...withStatus(QUOTE, 'ISSUED'), policy: {id: POLICY_ID, number: POLICY.number}};

export const issueButton = (page: Page): Locator => page.getByRole('button', {name: 'Issue policy', exact: true});

export const isIssue = (request: {method(): string; url(): string}) =>
  request.method() === 'POST' && new URL(request.url()).pathname === '/api/v1/policies';

export async function expectPolicy(page: Page, number: string, details: Record<string, string>): Promise<void> {
  await expect(page.getByRole('heading', {name: `Policy ${number}`, exact: true})).toBeVisible();
  const {Status: status, 'Business name': name, 'Business type': type, ...others} = details;
  if (status) {
    await expect(titleStatus(page), 'Status').toHaveText(status);
  }
  if (name) {
    // One line has both, such as `Harbour Lane Books, retail shop` (S22_AC3).
    const text = (await titleName(page).innerText()).trim();
    expect(text.slice(0, name.length + 2), 'Business name').toBe(`${name}, `);
    if (type) {
      expect(text, 'Business name and type').toBe(`${name}, ${type.toLowerCase()}`);
    }
  }
  for (const [term, value] of Object.entries(others)) {
    await expect(detail(page, term), term).toHaveText(value);
  }
}

/** The last day of a term that starts today, in the business time zone. */
export function termEnd(): string {
  const [year, month, dayOfMonth] = day(0).split('-').map(Number);
  // A term from 29 February ends on 27 February (A5). JavaScript would move its anniversary to 1 March.
  const next = month === 2 && dayOfMonth === 29 ? new Date(Date.UTC(year + 1, 1, 28)) : new Date(Date.UTC(year + 1, month - 1, dayOfMonth));
  next.setUTCDate(next.getUTCDate() - 1);
  return next.toISOString().slice(0, 10);
}
