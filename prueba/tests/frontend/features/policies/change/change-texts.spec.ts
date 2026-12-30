import { endorsementQuestion } from '../../../../../src/frontend/src/app/features/policies/change/change-texts';

const ENDORSEMENT = {
  effectiveDate: '2027-06-24',
  daysRemaining: 182,
  daysInTerm: 365,
  before: { insuredValue: '300000.00', annualPremium: '630.00' },
  after: { insuredValue: '600000.00', annualPremium: '1386.00' },
  amount: '376.96',
  reversals: [],
};

describe('the texts of a question before a change', () => {
  it.each([
    ['376.96', [], 'Additional premium', '€376.96', []],
    ['0.00', [], 'No change in the premium', '€0.00', []],
    [
      '-261.89',
      [{ effectiveDate: '2027-06-24', amount: '-376.96' }],
      'Premium to give back',
      '€261.89',
      [{ text: 'Change from 24 Jun 2027, reversed', amount: '-€376.96' }],
    ],
  ])('S23_AC6_names_a_change_of_%s', (amount, reversals, label, shown, lines) => {
    const question = endorsementQuestion('NC-000123', { ...ENDORSEMENT, amount, reversals });

    expect([question.label, question.amount]).toEqual([label, shown]);
    expect(question.below).toBe('For 182 of 365 days of the term');
    expect(question.lines).toEqual(lines);
  });
});
