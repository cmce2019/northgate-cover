import { provideHttpClient } from '@angular/common/http';
import { provideHttpClientTesting } from '@angular/common/http/testing';
import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { App } from '../../src/frontend/src/app/app';
import { apiError, type ApiError } from '../../src/frontend/src/app/core/errors/api-error';
import { Session } from '../../src/frontend/src/app/core/login/session';

describe('App', () => {
  const logOut = vi.fn();

  function open(
    at: string,
    error: ApiError | null,
    logoutState: 'running' | 'failed' | null = null,
  ): HTMLElement {
    history.replaceState(null, '', at);
    TestBed.configureTestingModule({
      providers: [
        provideHttpClient(),
        provideHttpClientTesting(),
        provideRouter([]),
        {
          provide: Session,
          useValue: {
            name: signal(null),
            environment: signal(null),
            error: signal(error),
            logoutState: signal(logoutState),
            logOut,
          },
        },
      ],
    });
    const fixture = TestBed.createComponent(App);
    fixture.detectChanges();
    return fixture.nativeElement as HTMLElement;
  }

  afterEach(() => history.replaceState(null, '', '/'));

  it('E19_AC6_shows_the_error_of_the_login_in_place_of_the_pages_with_a_link_to_try_again', () => {
    const page = open('/policies?status=ACTIVE', apiError(0, 'SERVICE_UNAVAILABLE'));

    expect(page.querySelector('main [role="alert"]')?.textContent).toBe(
      'The service is not available. Try again in a moment.',
    );
    const link = page.querySelector<HTMLAnchorElement>('main a');
    expect(link?.textContent?.trim()).toBe('Try again');
    expect(link?.getAttribute('href')).toBe(`${location.origin}/policies?status=ACTIVE`);
    expect(page.querySelector('router-outlet')).toBeNull();
  });

  it('E19_AC6_keeps_the_link_on_our_server_for_an_address_that_starts_with_two_slashes', () => {
    const page = open(
      `${location.origin}//other.example.com/x`,
      apiError(0, 'SERVICE_UNAVAILABLE'),
    );

    expect(page.querySelector<HTMLAnchorElement>('main a')?.origin).toBe(location.origin);
  });

  it('E19_AC1_shows_the_pages_without_an_error', () => {
    const page = open('/', null);

    expect(page.querySelector('router-outlet')).not.toBeNull();
    expect(page.querySelector('[role="alert"]')).toBeNull();
  });

  it('E19_AC4_says_Logging_out_in_place_of_the_pages', () => {
    const page = open('/policies', null, 'running');

    expect(page.querySelector('main p[role="status"]')?.textContent).toBe('Logging out…');
    expect(page.querySelector('router-outlet')).toBeNull();
    expect(page.querySelector('[role="alert"]')).toBeNull();
    expect(page.querySelector('main button')).toBeNull();
  });

  it('E19_AC4_says_that_Log_out_did_not_work_with_a_button_that_does_it_again', () => {
    const page = open('/policies', null, 'failed');

    const alert = page.querySelector('main [role="alert"]');
    const button = alert?.querySelector('button');
    expect(button?.textContent?.trim()).toBe('Log out again');
    expect(alert?.textContent?.replace(button?.textContent ?? '', '').trim()).toBe(
      'Log out did not work, and you may still be logged in. Try again in a moment.',
    );
    expect(page.querySelector('router-outlet')).toBeNull();
    button?.click();
    expect(logOut).toHaveBeenCalledTimes(1);
  });
});
