import type { Policy } from './policies-api';
import { versionStates } from './policy-state';

type Version = Policy['versions'][number];

function version(number: number, effectiveFrom: string, more: Partial<Version> = {}): Version {
  return {
    number,
    effectiveFrom,
    insuredValue: '300000.00',
    annualPremium: '630.00',
    inForceToday: false,
    reversed: false,
    rating: {
      ratePerThousand: '2.10',
      loadingThreshold: '500000.00',
      loadingFactor: '1.10',
      minimumPremium: '150.00',
      loadingApplied: false,
      minimumApplied: false,
    },
    ...more,
  };
}

const FIRST = version(1, '2026-12-23', { inForceToday: true });
const NOT_STARTED = { noPremiumReason: 'NOT_STARTED' as const };

describe('versionStates', () => {
  it('R05_AC2_schedules_only_the_newest_of_two_versions_from_the_same_day', () => {
    const versions = [FIRST, version(2, '2027-06-24'), version(3, '2027-06-24')];

    expect(versionStates({ versions })).toEqual(['In force', 'Not in force', 'Scheduled']);
  });

  it('R05_AC2_schedules_no_version_from_the_day_of_the_cancellation', () => {
    const versions = [FIRST, version(2, '2027-06-24'), version(3, '2027-06-24')];

    expect(versionStates({ versions, cancelledFrom: '2027-06-24' })).toEqual([
      'In force',
      'Not in force',
      'Not in force',
    ]);
  });

  it('R05_AC2_marks_a_reversed_version_and_ignores_it_for_the_others', () => {
    const versions = [
      FIRST,
      version(2, '2027-06-24'),
      version(3, '2027-06-24', { reversed: true }),
    ];

    expect(versionStates({ versions })).toEqual(['In force', 'Scheduled', 'Reversed']);
  });

  it('R05_AC2_does_not_schedule_a_version_older_than_the_one_in_force', () => {
    const versions = [version(1, '2026-12-23'), version(2, '2027-06-24', { inForceToday: true })];

    expect(versionStates({ versions })).toEqual(['Not in force', 'In force']);
  });

  it('R05_AC3_schedules_before_the_term_and_not_the_version_from_the_day_of_the_cancellation', () => {
    const versions = [version(1, '2027-01-10'), version(2, '2027-02-01')];

    expect(versionStates({ versions, cancelledFrom: '2027-02-01', ...NOT_STARTED })).toEqual([
      'Scheduled',
      'Not in force',
    ]);
  });

  it('R05_AC3_schedules_nothing_after_the_term', () => {
    const versions = [version(1, '2026-12-23'), version(2, '2027-06-24')];

    expect(versionStates({ versions, noPremiumReason: 'ENDED' })).toEqual([
      'Not in force',
      'Not in force',
    ]);
  });
});
