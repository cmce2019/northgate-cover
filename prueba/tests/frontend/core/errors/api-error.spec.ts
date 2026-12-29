import { HttpErrorResponse, HttpHeaders } from '@angular/common/http';
import { toApiError } from '../../../../src/frontend/src/app/core/errors/api-error';

const problem = {
  type: 'urn:northgate:error:POLICY_CANCELLED',
  title: 'x',
  status: 422,
  detail: 'x',
  code: 'POLICY_CANCELLED',
  correlationId: 'abcd-1234',
  params: { date: '2027-01-01' },
  errors: [{ field: 'effectiveDate', code: 'INVALID_VALUE', message: 'x' }],
};

describe('toApiError', () => {
  it('NFR2_AC7_takes_code_params_and_fields_from_a_problem', () => {
    const error = toApiError(new HttpErrorResponse({ status: 422, error: problem }));

    expect(error).toMatchObject({
      status: 422,
      code: 'POLICY_CANCELLED',
      correlationId: 'abcd-1234',
      params: { date: '2027-01-01' },
      errors: problem.errors,
    });
  });

  it('NFR2_AC6_treats_no_answer_as_an_unavailable_service', () => {
    expect(toApiError(new HttpErrorResponse({ status: 0 })).code).toBe('SERVICE_UNAVAILABLE');
    expect(toApiError(new Error('timeout')).code).toBe('SERVICE_UNAVAILABLE');
  });

  it('NFR2_AC7_has_no_code_for_an_answer_that_is_not_a_problem', () => {
    const headers = new HttpHeaders({ 'X-Correlation-Id': 'from-header-1' });
    const error = toApiError(
      new HttpErrorResponse({ status: 503, error: { status: 'DOWN' }, headers }),
    );

    expect(error).toMatchObject({
      code: null,
      correlationId: 'from-header-1',
      params: {},
      errors: [],
    });
  });

  it('NFR2_AC7_keeps_an_error_that_was_already_converted', () => {
    const error = toApiError(new HttpErrorResponse({ status: 422, error: problem }));

    expect(toApiError(error)).toBe(error);
  });
});
