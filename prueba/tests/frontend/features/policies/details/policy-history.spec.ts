import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import type { Policy } from '../../../../../src/frontend/src/app/features/policies/policies-api';
import { PolicyHistory } from '../../../../../src/frontend/src/app/features/policies/details/policy-history';
import { link, rows } from '../../../testing/page';

const VERSION = {
  number: 1,
  insuredValue: '300000.00',
  annualPremium: '630.00',
  effectiveFrom: '2026-12-23',
  state: 'IN_FORCE' as const,
  rating: {
    ratePerThousand: '2.10',
    loadingThreshold: '500000.00',
    loadingFactor: '1.10',
    minimumPremium: '150.00',
    loadingApplied: false,
    minimumApplied: false,
  },
};
const MOVEMENT = {
  id: 'm1',
  type: 'ISSUE',
  effectiveDate: '2026-12-23',
  amount: '630.00',
  reason: 'Issued from quote q1',
  recordedBy: { id: 'agent-b', name: 'Agent B' },
  recordedAt: '2026-12-23T09:15:30.123456Z',
} as const;
const POLICY: Policy = {
  id: 'p1',
  number: 'NC-000123',
  quoteId: 'q1',
  businessName: 'Corner Shop',
  businessType: 'RETAIL_SHOP',
  status: 'ACTIVE',
  termStart: '2026-12-23',
  termEnd: '2027-12-22',
  premiumInForce: '630.00',
  versions: [VERSION],
  movements: [
    MOVEMENT,
    { ...MOVEMENT, id: 'm2', type: 'CANCELLATION', amount: '-379.73', reason: 'a\n<b>b</b>' },
  ],
};

describe('PolicyHistory', () => {
  function render() {
    TestBed.configureTestingModule({ providers: [provideRouter([])] });
    const fixture = TestBed.createComponent(PolicyHistory);
    fixture.componentRef.setInput('policy', POLICY);
    fixture.detectChanges();
    return fixture.nativeElement as HTMLElement;
  }

  it('NFR1_AC1_shows_each_movement_with_its_reason_as_text_its_author_and_its_time', () => {
    const page = render();

    expect(rows(page, 'Premium movements')).toEqual([
      'Issue 23 Dec 2026 €630.00 Issued from quote Agent B, 23 Dec 2026, 09:15 UTC',
      'Cancellation 23 Dec 2026 -€379.73 a <b>b</b> Agent B, 23 Dec 2026, 09:15 UTC',
    ]);
    expect(link(page, 'Issued from quote')?.pathname).toBe('/quotes/q1');
  });
});
