import { AmountPipe, groupThousands } from '../../../src/frontend/src/app/shared/amount.pipe';

describe('AmountPipe', () => {
  it.each([
    ['-379.73', '-€379.73'],
    ['-1234.56', '-€1,234.56'],
    ['0.00', '€0.00'],
    ['1050.00', '€1,050.00'],
    ['9007199254740993.01', '€9,007,199,254,740,993.01'],
  ])('R01_AC6_shows_%s_as_%s', (amount, shown) => {
    expect(new AmountPipe().transform(amount)).toBe(shown);
  });

  it('R01_AC7_groups_an_amount_without_the_currency', () => {
    expect(groupThousands('2000000.00')).toBe('2,000,000.00');
  });

  it.each([
    ['.50', '.50'],
    ['7.05', '7.05'],
    ['100.00', '100.00'],
    ['1000.01', '1,000.01'],
    ['123456.78', '123,456.78'],
    ['1234567.89', '1,234,567.89'],
  ])('S46_AC1_groups_%s_as_%s', (amount, shown) => {
    expect(groupThousands(amount)).toBe(shown);
  });

  it('S46_AC1_groups_an_amount_of_200000_digits', () => {
    expect(groupThousands('1'.repeat(200_000))).toBe(`11${',111'.repeat(66_666)}`);
  });
});
