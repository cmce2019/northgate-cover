import { TestBed } from '@angular/core/testing';
import { apiError } from './api-error';
import { ErrorAlert } from './error-alert';

describe('ErrorAlert', () => {
  function show(status: number, code: string): HTMLElement {
    const fixture = TestBed.createComponent(ErrorAlert);
    fixture.componentRef.setInput('error', apiError(status, code));
    fixture.detectChanges();
    return fixture.nativeElement as HTMLElement;
  }

  it('E19_AC5_offers_to_log_in_again_when_the_session_ended', () => {
    const alert = show(401, 'UNAUTHENTICATED');

    expect(alert.textContent).toContain('Your session has ended. Log in again to continue.');
    expect(alert.querySelector('button')?.textContent?.trim()).toBe('Log in again');
  });

  it.each(['FORBIDDEN', 'SERVICE_UNAVAILABLE'])('E19_AC5_has_no_button_for_%s', (code) => {
    expect(show(403, code).querySelector('button')).toBeNull();
  });
});
