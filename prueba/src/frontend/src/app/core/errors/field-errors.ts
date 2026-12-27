import type { FormGroup } from '@angular/forms';
import type { ApiError } from './api-error';
import { amountFormatMessage, fieldMessages, messageFor } from './error-messages';

/**
 * Puts the errors of the API on the controls with the same names, as the error `api` with the text to show. A business
 * rule about one field says more than its field code, so its own message is used.
 */
export function applyFieldErrors(form: FormGroup, error: ApiError): void {
  for (const { field, code } of error.errors) {
    const control = form.get(field);
    const ofTheField =
      field === 'insuredValue' && code === 'INVALID_FORMAT'
        ? amountFormatMessage
        : fieldMessages[code];
    control?.setErrors({
      api: error.code === 'VALIDATION_FAILED' ? ofTheField : messageFor(error),
    });
    control?.markAsTouched();
  }
}
