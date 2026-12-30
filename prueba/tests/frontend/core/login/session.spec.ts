import { HttpErrorResponse, provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { OAuthService, OAuthStorage } from 'angular-oauth2-oidc';
import {
  ServerTime,
  Session,
  SessionStorageWithoutTokens,
} from '../../../../src/frontend/src/app/core/login/session';

const SETTINGS = { issuer: '/auth/realms/northgate', clientId: 'northgate-web', scope: 'openid' };
const SERVER_NOW = 'Wed, 05 May 2027 12:00:00 GMT';

/** The library, with a login server that does what the test says. */
function fakeLibrary() {
  return {
    access: 'access-1',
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

  afterEach(() => vi.unstubAllGlobals());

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

  describe('with a login server at another address', () => {
    const LOGOUT = 'https://login.example.com/tenant/oauth2/v2.0/logout';
    const TOKENS = ['access_token', 'id_token', 'refresh_token'];

    let replace: ReturnType<typeof vi.fn<(url: string) => void>>;
    let origin: string;
    let storage: OAuthStorage;

    const stored = () => TOKENS.map((key) => storage.getItem(key));

    beforeEach(async () => {
      loginWorks();
      library.logoutUrl = LOGOUT;
      storage = TestBed.inject(OAuthStorage);
      await begin('/?code=c&state=s', {
        ...SETTINGS,
        issuer: 'https://login.example.com/tenant/v2.0',
      });
      TOKENS.forEach((key) => storage.setItem(key, 'of-the-login'));
      library.expires = TestBed.inject(ServerTime).now() + 300_000;
      origin = location.origin;
      replace = vi.fn<(url: string) => void>();
      vi.stubGlobal('location', { origin, replace });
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

  describe('token', () => {
    const now = () => TestBed.inject(ServerTime).now();

    beforeEach(async () => {
      loginWorks();
      await begin('/?code=c&state=s');
    });

    function renewalGives(token: string): void {
      // Later, as a server answers: all who ask in the meantime wait for the same renewal.
      library.refreshToken.mockImplementation(async () => {
        await new Promise((answered) => setTimeout(answered, 20));
        library.access = token;
        library.expires = now() + 300_000;
        return { access_token: token };
      });
    }

    it('E19_AC3_renews_a_token_with_less_than_30_seconds_left_once_for_all_who_wait', async () => {
      library.expires = now() + 29_000;
      renewalGives('access-2');

      await expect(Promise.all([session.token(), session.token()])).resolves.toEqual([
        'access-2',
        'access-2',
      ]);
      expect(library.refreshToken).toHaveBeenCalledTimes(1);
    });

    it.each([400, 401])('E19_AC5_ends_the_session_when_the_renewal_gets_%i', async (status) => {
      library.refreshToken.mockRejectedValue(new HttpErrorResponse({ status }));

      await expect(session.token()).rejects.toMatchObject({ status: 401, code: 'UNAUTHENTICATED' });
      expect(session.name()).toBeNull();
      await expect(session.token()).rejects.toMatchObject({ code: 'UNAUTHENTICATED' });
      expect(library.refreshToken).toHaveBeenCalledTimes(1);
    });

    describe('logOut', () => {
      const REDIRECT = { type: 'opaqueredirect', status: 0 };
      const status = (code: number) => ({ type: 'basic', status: code });

      let replace: ReturnType<typeof vi.fn>;
      let send: ReturnType<typeof vi.fn<() => Promise<object>>>;
      let origin: string;

      beforeEach(() => {
        origin = location.origin;
        replace = vi.fn();
        send = vi.fn(async () => REDIRECT);
        vi.stubGlobal('location', { origin, replace });
        vi.stubGlobal('fetch', send);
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
    });
  });
});
