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
  /** Every value of each term. */
  function terms(policy: Policy): Record<string, string[]> {
    TestBed.configureTestingModule({ providers: [provideRouter([])] });
    const fixture = TestBed.createComponent(PolicyDetails);
    fixture.componentRef.setInput('policy', policy);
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

  it('S22_AC5_shows_the_premium_and_the_insured_value_of_today_and_nothing_scheduled', () => {
    const shown = terms(POLICY);

    expect(shown['Annual premium in force today']).toEqual([
      '€630.00',
      'Insured value €300,000.00',
    ]);
    expect(Object.keys(shown)).toEqual([
      'Annual premium in force today',
      'Term start',
      'Term end',
      'Quote',
    ]);
  });

  it('S22_AC5_shows_each_scheduled_version_under_its_own_date_oldest_first', () => {
    const third = {
      ...SECOND,
      number: 3,
      annualPremium: '1617.00',
      effectiveFrom: '2027-09-14',
    };

    const shown = terms({ ...POLICY, versions: [FIRST, SECOND, third] });

    expect(Object.keys(shown).slice(0, 3)).toEqual([
      'Annual premium in force today',
      'Scheduled from 24 Jun 2027',
      'Scheduled from 14 Sep 2027',
    ]);
    expect(shown['Scheduled from 24 Jun 2027']).toEqual(['€1,386.00', 'Insured value €600,000.00']);
  });

  it('S22_AC5_takes_the_insured_value_of_the_version_that_the_api_says_is_in_force', () => {
    const shown = terms({
      ...POLICY,
      premiumInForce: '1386.00',
      versions: [
        { ...FIRST, state: 'NOT_IN_FORCE' },
        { ...SECOND, state: 'IN_FORCE' },
      ],
    });

    expect(shown['Annual premium in force today']).toEqual([
      '€1,386.00',
      'Insured value €600,000.00',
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
