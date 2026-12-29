import { DateTimePipe } from '../../../src/frontend/src/app/shared/date-time.pipe';

describe('DateTimePipe', () => {
  it.each([
    ['2026-12-23T09:15:30.123456Z', '23 Dec 2026, 09:15 UTC'],
    ['2027-01-05T00:00:00Z', '5 Jan 2027, 00:00 UTC'],
    ['2027-12-31T23:59:59.999999Z', '31 Dec 2027, 23:59 UTC'],
  ])('R07_AC4_shows_%s_as_%s', (instant, shown) => {
    expect(new DateTimePipe().transform(instant)).toBe(shown);
  });
});
