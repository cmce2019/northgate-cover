import { TestBed } from '@angular/core/testing';
import { apiError } from '../../../../src/frontend/src/app/core/errors/api-error';
import { ErrorAlert } from '../../../../src/frontend/src/app/core/errors/error-alert';

describe('ErrorAlert', () => {
  function show(status: number, code: string): HTMLElement {
    const fixture = TestBed.createComponent(ErrorAlert);
    fixture.componentRef.setInput('error', apiError(status, code));
    fixture.detectChanges();
    return fixture.nativeElement as HTMLElement;
  }

  it.each([
    ['UNAUTHENTICATED', 401, 'Your session has ended. Log in again to continue.', 'Log in again'],
    [
      'FORBIDDEN',
      403,
      'Your account cannot use Northgate Cover. Ask for access or log in as another agent.',
      undefined,
    ],
    ['SERVICE_UNAVAILABLE', 403, 'The service is not available. Try again in a moment.', undefined],
  ])('E19_AC5_button_for_%s', (code, status, message, text) => {
    const alert = show(status, code);

    expect(alert.querySelector('[role=alert]')?.textContent).toContain(message);
    expect(alert.querySelector('button')?.textContent?.trim()).toBe(text);
  });
});
