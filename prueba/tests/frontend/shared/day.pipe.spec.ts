import { DayPipe } from '../../../src/frontend/src/app/shared/day.pipe';

describe('DayPipe', () => {
  it.each([
    ['2027-01-22', '22 Jan 2027'],
    ['2026-12-05', '5 Dec 2026'],
  ])('R01_AC6_shows_%s_as_%s', (date, shown) => {
    expect(new DayPipe().transform(date)).toBe(shown);
  });
});
