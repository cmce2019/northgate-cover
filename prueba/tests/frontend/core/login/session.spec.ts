import { HttpErrorResponse, provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { OAuthService, OAuthStorage } from 'angular-oauth2-oidc';
import {
  ServerTime,
  Session,
  SessionStorageWithoutTokens,
  wantedAddress,
} from '../../../../src/frontend/src/app/core/login/session';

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
    logoutUrl: `${location.origin}/auth/realms/northgate/protocol/openid-connect/logout`,
    clientId: 'northgate-web',
    getIdToken: () => 'id-1',
  };
}

describe('Session', () => {
  let library: ReturnType<typeof fakeLibrary>;
  let session: Session;

  function createSession(): void {
    history.replaceState(null, '', '/');
    document.title = 'Northgate Cover';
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
  }

  beforeEach(createSession);

  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
    document.documentElement.hidden = false;
  });

  const address = () => location.pathname + location.search;

  function begin(at: string, settings: object = SETTINGS): Promise<void> {
    history.replaceState(null, '', at);
    const started = session.start();
    TestBed.inject(HttpTestingController)
      .expectOne('/login.json')
      .flush(settings, { headers: { Date: SERVER_NOW } });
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

  it('E26_AC1_has_the_name_of_the_environment_and_titles_the_tab_before_the_login_server_answers', async () => {
    let fail: (reason: Error) => void = () => undefined;
    library.loadDiscoveryDocument.mockImplementation(
      () => new Promise((_done, reject) => (fail = reject)),
    );

    const started = begin('/', { ...SETTINGS, environment: 'Development' });

    await vi.waitFor(() => expect(library.loadDiscoveryDocument).toHaveBeenCalled());
    expect(session.environment()).toBe('Development');
    expect(document.title).toBe('Northgate Cover · Development');

    fail(new Error('down'));
    await started;

    expect(session.error()).not.toBeNull();
    expect(session.environment()).toBe('Development');
    expect(document.title).toBe('Northgate Cover · Development');
  });

  it.each<[string, unknown]>([
    ['no value', undefined],
    ['an empty text', ''],
    ['only spaces', '   '],
    ['null', null],
    ['a number', 7],
    ['true', true],
    ['a list', ['Development']],
    ['an object', { name: 'Development' }],
  ])('E26_AC2_has_no_environment_and_keeps_the_title_for_%s', async (_name, environment) => {
    loginWorks();
    await begin('/?code=c&state=s', { ...SETTINGS, environment: 'Development' });
    expect(session.environment()).toBe('Development');
    TestBed.resetTestingModule();
    createSession();
    loginWorks();

    await begin('/?code=c&state=s', { ...SETTINGS, environment });

    expect(session.name()).toBe('Alba Marsh');
    expect(session.environment()).toBeNull();
    expect(document.title).toBe('Northgate Cover');
  });

  /** Before the settings the page does not know its login server, and takes the strict one, Keycloak. */
  it('E13_AC9_log_out_after_a_start_without_settings_does_not_leave_and_says_so', async () => {
    const replace = vi.fn<(url: string) => void>();
    const send = vi.fn().mockResolvedValue({ type: 'basic', status: 405 });
    const started = session.start();
    TestBed.inject(HttpTestingController)
      .expectOne('/login.json')
      .flush('', { status: 503, statusText: 'Service Unavailable' });
    await started;
    // The library was never configured: it has no address for a logout and no token.
    library.logoutUrl = '';
    vi.stubGlobal('location', { origin: location.origin, replace });
    vi.stubGlobal('fetch', send);

    await session.logOut();

    expect(session.logoutState()).toBe('failed');
    expect(replace).not.toHaveBeenCalled();
  });

  /** The library would refuse the endpoints of Entra ID, which do not start with its issuer. */
  it.each([
    ['/auth/realms/northgate', true],
    [`${location.origin}/auth/realms/northgate`, true],
    ['https://login.example.com/tenant/v2.0', false],
  ])(
    'E13_AC9_expects_endpoints_below_the_issuer_%s_only_at_our_own_address_%s',
    async (issuer, strict) => {
      loginWorks();

      await begin('/?code=c&state=s', { ...SETTINGS, issuer });

      expect(library.configure).toHaveBeenCalledWith(
        expect.objectContaining({ strictDiscoveryDocumentValidation: strict }),
      );
    },
  );

  describe('with a login server at another address', () => {
    const LOGOUT = 'https://login.example.com/tenant/oauth2/v2.0/logout';
    const TOKENS = ['access_token', 'id_token', 'refresh_token'];

    let replace: ReturnType<typeof vi.fn<(url: string) => void>>;
    let send: ReturnType<typeof vi.fn>;
    let origin: string;
    let storage: OAuthStorage;

    const stored = () => TOKENS.map((key) => storage.getItem(key));
    const store = (value: string) => TOKENS.forEach((key) => storage.setItem(key, value));

    beforeEach(async () => {
      loginWorks();
      library.logoutUrl = LOGOUT;
      storage = TestBed.inject(OAuthStorage);
      await begin('/?code=c&state=s', {
        ...SETTINGS,
        issuer: 'https://login.example.com/tenant/v2.0',
      });
      store('of-the-login');
      library.expires = TestBed.inject(ServerTime).now() + 300_000;
      origin = location.origin;
      replace = vi.fn<(url: string) => void>();
      send = vi.fn();
      vi.stubGlobal('location', { origin, replace });
      vi.stubGlobal('fetch', send);
    });

    it('E13_AC9_ends_the_session_forgets_the_tokens_and_goes_there_without_one', async () => {
      let whenItLeft: (string | null)[] = [];
      replace.mockImplementation(() => (whenItLeft = stored()));

      await session.logOut();

      expect(session.name()).toBeNull();
      await expect(session.token()).rejects.toMatchObject({ code: 'UNAUTHENTICATED' });
      expect(whenItLeft).toEqual([null, null, null]);
      const back = encodeURIComponent(`${origin}/`);
      expect(replace).toHaveBeenCalledExactlyOnceWith(
        `${LOGOUT}?client_id=northgate-web&post_logout_redirect_uri=${back}`,
      );
    });

    /** The page could not read an answer of that address. */
    it('E13_AC9_asks_it_nothing_first', async () => {
      library.expires = 0;

      await session.logOut();

      expect(replace).toHaveBeenCalledTimes(1);
      expect(send).not.toHaveBeenCalled();
      expect(library.refreshToken).not.toHaveBeenCalled();
    });

    it('E13_AC9_keeps_no_token_of_a_renewal_that_answers_after_the_logout', async () => {
      let answer: () => void = () => undefined;
      library.refreshToken.mockImplementation(
        () =>
          new Promise((done) => {
            answer = () => {
              store('of-the-renewal');
              done({ access_token: 'of-the-renewal' });
            };
          }),
      );
      library.expires = 0;
      const waiting = session.token();

      await session.logOut();
      answer();

      await expect(waiting).rejects.toMatchObject({ code: 'UNAUTHENTICATED' });
      expect(stored()).toEqual([null, null, null]);
    });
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
      // Later, as a server answers: all who ask in the meantime wait for the same renewal.
      library.refreshToken.mockImplementation(async () => {
        await new Promise((answered) => setTimeout(answered, 20));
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
      const REDIRECT = { type: 'opaqueredirect', status: 0 };
      const status = (code: number) => ({ type: 'basic', status: code });

      let replace: ReturnType<typeof vi.fn>;
      let send: ReturnType<typeof vi.fn<(url: string, init: RequestInit) => Promise<object>>>;
      let origin: string;

      beforeEach(() => {
        origin = location.origin;
        replace = vi.fn();
        send = vi.fn(async () => REDIRECT);
        vi.stubGlobal('location', { origin, replace });
        vi.stubGlobal('fetch', send);
      });

      /** A request that is answered when the test says it, and fails when it is aborted. */
      function held(): (answer: object) => void {
        let answer: (value: object) => void = () => undefined;
        send.mockImplementation(
          (_url, init) =>
            new Promise((done, fail) => {
              answer = done;
              init.signal?.addEventListener('abort', () =>
                fail(new DOMException('', 'AbortError')),
              );
            }),
        );
        return (value) => answer(value);
      }

      it('E19_AC4_ends_the_session_of_the_page_at_once', async () => {
        const answer = held();

        const leaving = session.logOut();

        expect(session.logoutState()).toBe('running');
        expect(session.name()).toBeNull();
        await expect(session.token()).rejects.toMatchObject({ code: 'UNAUTHENTICATED' });
        answer(REDIRECT);
        await leaving;
      });

      it('E19_AC4_sends_the_id_token_in_the_body_and_reads_the_answer', async () => {
        await session.logOut();

        expect(send).toHaveBeenCalledTimes(1);
        const [url, init] = send.mock.calls[0];
        expect(url).toBe(library.logoutUrl);
        expect(init).toMatchObject({ method: 'POST', redirect: 'manual' });
        expect(Object.fromEntries(init.body as URLSearchParams)).toEqual({
          id_token_hint: 'id-1',
          post_logout_redirect_uri: `${origin}/`,
        });
      });

      /** The address of the login server without a token: it looks at the session of this browser at that moment. */
      function lastStep(): string {
        const query = new URLSearchParams({
          client_id: 'northgate-web',
          post_logout_redirect_uri: `${origin}/`,
        });
        return `${library.logoutUrl}?${query}`;
      }

      it.each([
        ['a redirect', REDIRECT],
        ['200', status(200)],
        ['400', status(400)],
      ])('E19_AC4_lets_the_login_server_give_the_last_answer_after_%s', async (_name, answer) => {
        send.mockResolvedValue(answer);

        await session.logOut();

        expect(replace).toHaveBeenCalledExactlyOnceWith(lastStep());
        expect(session.logoutState()).toBe('running');
      });

      it.each<[string, () => Promise<object>]>([
        ['204', async () => status(204)],
        ['401', async () => status(401)],
        ['404', async () => status(404)],
        ['429', async () => status(429)],
        ['500', async () => status(500)],
        ['503', async () => status(503)],
        ['no answer', () => Promise.reject(new TypeError('Failed to fetch'))],
      ])('E19_AC4_did_not_work_after_%s', async (_answer, answer) => {
        send.mockImplementation(answer);

        await session.logOut();

        expect(session.logoutState()).toBe('failed');
        expect(session.name()).toBeNull();
        expect(replace).not.toHaveBeenCalled();
      });

      it('E19_AC4_gives_up_after_12_seconds_and_aborts_the_request', async () => {
        vi.useFakeTimers();
        const answer = held();
        const leaving = session.logOut();

        await vi.advanceTimersByTimeAsync(11_999);
        expect(session.logoutState()).toBe('running');
        await vi.advanceTimersByTimeAsync(1);
        await leaving;
        answer(REDIRECT);

        expect(send.mock.calls[0][1].signal?.aborted).toBe(true);
        expect(session.logoutState()).toBe('failed');
        expect(replace).not.toHaveBeenCalled();
      });

      it('E19_AC4_does_it_once_for_two_clicks', async () => {
        const answer = held();

        const both = [session.logOut(), session.logOut()];
        answer(REDIRECT);
        await Promise.all(both);

        expect(send).toHaveBeenCalledTimes(1);
        expect(replace).toHaveBeenCalledTimes(1);
      });

      it('E19_AC4_does_it_again_after_a_failure_with_the_same_id_token', async () => {
        send.mockResolvedValueOnce(status(503));
        await session.logOut();
        const answer = held();

        const again = session.logOut();
        expect(session.logoutState()).toBe('running');
        answer(REDIRECT);
        await again;

        const body = send.mock.calls[1][1].body as URLSearchParams;
        expect(body.get('id_token_hint')).toBe('id-1');
        expect(replace).toHaveBeenCalledExactlyOnceWith(lastStep());
      });

      it('E13_AC9_keeps_the_id_token_for_log_out_again_and_forgets_it_after', async () => {
        const storage = TestBed.inject(OAuthStorage);
        storage.setItem('id_token', 'id-1');
        send.mockResolvedValueOnce(status(503));

        await session.logOut();
        expect(storage.getItem('id_token')).toBe('id-1');
        await session.logOut();

        expect(storage.getItem('id_token')).toBeNull();
      });

      it.each([
        ['a redirect', REDIRECT],
        ['503', status(503)],
      ])('E19_AC4_does_nothing_more_when_the_page_is_left_before_%s', async (_name, response) => {
        const answer = held();
        const leaving = session.logOut();

        pageEvent('pagehide', false);
        answer(response);
        await leaving;

        expect(replace).not.toHaveBeenCalled();
        expect(session.logoutState()).toBe('running');
      });

      it.each([REDIRECT, status(200), status(400), status(503)])(
        'E19_AC4_asks_for_no_renewal_also_with_an_old_token_and_the_answer_%o',
        async (answer) => {
          library.expires = now() - 1;
          send.mockResolvedValue(answer);

          await session.logOut();

          expect(send).toHaveBeenCalledTimes(1);
          expect(library.refreshToken).not.toHaveBeenCalled();
        },
      );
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
