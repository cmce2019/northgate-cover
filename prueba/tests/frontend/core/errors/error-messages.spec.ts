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
  it.each<[string, string, Record<string, string>, string]>([
    [
      'NFR2_AC7',
      'INSURED_VALUE_OUT_OF_RANGE',
      { min: '10000.00', max: '2000000.00' },
      'The insured value must be from €10,000.00 to €2,000,000.00.',
    ],
    [
      'NFR2_AC7',
      'INSURED_VALUE_OUT_OF_RANGE',
      {},
      'The insured value is outside the allowed range.',
    ],
    [
      'R01_AC4',
      'START_DATE_OUT_OF_RANGE',
      { min: '2026-12-23', max: '2027-02-21' },
      'The start date must be from 23 Dec 2026 to 21 Feb 2027.',
    ],
    ['R01_AC4', 'START_DATE_OUT_OF_RANGE', {}, 'The start date is outside the allowed range.'],
    [
      'R02_AC2',
      'QUOTE_EXPIRED',
      { validUntil: '2027-01-22' },
      'The last valid day of this quote was 22 Jan 2027. Create a new quote.',
    ],
    ['R02_AC2', 'QUOTE_EXPIRED', {}, 'This quote has expired. Create a new quote.'],
    [
      'R02_AC5',
      'QUOTE_START_DATE_PASSED',
      { startDate: '2026-12-23' },
      'The start date 23 Dec 2026 has passed. Create a new quote.',
    ],
    [
      'R02_AC5',
      'QUOTE_START_DATE_PASSED',
      {},
      'The start date of this quote has passed. Create a new quote.',
    ],
    [
      'R03_AC3',
      'EFFECTIVE_DATE_OUT_OF_RANGE',
      { min: '2026-12-23', max: '2027-12-22' },
      'The effective date must be from 23 Dec 2026 to 22 Dec 2027.',
    ],
    [
      'R03_AC3',
      'EFFECTIVE_DATE_OUT_OF_RANGE',
      {},
      'The effective date is outside the allowed range.',
    ],
    [
      'R03_AC5',
      'CHANGE_BEFORE_LATEST',
      { latest: '2027-06-24' },
      'The latest change takes effect on 24 Jun 2027. The new one cannot be earlier.',
    ],
    [
      'R03_AC5',
      'CHANGE_BEFORE_LATEST',
      {},
      'The change cannot take effect before the latest change.',
    ],
    ['E19_AC5', 'UNAUTHENTICATED', {}, 'Your session has ended. Log in again to continue.'],
    [
      'E19_AC5',
      'FORBIDDEN',
      {},
      'Your account cannot use Northgate Cover. Ask for access or log in as another agent.',
    ],
  ])('%s_shows_the_message_of_%s_with_%o', (_criterion, code, params, message) => {
    expect(messageFor(error(code, params))).toBe(message);
  });

  it.each(['CODE_FROM_THE_FUTURE', 'constructor', null])(
    'NFR2_AC7_shows_the_reference_for_%s',
    (code) => {
      expect(messageFor(error(code))).toBe('Something went wrong. Reference: abcd-1234');
    },
  );
});
