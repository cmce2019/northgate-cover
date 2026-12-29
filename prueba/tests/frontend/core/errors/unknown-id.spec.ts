import { HttpErrorResponse } from '@angular/common/http';
import { firstValueFrom } from 'rxjs';
import { unknownIfNotAnId } from '../../../../src/frontend/src/app/core/errors/unknown-id';

describe('unknownIfNotAnId', () => {
  const read = (status: number, code: string) =>
    firstValueFrom(
      unknownIfNotAnId('POLICY_NOT_FOUND')(
        new HttpErrorResponse({ status, error: { code, errors: [] } }),
      ),
    ).then(
      () => undefined,
      (error: { code?: string; status: number }) => [error.status, error.code],
    );

  it('S42_AC3_says_that_an_id_that_the_api_does_not_accept_is_an_unknown_one', async () => {
    expect(await read(400, 'VALIDATION_FAILED')).toEqual([400, 'POLICY_NOT_FOUND']);
  });

  it('S42_AC3_keeps_every_other_error', async () => {
    expect(await read(503, 'SERVICE_UNAVAILABLE')).toEqual([503, 'SERVICE_UNAVAILABLE']);
  });
});
