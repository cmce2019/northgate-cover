import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import type { Policy } from '../../../../../src/frontend/src/app/features/policies/policies-api';
import { PolicyDetails } from '../../../../../src/frontend/src/app/features/policies/details/policy-details';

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
  inForceToday: true,
  reversed: false,
  rating: RATING,
};
const SECOND = {
  ...FIRST,
  number: 2,
  insuredValue: '600000.00',
  annualPremium: '1386.00',
  effectiveFrom: '2027-06-24',
  inForceToday: false,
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
  /** Every value of each term. */
  function terms(policy: Policy): Record<string, string[]> {
    TestBed.configureTestingModule({ providers: [provideRouter([])] });
    const fixture = TestBed.createComponent(PolicyDetails);
    fixture.componentRef.setInput('policy', policy);
    fixture.componentRef.setInput('businessTypes', []);
    fixture.detectChanges();
    const values: Record<string, string[]> = {};
    let term = '';
    for (const element of (fixture.nativeElement as HTMLElement).querySelectorAll('dt, dd')) {
      const text = element.textContent?.trim() ?? '';
      if (element.tagName === 'DT') {
        term = text;
        values[term] = [];
      } else {
        values[term].push(text);
      }
    }
    return values;
  }

  it('R05_AC2_shows_the_premium_in_force_and_no_scheduled_premium_without_a_later_version', () => {
    const shown = terms(POLICY);

    expect(shown['Premium in force']).toEqual(['€630.00']);
    expect(shown['Scheduled premium']).toBeUndefined();
  });

  it('R05_AC2_shows_each_scheduled_premium_with_its_date_under_one_term', () => {
    const third = {
      ...SECOND,
      number: 3,
      annualPremium: '1617.00',
      effectiveFrom: '2027-09-14',
    };

    const shown = terms({ ...POLICY, versions: [FIRST, SECOND, third] });

    expect(shown['Scheduled premium']).toEqual([
      '€1,386.00 from 24 Jun 2027',
      '€1,617.00 from 14 Sep 2027',
    ]);
  });

  it.each([
    [{ noPremiumReason: 'NOT_STARTED' }, 'None. The term starts on 23 Dec 2026.'],
    [{ noPremiumReason: 'ENDED' }, 'None. The term ended on 22 Dec 2027.'],
    [
      { noPremiumReason: 'CANCELLED', cancelledFrom: '2027-06-06' },
      'None. The policy is cancelled from 6 Jun 2027.',
    ],
    [{}, 'None.'],
  ] as const)('R05_AC3_says_why_there_is_no_premium_%o', (more, text) => {
    expect(terms({ ...NONE, ...more })['Premium in force']).toEqual([text]);
  });
});
