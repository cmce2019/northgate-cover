import { throwError, type Observable } from 'rxjs';
import { toApiError } from './api-error';

/**
 * The API does not accept an ID that is not a UUID. When a page opens one thing by its ID this means the same as an
 * unknown one, which `code` says, and trying again cannot help.
 */
export function unknownIfNotAnId(code: string): (failure: unknown) => Observable<never> {
  return (failure) => {
    const error = toApiError(failure);
    return throwError(() => (error.code === 'VALIDATION_FAILED' ? { ...error, code } : error));
  };
}
