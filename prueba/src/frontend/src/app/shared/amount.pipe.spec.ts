import { AmountPipe, groupThousands } from './amount.pipe';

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
});
