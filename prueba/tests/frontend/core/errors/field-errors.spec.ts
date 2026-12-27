import { FormControl, FormGroup } from '@angular/forms';
import type { ApiError } from '../../../../src/frontend/src/app/core/errors/api-error';
import { applyFieldErrors } from '../../../../src/frontend/src/app/core/errors/field-errors';

const error = (code: string, fieldCode: 'REQUIRED' | 'OUT_OF_RANGE'): ApiError => ({
  kind: 'api-error',
  status: 400,
  code,
  correlationId: 'abcd-1234',
  params: {},
  errors: [
    { field: 'insuredValue', code: fieldCode, message: 'for other clients' },
    { field: 'unknown', code: fieldCode, message: 'for other clients' },
  ],
});

describe('applyFieldErrors', () => {
  const form = () =>
    new FormGroup({ insuredValue: new FormControl('1'), other: new FormControl('') });

  it('NFR2_AC7_puts_the_text_of_the_field_code_next_to_the_field', () => {
    const target = form();
    applyFieldErrors(target, error('VALIDATION_FAILED', 'REQUIRED'));

    expect(target.controls.insuredValue.errors).toEqual({ api: 'This field is required.' });
    expect(target.controls.insuredValue.touched).toBe(true);
    expect(target.controls.other.errors).toBeNull();
  });

  it('NFR2_AC7_puts_the_message_of_a_business_rule_next_to_its_field', () => {
    const target = form();
    applyFieldErrors(target, error('INSURED_VALUE_OUT_OF_RANGE', 'OUT_OF_RANGE'));

    expect(target.controls.insuredValue.errors).toEqual({
      api: 'The insured value is outside the allowed range.',
    });
  });

  it.each([
    [
      'insuredValue',
      'Write at most 9 digits before the point and 2 after it. For example 600,000.00.',
    ],
    ['startDate', 'This value does not have the right format.'],
  ])('S39_AC4_says_how_to_write_%s_when_its_format_is_wrong', (field, message) => {
    const target = new FormGroup({
      insuredValue: new FormControl('x'),
      startDate: new FormControl('x'),
    });
    applyFieldErrors(target, {
      ...error('VALIDATION_FAILED', 'REQUIRED'),
      errors: [{ field, code: 'INVALID_FORMAT', message: 'for other clients' }],
    });

    expect(target.get(field)?.errors).toEqual({ api: message });
  });
});
