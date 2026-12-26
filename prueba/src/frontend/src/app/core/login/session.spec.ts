import { HttpErrorResponse, provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { OAuthService, OAuthStorage } from 'angular-oauth2-oidc';
import { ServerTime, Session, SessionStorageWithoutTokens, wantedAddress } from './session';

const SETTINGS = { issuer: '/auth/realms/northgate', clientId: 'northgate-web', scope: 'openid' };
const SERVER_NOW = 'Wed, 05 May 2027 12:00:00 GMT';

/** The library, with a login server that does what the test says. */
function fakeLibrary() {
  return {
    state: '',
    access: 'access-1' as string | undefined,
    expires: 0,
    configure: vi.fn(),
    loadDiscoveryDocument: vi.fn(async () => undefined),
    tryLoginCodeFlow: vi.fn(async () => undefined),
    hasValidAccessToken: vi.fn(() => false),
    hasValidIdToken: vi.fn(() => false),
    getIdentityClaims: () => ({ name: 'Alba Marsh' }),
    initCodeFlow: vi.fn(),
    getAccessToken() {
      return this.access;
    },
    getAccessTokenExpiration() {
      return this.expires;
    },
    refreshToken: vi.fn(async (): Promise<object> => ({})),
    logOut: vi.fn(),
  };
}

describe('Session', () => {
  let library: ReturnType<typeof fakeLibrary>;
  let session: Session;

  beforeEach(() => {
    history.replaceState(null, '', '/');
    library = fakeLibrary();
    TestBed.configureTestingModule({
      providers: [
        provideHttpClient(),
        provideHttpClientTesting(),
        ServerTime,
        { provide: OAuthStorage, useClass: SessionStorageWithoutTokens },
        { provide: OAuthService, useValue: library },
      ],
    });
    session = TestBed.inject(Session);
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
    document.documentElement.hidden = false;
  });

  const address = () => location.pathname + location.search;

  function begin(at: string): Promise<void> {
    history.replaceState(null, '', at);
    const started = session.start();
    TestBed.inject(HttpTestingController)
      .expectOne('/login.json')
      .flush(SETTINGS, { headers: { Date: SERVER_NOW } });
    return started;
  }

  function loginWorks(): void {
    library.hasValidAccessToken.mockReturnValue(true);
    library.hasValidIdToken.mockReturnValue(true);
  }

  it('E19_AC1_takes_the_name_and_puts_the_wanted_address_back', async () => {
    library.state = encodeURIComponent('/policies?status=ACTIVE');
    loginWorks();

    await begin('/?code=c&state=s');

    expect(session.name()).toBe('Alba Marsh');
    expect(session.error()).toBeNull();
    expect(address()).toBe('/policies?status=ACTIVE');
    expect(library.configure).toHaveBeenCalledWith(
      expect.objectContaining({
        issuer: `${location.origin}/auth/realms/northgate`,
        clientId: 'northgate-web',
        redirectUri: `${location.origin}/`,
      }),
    );
  });

  it('E19_AC1_without_tokens_goes_to_the_login_with_the_address_and_never_ends', async () => {
    let ended = false;
    void begin('/policies?status=ACTIVE').then(() => (ended = true));

    await vi.waitFor(() => expect(library.initCodeFlow).toHaveBeenCalled());

    expect(library.initCodeFlow).toHaveBeenCalledWith('/policies?status=ACTIVE');
    expect(library.tryLoginCodeFlow).not.toHaveBeenCalled();
    expect(ended).toBe(false);
  });

  it.each(['/?code=c&state=s', '/?error=access_denied&state=s', '/?code=c', '/?state=s'])(
    'E19_AC6_does_not_start_again_after_the_answer_%s_without_tokens',
    async (answer) => {
      await begin(answer);

      expect(session.error()?.code).toBe('SERVICE_UNAVAILABLE');
      expect(session.name()).toBeNull();
      expect(library.initCodeFlow).not.toHaveBeenCalled();
      expect(address()).toBe('/');
    },
  );

  it.each([{}, { name: undefined }, { name: 7 }, { name: ' \t ' }, null])(
    'E19_AC6_does_not_use_a_login_with_the_claims_%o',
    async (claims) => {
      loginWorks();
      library.getIdentityClaims = () => claims as { name: string };

      await begin('/?code=c&state=s');

      expect(session.error()?.code).toBe('SERVICE_UNAVAILABLE');
      expect(session.name()).toBeNull();
      expect(library.initCodeFlow).not.toHaveBeenCalled();
    },
  );

  it('E19_AC6_needs_both_tokens', async () => {
    library.hasValidAccessToken.mockReturnValue(true);

    await begin('/?code=c&state=s');

    expect(session.error()?.code).toBe('SERVICE_UNAVAILABLE');
  });

  it('E19_AC6_says_that_the_service_is_not_available_for_every_error', async () => {
    library.loadDiscoveryDocument.mockRejectedValue(new HttpErrorResponse({ status: 429 }));

    await begin('/quotes/new');

    expect(session.error()?.code).toBe('SERVICE_UNAVAILABLE');
    expect(library.initCodeFlow).not.toHaveBeenCalled();
    expect(address()).toBe('/quotes/new');
  });

  it('E19_AC6_gives_the_whole_login_12_seconds_and_a_late_answer_changes_nothing', async () => {
    vi.useFakeTimers();
    let answer: () => void = () => undefined;
    library.loadDiscoveryDocument.mockReturnValue(
      new Promise((done) => (answer = () => done(undefined))),
    );
    const started = begin('/quotes');

    await vi.advanceTimersByTimeAsync(11_999);
    expect(session.error()).toBeNull();
    await vi.advanceTimersByTimeAsync(1);
    await started;
    answer();
    await vi.advanceTimersByTimeAsync(0);

    expect(session.error()?.code).toBe('SERVICE_UNAVAILABLE');
    expect(library.initCodeFlow).not.toHaveBeenCalled();
  });

  it.each([
    ['%2Fpolicies%3Fq%3Da', '/policies?q=a'],
    ['%zz', '/'],
    ['', '/'],
    ['https%3A%2F%2Fother.example.com', '/'],
    ['%2F%2Fother.example.com', '//other.example.com'],
  ])('E19_AC6_takes_the_wanted_address_from_the_state_%s', (state, wanted) => {
    expect(wantedAddress(state)).toBe(wanted);
  });

  it('E19_AC6_stays_on_our_server_with_a_state_that_starts_with_two_slashes', async () => {
    library.state = '%2F%2Fother.example.com';

    await begin('/?error=access_denied&state=s');

    expect(address()).toBe('//other.example.com');
  });

  describe('token', () => {
    const now = () => TestBed.inject(ServerTime).now();

    beforeEach(async () => {
      loginWorks();
      await begin('/?code=c&state=s');
    });

    function renewalGives(token: string | undefined): void {
      library.refreshToken.mockImplementation(async () => {
        library.access = token;
        library.expires = now() + 300_000;
        return { access_token: token };
      });
    }

    it('E19_AC3_uses_a_token_with_30_seconds_left', async () => {
      library.expires = now() + 30_100;

      await expect(session.token()).resolves.toBe('access-1');
      expect(library.refreshToken).not.toHaveBeenCalled();
    });

    it('E19_AC3_renews_a_token_with_less_than_30_seconds_left_once_for_all_who_wait', async () => {
      library.expires = now() + 29_000;
      renewalGives('access-2');

      await expect(Promise.all([session.token(), session.token()])).resolves.toEqual([
        'access-2',
        'access-2',
      ]);
      expect(library.refreshToken).toHaveBeenCalledTimes(1);
    });

    it('E19_AC3_renews_again_when_the_new_token_gets_old', async () => {
      renewalGives('access-2');
      await session.token();
      library.expires = now();
      renewalGives('access-3');

      await expect(session.token()).resolves.toBe('access-3');
    });

    it.each([400, 401])('E19_AC5_ends_the_session_when_the_renewal_gets_%i', async (status) => {
      library.refreshToken.mockRejectedValue(new HttpErrorResponse({ status }));

      await expect(session.token()).rejects.toMatchObject({ status: 401, code: 'UNAUTHENTICATED' });
      expect(session.name()).toBeNull();
      await expect(session.token()).rejects.toMatchObject({ code: 'UNAUTHENTICATED' });
      expect(library.refreshToken).toHaveBeenCalledTimes(1);
    });

    it('E19_AC5_keeps_the_session_after_another_failure_of_a_renewal', async () => {
      library.refreshToken.mockRejectedValue(
        new HttpErrorResponse({ status: 503, error: { code: 'SERVICE_UNAVAILABLE' } }),
      );

      await expect(session.token()).rejects.toMatchObject({ code: 'SERVICE_UNAVAILABLE' });
      expect(session.name()).toBe('Alba Marsh');
      renewalGives('access-2');
      await expect(session.token()).resolves.toBe('access-2');
    });

    it('E19_AC5_says_that_the_service_is_not_available_for_a_renewal_without_a_token', async () => {
      renewalGives(undefined);

      await expect(session.token()).rejects.toMatchObject({ code: 'SERVICE_UNAVAILABLE' });
      expect(session.name()).toBe('Alba Marsh');
    });

    it('E19_AC5_gives_no_token_when_the_session_ended_during_the_renewal', async () => {
      renewalGives('access-2');
      const waiting = session.token();
      session.ended();

      await expect(waiting).rejects.toMatchObject({ code: 'UNAUTHENTICATED' });
    });

    const pageEvent = (type: string, persisted: boolean) =>
      dispatchEvent(new PageTransitionEvent(type, { persisted }));

    it('E19_AC4_ends_the_session_of_a_page_that_is_left_and_hides_it', async () => {
      const storage = TestBed.inject(OAuthStorage);
      storage.setItem('access_token', 'access-1');
      storage.setItem('nonce', 'kept');
      storage.setItem('PKCE_verifier', 'kept');
      library.expires = now() + 300_000;

      pageEvent('pagehide', true);

      expect(document.documentElement.hidden).toBe(true);
      expect(storage.getItem('access_token')).toBeNull();
      expect(sessionStorage.getItem('nonce')).toBe('kept');
      expect(sessionStorage.getItem('PKCE_verifier')).toBe('kept');
      await expect(session.token()).rejects.toMatchObject({ code: 'UNAUTHENTICATED' });
      expect(library.refreshToken).not.toHaveBeenCalled();
      sessionStorage.clear();
    });

    it('E19_AC4_gives_no_token_of_a_renewal_that_runs_while_the_page_is_left', async () => {
      const storage = TestBed.inject(OAuthStorage);
      let answer: () => void = () => undefined;
      library.refreshToken.mockImplementation(
        () =>
          new Promise((done) => {
            answer = () => {
              storage.setItem('access_token', 'access-2');
              done({ access_token: 'access-2' });
            };
          }),
      );
      const waiting = session.token();

      pageEvent('pagehide', false);
      answer();

      await expect(waiting).rejects.toMatchObject({ code: 'UNAUTHENTICATED' });
      expect(storage.getItem('access_token')).toBeNull();
    });

    it.each([
      [true, 1],
      [false, 0],
    ])('E19_AC4_with_persisted_%s_loads_the_page_%i_times', (persisted, loads) => {
      const reload = vi.fn();
      vi.stubGlobal('location', { reload });

      pageEvent('pageshow', persisted);

      expect(reload).toHaveBeenCalledTimes(loads);
    });

    describe('logOut', () => {
      let replace: ReturnType<typeof vi.fn>;

      beforeEach(() => {
        // A token with plenty of time left: the logout renews it anyway, for the ID token.
        library.expires = now() + 300_000;
        replace = vi.fn();
        vi.stubGlobal('location', { replace });
      });

      it('E19_AC4_renews_and_then_logs_out_with_the_library', async () => {
        renewalGives('access-2');

        await session.logOut();

        expect(library.refreshToken).toHaveBeenCalledTimes(1);
        expect(library.logOut).toHaveBeenCalledTimes(1);
        expect(library.refreshToken.mock.invocationCallOrder[0]).toBeLessThan(
          library.logOut.mock.invocationCallOrder[0],
        );
        expect(replace).not.toHaveBeenCalled();
      });

      it.each([400, 401])(
        'E19_AC4_opens_the_application_again_when_the_renewal_gets_%i',
        async (status) => {
          library.refreshToken.mockRejectedValue(new HttpErrorResponse({ status }));

          await session.logOut();

          expect(replace).toHaveBeenCalledWith('/');
          expect(library.logOut).not.toHaveBeenCalled();
        },
      );

      it('E19_AC4_logs_out_with_the_library_after_another_failure_of_the_renewal', async () => {
        library.refreshToken.mockRejectedValue(new HttpErrorResponse({ status: 503 }));

        await session.logOut();

        expect(library.logOut).toHaveBeenCalledTimes(1);
        expect(replace).not.toHaveBeenCalled();
      });

      it('E19_AC4_does_it_once_for_two_clicks', async () => {
        renewalGives('access-2');

        await Promise.all([session.logOut(), session.logOut()]);
        await session.logOut();

        expect(library.refreshToken).toHaveBeenCalledTimes(1);
        expect(library.logOut).toHaveBeenCalledTimes(1);
      });

      it('E19_AC4_shares_a_renewal_that_is_running', async () => {
        library.expires = now();
        renewalGives('access-2');

        await Promise.all([session.token(), session.logOut()]);

        expect(library.refreshToken).toHaveBeenCalledTimes(1);
        expect(library.logOut).toHaveBeenCalledTimes(1);
      });

      it('E19_AC4_does_nothing_more_when_the_page_is_left_during_the_renewal', async () => {
        renewalGives('access-2');
        const leaving = session.logOut();

        pageEvent('pagehide', false);
        await leaving;

        expect(library.logOut).not.toHaveBeenCalled();
        expect(replace).not.toHaveBeenCalled();
      });
    });
  });
});

describe('SessionStorageWithoutTokens', () => {
  beforeEach(() => sessionStorage.clear());

  it.each(['nonce', 'PKCE_verifier'])('E19_AC2_keeps_%s_over_the_login', (key) => {
    const storage = new SessionStorageWithoutTokens();

    storage.setItem(key, 'value');

    expect(sessionStorage.getItem(key)).toBe('value');
    expect(storage.getItem(key)).toBe('value');
    storage.removeItem(key);
    expect(storage.getItem(key)).toBeNull();
    expect(sessionStorage.length).toBe(0);
  });

  it.each(['access_token', 'id_token', 'refresh_token', 'id_token_claims_obj', 'a_new_value'])(
    'E19_AC2_keeps_%s_only_in_memory',
    (key) => {
      const storage = new SessionStorageWithoutTokens();

      storage.setItem(key, 'value');

      expect(storage.getItem(key)).toBe('value');
      expect(sessionStorage.length).toBe(0);
      expect(localStorage.length).toBe(0);
      expect(new SessionStorageWithoutTokens().getItem(key)).toBeNull();
      storage.removeItem(key);
      expect(storage.getItem(key)).toBeNull();
    },
  );
});

describe('ServerTime', () => {
  afterEach(() => vi.useRealTimers());

  it.each(['2021-05-05T12:00:00Z', '2031-05-05T12:00:00Z'])(
    'E19_AC7_has_the_time_of_the_server_with_the_clock_of_the_computer_at_%s',
    (computer) => {
      vi.useFakeTimers({ now: new Date(computer) });
      const time = new ServerTime();

      time.read(SERVER_NOW);
      vi.advanceTimersByTime(5000);

      expect(time.now()).toBe(Date.parse(SERVER_NOW) + 5000);
      expect(time.new().getTime()).toBe(time.now());
    },
  );

  it.each([null, 'not a date'])(
    'E19_AC7_keeps_the_clock_of_the_computer_with_the_date_%s',
    (date) => {
      vi.useFakeTimers({ now: new Date('2027-01-01T00:00:00Z') });
      const time = new ServerTime();

      time.read(date);

      expect(time.now()).toBe(Date.now());
    },
  );
});
