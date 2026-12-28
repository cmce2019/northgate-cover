import { HttpClient } from '@angular/common/http';
import {
  DestroyRef,
  type EnvironmentProviders,
  inject,
  Injectable,
  Injector,
  makeEnvironmentProviders,
  provideAppInitializer,
  signal,
} from '@angular/core';
import { Title } from '@angular/platform-browser';
import {
  type AuthConfig,
  DateTimeProvider,
  OAuthService,
  OAuthStorage,
  provideOAuthClient,
} from 'angular-oauth2-oidc';
import { firstValueFrom, from, timeout } from 'rxjs';
import { apiError, type ApiError, toApiError } from '../errors/api-error';
import { KeycloakLogin, type LoginProvider, loginProviderOf } from './login-provider';

interface LoginSettings {
  issuer: string;
  clientId: string;
  scope: string;
  /** Only where people can take one environment for another. Anything can be in the file. */
  environment?: unknown;
}

/** For everything up to the check of the tokens: the library can wait for ever. */
const LOGIN_LIMIT_MS = 12_000;

const RENEW_BELOW_MS = 30_000;

/** The browser leaves the page for the login, and needs these after it. */
const KEPT_OVER_THE_LOGIN = ['nonce', 'PKCE_verifier'];

/** A list of what may be stored, so a new value of the library is not stored by mistake. No token is in it. */
@Injectable()
export class SessionStorageWithoutTokens extends OAuthStorage {
  private readonly memory = new Map<string, string>();

  override getItem(key: string): string | null {
    return KEPT_OVER_THE_LOGIN.includes(key)
      ? sessionStorage.getItem(key)
      : (this.memory.get(key) ?? null);
  }

  override setItem(key: string, data: string): void {
    if (KEPT_OVER_THE_LOGIN.includes(key)) {
      sessionStorage.setItem(key, data);
    } else {
      this.memory.set(key, data);
    }
  }

  override removeItem(key: string): void {
    if (KEPT_OVER_THE_LOGIN.includes(key)) {
      sessionStorage.removeItem(key);
    } else {
      this.memory.delete(key);
    }
  }

  /** Empties the memory. What a login that is starting needs stays. */
  forget(): void {
    this.memory.clear();
  }
}

/** The time of the server: the clock of the computer can be wrong by years, and the tokens have times. */
@Injectable()
export class ServerTime extends DateTimeProvider {
  private difference = 0;

  /** The header `Date` of an answer that just came. */
  read(date: string | null): void {
    const server = Date.parse(date ?? '');
    if (!Number.isNaN(server)) {
      this.difference = server - Date.now();
    }
  }

  override now(): number {
    return Date.now() + this.difference;
  }

  override new(): Date {
    return new Date(this.now());
  }
}

/** Path and query from the `state` of a login. Anybody can write one, so it is only ever put after our origin. */
export function wantedAddress(state: string): string {
  try {
    const address = decodeURIComponent(state);
    return address.startsWith('/') ? address : '/';
  } catch {
    return '/';
  }
}

/** Who is logged in, and the tokens of the session. */
@Injectable({ providedIn: 'root' })
export class Session {
  private readonly http = inject(HttpClient);
  private readonly library = inject(OAuthService);
  private readonly time = inject(ServerTime);
  private readonly storage = inject(OAuthStorage) as SessionStorageWithoutTokens;
  private readonly destroyed = inject(DestroyRef);
  private readonly injector = inject(Injector);
  private readonly title = inject(Title);
  /** The strict one until `/login.json` says which it is. */
  private provider: LoginProvider = inject(KeycloakLogin);

  private readonly agent = signal<string | null>(null);
  private readonly failure = signal<ApiError | null>(null);
  private readonly logout = signal<'running' | 'failed' | null>(null);
  /** The name of the agent. Null without a session. */
  readonly name = this.agent.asReadonly();
  /** Why the login did not work. */
  readonly error = this.failure.asReadonly();
  /** Where Log out is. Null before it. */
  readonly logoutState = this.logout.asReadonly();
  private readonly place = signal<string | null>(null);
  /** The name of the environment, from `/login.json`. Null without one, as in production. */
  readonly environment = this.place.asReadonly();

  private over = false;
  private left = false;
  private renewal: Promise<string> | null = null;

  /** Before the router, which would see the code in the address. It never ends when the browser leaves for the login. */
  async start(): Promise<void> {
    this.endWhenThePageIsLeft();
    // Before the library changes the address.
    const current = location.pathname + location.search;
    const query = new URLSearchParams(location.search);
    const answer = ['code', 'error', 'state'].some((name) => query.has(name));
    // The name of the agent, null without a login that can be used, and undefined after an error.
    let loggedIn: string | null | undefined;
    try {
      loggedIn = await firstValueFrom(from(this.logIn(answer)).pipe(timeout(LOGIN_LIMIT_MS)));
    } catch {
      // Every error of the login says the same to the agent.
      loggedIn = undefined;
    }
    if (loggedIn === null && !answer) {
      this.library.initCodeFlow(current);
      return new Promise(() => undefined);
    }
    const wanted = answer ? wantedAddress(this.library.state ?? '') : current;
    history.replaceState(null, '', location.origin + wanted);
    if (loggedIn) {
      this.agent.set(loggedIn);
    } else {
      this.failure.set(apiError(0, 'SERVICE_UNAVAILABLE'));
    }
  }

  /** The access token for a request, renewed first when it is about to expire. */
  token(): Promise<string> {
    if (this.over) {
      return Promise.reject(this.ended());
    }
    const expires = this.library.getAccessTokenExpiration() ?? 0;
    const token = this.library.getAccessToken();
    if (token && expires - this.time.now() >= RENEW_BELOW_MS) {
      return Promise.resolve(token);
    }
    return this.sharedRenewal();
  }

  /** The only place for the end of a session. */
  ended(): ApiError {
    this.over = true;
    this.agent.set(null);
    return apiError(401, 'UNAUTHENTICATED');
  }

  /**
   * Ends the session in the page at once, then in the login server. It asks for no renewal: a refused one does not prove
   * that the session is over, because the renewal token of one tab can be dead while the session lives.
   *
   * Only the login server knows whether this browser has a session, so it always gives the last answer: the page never
   * opens the application by itself.
   */
  async logOut(): Promise<void> {
    if (this.logout() === 'running') {
      return;
    }
    this.ended();
    this.logout.set('running');
    const back = `${location.origin}/`;
    // The tokens are still in memory: the provider can need one, also for `Log out again`.
    const worked = await this.provider.endSession(back);
    if (this.left) {
      return;
    }
    if (!worked) {
      this.logout.set('failed');
      return;
    }
    this.leave();
    // Without a token. With a session in this browser, of a later login, it can ask first.
    const lastStep = new URL(this.library.logoutUrl as string);
    lastStep.search = new URLSearchParams({
      client_id: this.library.clientId as string,
      post_logout_redirect_uri: back,
    }).toString();
    location.replace(lastStep.href);
  }

  /** From here this page gets no token, and keeps none, also not of a renewal that still runs. */
  private leave(): void {
    this.over = true;
    this.left = true;
    this.storage.forget();
  }

  /** One renewal for all who wait: each renewal token works only once, and a used one ends the session. */
  private sharedRenewal(): Promise<string> {
    this.renewal ??= this.renew().finally(() => (this.renewal = null));
    return this.renewal;
  }

  /**
   * The browser can keep a page that was left, with its memory, and show it again with Back: after a logout too. Such a
   * page shows and sends nothing, and starts again to ask who is logged in.
   */
  private endWhenThePageIsLeft(): void {
    const listeners = new AbortController();
    this.destroyed.onDestroy(() => listeners.abort());
    const { signal: untilDestroyed } = listeners;
    addEventListener(
      'pagehide',
      () => {
        this.leave();
        // Also until the new start answers, which is long with a slow server.
        document.documentElement.hidden = true;
      },
      { signal: untilDestroyed },
    );
    addEventListener(
      'pageshow',
      (event) => {
        if (event.persisted) {
          location.reload();
        }
      },
      { signal: untilDestroyed },
    );
  }

  private async logIn(answer: boolean): Promise<string | null> {
    const settings = await firstValueFrom(
      this.http.get<LoginSettings>('/login.json', { observe: 'response' }),
    );
    this.time.read(settings.headers.get('Date'));
    const body = settings.body as LoginSettings;
    // Before the login server is asked, so also a login that does not work says where the page is.
    this.show(body.environment);
    this.provider = loginProviderOf(body.issuer, this.injector);
    this.library.configure(configOf(body, this.provider));
    await this.library.loadDiscoveryDocument();
    // Without an answer there is nothing to try, and the library would fail for a `%` of the application's own query.
    if (answer) {
      await this.library.tryLoginCodeFlow();
    }
    if (!this.library.hasValidAccessToken() || !this.library.hasValidIdToken()) {
      return null;
    }
    // Without a name nobody would see who works, and there would be no Log out.
    const name: unknown = this.library.getIdentityClaims()?.['name'];
    return typeof name === 'string' && name.trim() ? name : null;
  }

  private show(environment: unknown): void {
    if (typeof environment !== 'string' || !environment.trim()) {
      return;
    }
    this.place.set(environment);
    this.title.setTitle(`Northgate Cover · ${environment}`);
  }

  private async renew(): Promise<string> {
    let token: string | undefined;
    try {
      token = ((await this.library.refreshToken()) as { access_token?: string }).access_token;
    } catch (failure) {
      const error = toApiError(failure);
      // Refused. After any other failure the session may still exist.
      throw error.status === 400 || error.status === 401 ? this.ended() : error;
    }
    // The library has stored the new tokens, also for a page that was left in the meantime.
    if (this.left) {
      this.storage.forget();
    }
    if (this.over) {
      throw this.ended();
    }
    if (!token) {
      throw apiError(0, 'SERVICE_UNAVAILABLE');
    }
    return token;
  }
}

function configOf(
  { issuer, clientId, scope }: LoginSettings,
  { endpointsBelowIssuer }: LoginProvider,
): AuthConfig {
  return {
    // A path is on our own address.
    issuer: issuer.startsWith('/') ? location.origin + issuer : issuer,
    clientId,
    scope,
    responseType: 'code',
    // Only about where the endpoints are. The issuer of the document and of the ID token is always compared.
    strictDiscoveryDocumentValidation: endpointsBelowIssuer,
    redirectUri: `${location.origin}/`,
    // The login adds nothing to the history.
    openUri: (uri) => location.replace(uri),
  };
}

export function provideLogin(): EnvironmentProviders {
  return makeEnvironmentProviders([
    provideOAuthClient(),
    { provide: OAuthStorage, useClass: SessionStorageWithoutTokens },
    ServerTime,
    { provide: DateTimeProvider, useExisting: ServerTime },
    provideAppInitializer(() => inject(Session).start()),
  ]);
}
