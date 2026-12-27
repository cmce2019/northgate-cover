import {createHash, generateKeyPairSync, randomBytes, sign} from 'node:crypto';
import {expect, type BrowserContext, type Page, type Request, type Route} from '@playwright/test';
import {byName} from '../order';
import {API, ISSUER, PAGE, TENANT} from './remote-page';

/*
 * A simulated Entra ID, answered inside the browser: no request leaves this machine. It has the shape of the real one, from its
 * documentation: another address than the page, endpoints that do not start with the issuer, keys without `alg`, no `at_hash`, an access
 * token for the ID of the API with flat `roles` that lives 76 minutes, and a renewal token that works more than once. Nothing here
 * gives a token to `expect`, whose failure would show it.
 */
export const LOGIN = 'https://login.microsoftonline.com';
const TENANT_ADDRESS = `${LOGIN}/${TENANT}`;
export const LOGOUT = `${TENANT_ADDRESS}/oauth2/v2.0/logout`;
/** Of the person who logs in. Invented. */
export const NAME = 'Tessa Example';
export const ADDRESS = 'tessa.address@example.com';
const LIVES_SECONDS = 76 * 60;

type Claims = Record<string, unknown>;

export class EntraId {
  /** `METHOD kind path` of every request to the login server. */
  readonly asked: string[] = [];
  /** Grants of the requests for tokens. */
  readonly grants: string[] = [];
  /** Everything that must be in no address, no storage and no request to somebody else. The newest is the last one. */
  readonly access: string[] = [];
  readonly secrets: string[] = [];
  /** Addresses that are neither ours nor the login server. */
  readonly elsewhere: string[] = [];
  logoutAddress: URL | undefined;

  /** What a test changes. */
  document: Claims = {};
  idToken: Claims = {};
  roles: string[] | undefined = ['agent'];
  /** As after 24 hours, or when the person was locked. */
  refusesRenewals = false;

  private readonly pair = generateKeyPairSync('rsa', {modulusLength: 2048});
  private readonly codes = new Map<string, URLSearchParams>();

  static async of(context: BrowserContext, origin: string): Promise<EntraId> {
    const entra = new EntraId();
    await context.route((url) => url.origin !== origin, (route) => entra.answer(route, origin));
    return entra;
  }

  get newest(): string {
    return this.access.at(-1) ?? 'no access token';
  }

  private async answer(route: Route, origin: string): Promise<void> {
    const request = route.request();
    const url = new URL(request.url());
    if (url.origin !== LOGIN) {
      this.elsewhere.push(url.origin);
      return route.abort();
    }
    this.asked.push(`${request.method()} ${request.isNavigationRequest() ? 'page' : 'fetch'} ${url.pathname}`);
    const json = (body: unknown, status = 200) => route.fulfill({status, json: body, headers: {'Access-Control-Allow-Origin': '*', 'Cache-Control': 'no-store'}});
    switch (url.href.split('?')[0]) {
      case `${ISSUER}/.well-known/openid-configuration`:
        return json(this.configuration());
      case `${TENANT_ADDRESS}/discovery/v2.0/keys`:
        return json({keys: [{kty: 'RSA', use: 'sig', kid: 'key-of-the-tests', ...this.pair.publicKey.export({format: 'jwk'}), issuer: ISSUER}]});
      case `${TENANT_ADDRESS}/oauth2/v2.0/authorize`:
        return this.askWho(route, url, origin);
      case `${TENANT_ADDRESS}/oauth2/v2.0/token`:
        return this.giveTokens(request, json);
      case LOGOUT:
        this.logoutAddress = url;
        // Its last page is its own, and no page of ours can read it. Without this header Playwright would add one that allows it.
        return route.fulfill({contentType: 'text/html', headers: {'Access-Control-Allow-Origin': LOGIN}, body: '<!doctype html><title>Sign out</title><h1>You signed out of your account</h1>'});
      default:
        return route.fulfill({status: 404, contentType: 'text/html', body: 'Not found'});
    }
  }

  private configuration(): Claims {
    return {
      token_endpoint: `${TENANT_ADDRESS}/oauth2/v2.0/token`,
      token_endpoint_auth_methods_supported: ['client_secret_post', 'private_key_jwt', 'client_secret_basic'],
      jwks_uri: `${TENANT_ADDRESS}/discovery/v2.0/keys`,
      response_modes_supported: ['query', 'fragment', 'form_post'],
      subject_types_supported: ['pairwise'],
      id_token_signing_alg_values_supported: ['RS256'],
      response_types_supported: ['code', 'id_token', 'code id_token', 'id_token token'],
      scopes_supported: ['openid', 'profile', 'email', 'offline_access'],
      issuer: ISSUER,
      request_uri_parameter_supported: false,
      userinfo_endpoint: 'https://graph.microsoft.com/oidc/userinfo',
      authorization_endpoint: `${TENANT_ADDRESS}/oauth2/v2.0/authorize`,
      http_logout_supported: true,
      frontchannel_logout_supported: true,
      end_session_endpoint: LOGOUT,
      ...this.document,
    };
  }

  /** The person has to click, as with a new browser. */
  private async askWho(route: Route, url: URL, origin: string): Promise<void> {
    const asked = url.searchParams;
    expect(Object.fromEntries(['client_id', 'response_type', 'redirect_uri', 'code_challenge_method'].map((name) => [name, asked.get(name)])), 'the request for a login')
      .toEqual({client_id: PAGE, response_type: 'code', redirect_uri: `${origin}/`, code_challenge_method: 'S256'});
    expect(asked.get('scope')?.split(' ').toSorted(byName)).toEqual([`api://${API}/access`, 'offline_access', 'openid', 'profile']);
    const code = randomBytes(16).toString('hex');
    this.codes.set(code, asked);
    const back = new URLSearchParams({code, state: asked.get('state') ?? '', session_state: '00000000-0000-0000-0000-00000000000f'});
    await route.fulfill({
      contentType: 'text/html',
      body: `<!doctype html><title>Sign in</title><a href="${origin}/?${back.toString().replaceAll('&', '&amp;')}">Sign in to your account</a>`,
    });
  }

  private async giveTokens(request: Request, json: (body: unknown, status?: number) => Promise<void>): Promise<void> {
    const sent = new URLSearchParams(request.postData() ?? '');
    const grant = sent.get('grant_type') ?? '';
    this.grants.push(grant);
    let nonce: string | undefined;
    if (grant === 'authorization_code') {
      const asked = this.codes.get(sent.get('code') ?? '');
      this.codes.delete(sent.get('code') ?? '');
      const challenge = createHash('sha256').update(sent.get('code_verifier') ?? '').digest('base64url');
      if (asked === undefined || asked.get('code_challenge') !== challenge || sent.get('client_id') !== PAGE || sent.get('redirect_uri') !== asked.get('redirect_uri')) {
        return json({error: 'invalid_grant'}, 400);
      }
      nonce = asked.get('nonce') ?? undefined;
    } else if (grant !== 'refresh_token' || this.refusesRenewals || !this.secrets.includes(sent.get('refresh_token') ?? '')) {
      return json({error: 'invalid_grant'}, 400);
    }
    const now = Math.floor(await this.clockOf(request) / 1000);
    const common = {iss: ISSUER, iat: now - 300, nbf: now - 300, exp: now - 300 + LIVES_SECONDS, name: NAME, oid: '00000000-0000-0000-0000-00000000000e',
      preferred_username: ADDRESS, sub: 'Zx3-invented_subject-of-the-tests_0123456789A', tid: TENANT, uti: randomBytes(8).toString('hex'), ver: '2.0'};
    const access = this.token({...common, aud: API, azp: PAGE, azpacr: '0', scp: 'access', ...(this.roles === undefined ? {} : {roles: this.roles})});
    const id = this.token({...common, aud: PAGE, ...(nonce === undefined ? {} : {nonce}), ...this.idToken});
    const refresh = `1.invented-${randomBytes(24).toString('base64url')}`;
    this.access.push(access);
    this.secrets.push(access, id, refresh);
    return json({token_type: 'Bearer', scope: `api://${API}/access`, expires_in: LIVES_SECONDS - 300, ext_expires_in: LIVES_SECONDS - 300, access_token: access, refresh_token: refresh, id_token: id});
  }

  /** The time of the browser, which a test moves. The real server and the real browser agree on it. */
  private clockOf(request: Request): Promise<number> {
    return request.frame().evaluate(() => Date.now());
  }

  private token(claims: Claims): string {
    const part = (value: unknown) => Buffer.from(JSON.stringify(value)).toString('base64url');
    const text = `${part({typ: 'JWT', alg: 'RS256', kid: 'key-of-the-tests'})}.${part(claims)}`;
    return `${text}.${sign('sha256', Buffer.from(text), this.pair.privateKey).toString('base64url')}`;
  }
}

/** Goes to an address of the page and logs in with the click that the login server wants. */
export async function logIn(page: Page, address: string): Promise<void> {
  await page.goto(address);
  await atTheLogin(page);
  await page.getByRole('link', {name: 'Sign in to your account'}).click();
}

export async function atTheLogin(page: Page): Promise<void> {
  // Not toHaveURL or toBeVisible: their failures list addresses, and no address may have a token.
  await expect.poll(() => page.getByRole('link', {name: 'Sign in to your account'}).count(), {message: 'the page of the login server is there', timeout: 15_000}).toBe(1);
}
