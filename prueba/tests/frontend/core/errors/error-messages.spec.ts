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
    ).toBe('The insured value must be between 10000.00 and 2000000.00 euros.');
    expect(messageFor(error('INSURED_VALUE_OUT_OF_RANGE'))).toBe(
      'The insured value is outside the allowed range.',
    );
  });

  it.each(['CODE_FROM_THE_FUTURE', 'constructor', null])(
    'NFR2_AC7_shows_the_reference_for_%s',
    (code) => {
      expect(messageFor(error(code))).toBe('Something went wrong. Reference: abcd-1234');
    },
  );
});
