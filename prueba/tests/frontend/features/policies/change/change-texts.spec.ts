import {
  cancellationQuestion,
  cancelledMessage,
  endorsedMessage,
  endorsementQuestion,
  opposite,
  totalText,
} from '../../../../../src/frontend/src/app/features/policies/change/change-texts';

const ENDORSEMENT = {
  effectiveDate: '2027-06-24',
  daysRemaining: 182,
  daysInTerm: 365,
  before: { insuredValue: '300000.00', annualPremium: '630.00' },
  after: { insuredValue: '600000.00', annualPremium: '1386.00' },
  amount: '376.96',
};
const CANCELLATION = {
  effectiveDate: '2027-06-06',
  daysRemaining: 200,
  daysInTerm: 365,
  lastDayWithCover: '2027-06-05',
  refund: '-345.21',
  reversals: [{ effectiveDate: '2027-06-24', amount: '-376.96' }],
  total: '-722.17',
};

describe('the texts of a question before a change', () => {
  it.each([
    ['376.96', 'Additional premium', '€376.96'],
    ['-376.96', 'Premium to give back', '€376.96'],
    ['0.00', 'No change in the premium', '€0.00'],
  ])('S23_AC6_names_a_change_of_%s', (amount, label, shown) => {
    const question = endorsementQuestion('NC-000123', { ...ENDORSEMENT, amount });

    expect([question.label, question.amount]).toEqual([label, shown]);
    expect(question.below).toBe('For 182 of 365 days of the term');
  });

  it.each([
    ['-722.17', 'Total refund', '€722.17'],
    ['10.00', 'Additional premium', '€10.00'],
    ['0.00', 'Total refund', '€0.00'],
  ])('S23_AC6_names_a_total_of_%s', (total, label, shown) => {
    expect(totalText(total)).toEqual({ label, amount: shown });
  });

  it.each([
    ['-376.96', '376.96'],
    ['207.12', '-207.12'],
    ['0.00', '0.00'],
  ])('S23_AC6_shows_%s_in_the_detail_as_what_the_client_gets_back', (amount, shown) => {
    expect(opposite(amount)).toBe(shown);
  });

  it('S23_AC6_lists_the_refund_and_each_reversal', () => {
    const question = cancellationQuestion('NC-000123', CANCELLATION);

    expect(question.below).toBe('Last day with cover: 5 Jun 2027');
    expect(question.kind === 'cancel' && question.lines).toEqual([
      { text: 'Premium of the 200 days without cover', amount: '€345.21' },
      { text: 'Change from 24 Jun 2027, reversed', amount: '€376.96' },
    ]);
  });

  it('S23_AC6_says_that_a_policy_cancelled_from_its_start_never_gives_cover', () => {
    const question = cancellationQuestion('NC-000123', {
      ...CANCELLATION,
      daysRemaining: 1,
      lastDayWithCover: null,
      reversals: [],
    });

    expect(question.below).toBe('This policy never gives cover.');
    expect(question.kind === 'cancel' && question.lines[0].text).toBe(
      'Premium of the 1 day without cover',
    );
  });

  it.each([
    ['376.96', 'Endorsement saved. Additional premium: €376.96.'],
    ['-376.96', 'Endorsement saved. Premium to give back: €376.96.'],
    ['0.00', 'Endorsement saved. No change in the premium: €0.00.'],
  ])('S23_AC7_says_the_money_of_a_saved_endorsement_of_%s', (amount, message) => {
    expect(endorsedMessage(amount)).toBe(message);
  });

  it.each([
    ['-722.17', 'Policy cancelled from 6 Jun 2027. Total refund: €722.17.'],
    ['10.00', 'Policy cancelled from 6 Jun 2027. Additional premium: €10.00.'],
  ])('S23_AC7_says_the_money_of_a_saved_cancellation_of_%s', (total, message) => {
    expect(cancelledMessage('2027-06-06', total)).toBe(message);
  });
});
