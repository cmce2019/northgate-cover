import { FormControl, FormGroup } from '@angular/forms';
import type { ApiError } from '../../../../src/frontend/src/app/core/errors/api-error';
import { applyFieldErrors } from '../../../../src/frontend/src/app/core/errors/field-errors';

const ERROR: ApiError = {
  kind: 'api-error',
  status: 400,
  code: 'VALIDATION_FAILED',
  correlationId: 'abcd-1234',
  params: {},
  errors: [
    { field: 'insuredValue', code: 'REQUIRED', message: 'for other clients' },
    { field: 'unknown', code: 'REQUIRED', message: 'for other clients' },
  ],
};

describe('applyFieldErrors', () => {
  it('NFR2_AC7_puts_the_text_of_the_field_code_next_to_the_field', () => {
    const target = new FormGroup({
      insuredValue: new FormControl('1'),
      other: new FormControl(''),
    });
    applyFieldErrors(target, ERROR);

    expect(target.controls.insuredValue.errors).toEqual({ api: 'This field is required.' });
    expect(target.controls.insuredValue.touched).toBe(true);
    expect(target.controls.other.errors).toBeNull();
  });
});
