import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import type { Policy } from '../../../../../src/frontend/src/app/features/policies/policies-api';
import { PolicyDetails } from '../../../../../src/frontend/src/app/features/policies/details/policy-details';
import { text } from '../../../testing/page';

const RATING = {
  ratePerThousand: '2.10',
  loadingThreshold: '500000.00',
  loadingFactor: '1.10',
  minimumPremium: '150.00',
  loadingApplied: false,
  minimumApplied: false,
};
const FIRST = {
  number: 1,
  insuredValue: '300000.00',
  annualPremium: '630.00',
  effectiveFrom: '2026-12-23',
  state: 'IN_FORCE' as const,
  rating: RATING,
};
const SECOND = {
  ...FIRST,
  number: 2,
  insuredValue: '600000.00',
  annualPremium: '1386.00',
  effectiveFrom: '2027-06-24',
  state: 'SCHEDULED' as const,
};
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
  versions: [FIRST],
  movements: [],
};
const NONE: Policy = { ...POLICY, premiumInForce: null, versions: [] };

describe('PolicyDetails', () => {
  function shown(policy: Policy): string {
    TestBed.configureTestingModule({ providers: [provideRouter([])] });
    const fixture = TestBed.createComponent(PolicyDetails);
    fixture.componentRef.setInput('policy', policy);
    fixture.detectChanges();
    return text(fixture.nativeElement);
  }

  it('S22_AC5_shows_each_scheduled_version_under_its_own_date_oldest_first', () => {
    const third = {
      ...SECOND,
      number: 3,
      annualPremium: '1617.00',
      effectiveFrom: '2027-09-14',
    };

    expect(shown({ ...POLICY, versions: [FIRST, SECOND, third] })).toContain(
      'Annual premium in force today €630.00 Insured value €300,000.00 ' +
        'Scheduled from 24 Jun 2027 €1,386.00 Insured value €600,000.00 ' +
        'Scheduled from 14 Sep 2027 €1,617.00 Insured value €600,000.00',
    );
  });

  it.each([
    [{ noPremiumReason: 'NOT_STARTED' }, 'None. The term starts on 23 Dec 2026.'],
    [{ noPremiumReason: 'ENDED' }, 'None. The term ended on 22 Dec 2027.'],
    [
      { noPremiumReason: 'CANCELLED', cancelledFrom: '2027-06-06' },
      'None. The policy is cancelled from 6 Jun 2027.',
    ],
    [{}, 'None.'],
  ] as const)('R05_AC3_says_why_there_is_no_premium_%o', (more, reason) => {
    expect(shown({ ...NONE, ...more })).toContain(`Premium in force ${reason} Term start`);
  });
});
