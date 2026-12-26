import type { ApiError } from '../../../../src/frontend/src/app/core/errors/api-error';
import { messageFor } from '../../../../src/frontend/src/app/core/errors/error-messages';

const error = (code: string | null, params: Record<string, string> = {}): ApiError => ({
  kind: 'api-error',
  status: 422,
  code,
  correlationId: 'abcd-1234',
  params,
  errors: [],
});

describe('messageFor', () => {
  it('NFR2_AC7_uses_the_values_of_the_params_when_there_are_any', () => {
    expect(
      messageFor(error('INSURED_VALUE_OUT_OF_RANGE', { min: '10000.00', max: '2000000.00' })),
    ).toBe('The insured value must be from €10,000.00 to €2,000,000.00.');
    expect(messageFor(error('INSURED_VALUE_OUT_OF_RANGE'))).toBe(
      'The insured value is outside the allowed range.',
    );
  });

  it('R01_AC4_shows_the_first_and_last_start_date', () => {
    expect(
      messageFor(error('START_DATE_OUT_OF_RANGE', { min: '2026-12-23', max: '2027-02-21' })),
    ).toBe('The start date must be from 23 Dec 2026 to 21 Feb 2027.');
    expect(messageFor(error('START_DATE_OUT_OF_RANGE'))).toBe(
      'The start date is outside the allowed range.',
    );
  });

  it('R02_AC2_shows_the_last_valid_day_of_an_expired_quote', () => {
    expect(messageFor(error('QUOTE_EXPIRED', { validUntil: '2027-01-22' }))).toBe(
      'The last valid day of this quote was 22 Jan 2027. Create a new quote.',
    );
    expect(messageFor(error('QUOTE_EXPIRED'))).toBe('This quote has expired. Create a new quote.');
  });

  it('R02_AC5_shows_the_start_date_that_passed', () => {
    expect(messageFor(error('QUOTE_START_DATE_PASSED', { startDate: '2026-12-23' }))).toBe(
      'The start date 23 Dec 2026 has passed. Create a new quote.',
    );
    expect(messageFor(error('QUOTE_START_DATE_PASSED'))).toBe(
      'The start date of this quote has passed. Create a new quote.',
    );
  });

  it('R03_AC3_shows_the_first_and_last_effective_date', () => {
    expect(
      messageFor(error('EFFECTIVE_DATE_OUT_OF_RANGE', { min: '2026-12-23', max: '2027-12-22' })),
    ).toBe('The effective date must be from 23 Dec 2026 to 22 Dec 2027.');
    expect(messageFor(error('EFFECTIVE_DATE_OUT_OF_RANGE'))).toBe(
      'The effective date is outside the allowed range.',
    );
  });

  it('R03_AC5_shows_the_date_of_the_latest_change', () => {
    expect(messageFor(error('CHANGE_BEFORE_LATEST', { latest: '2027-06-24' }))).toBe(
      'The latest change takes effect on 24 Jun 2027. The new one cannot be earlier.',
    );
    expect(messageFor(error('CHANGE_BEFORE_LATEST'))).toBe(
      'The change cannot take effect before the latest change.',
    );
  });

  it('E19_AC5_says_what_to_do_when_the_session_ended_or_the_account_cannot_be_used', () => {
    expect(messageFor(error('UNAUTHENTICATED'))).toBe(
      'Your session has ended. Log in again to continue.',
    );
    expect(messageFor(error('FORBIDDEN'))).toBe(
      'Your account cannot use Northgate Cover. Ask for access or log in as another agent.',
    );
  });

  it.each(['CODE_FROM_THE_FUTURE', 'constructor', null])(
    'NFR2_AC7_shows_the_reference_for_%s',
    (code) => {
      expect(messageFor(error(code))).toBe('Something went wrong. Reference: abcd-1234');
    },
  );
});
