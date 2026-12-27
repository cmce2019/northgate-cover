import { inject, Injectable, type Injector } from '@angular/core';
import { OAuthService } from 'angular-oauth2-oidc';

/** What differs between the login servers in the page. The rest of the login is the same for all. */
export interface LoginProvider {
  /** Whether the library refuses endpoints that do not start with the issuer. For `token_endpoint` it only writes an error. */
  readonly endpointsBelowIssuer: boolean;
  /** What the page asks the provider before it goes to the logout address. False: it did not work, and the page stays. */
  endSession(back: string): Promise<boolean>;
}

/** The page says within 15 s whether the logout worked. */
const LOGOUT_LIMIT_MS = 12_000;

/** Keycloak, on the address of the page. */
@Injectable({ providedIn: 'root' })
export class KeycloakLogin implements LoginProvider {
  private readonly library = inject(OAuthService);
  readonly endpointsBelowIssuer = true;

  /** Whether the login server works: any of the answers that it gives to a logout. None of them proves more. */
  async endSession(back: string): Promise<boolean> {
    const limit = new AbortController();
    // Not `AbortSignal.timeout`, whose time a test cannot move.
    const timer = setTimeout(() => limit.abort(), LOGOUT_LIMIT_MS);
    try {
      // Not `HttpClient`, which would follow the redirect and hide it. The ID token is in the body, so in no address.
      const answer = await fetch(this.library.logoutUrl as string, {
        method: 'POST',
        redirect: 'manual',
        signal: limit.signal,
        body: new URLSearchParams({
          id_token_hint: this.library.getIdToken(),
          post_logout_redirect_uri: back,
        }),
      });
      // A redirect after the end of the session, 200 with its question, or 400 after it started again.
      return answer.type === 'opaqueredirect' || answer.status === 200 || answer.status === 400;
    } catch {
      return false;
    } finally {
      clearTimeout(timer);
    }
  }
}

/** Entra ID, at an address of Microsoft. */
@Injectable({ providedIn: 'root' })
export class EntraLogin implements LoginProvider {
  readonly endpointsBelowIssuer = false;

  /** Nothing to ask: the page could not read an answer of another address. */
  async endSession(): Promise<boolean> {
    return true;
  }
}

/** Keycloak is behind the address of the page. A login server at another address is taken for Entra ID. */
export function loginProviderOf(issuer: string, injector: Injector): LoginProvider {
  return new URL(issuer, location.origin).origin === location.origin
    ? injector.get(KeycloakLogin)
    : injector.get(EntraLogin);
}
