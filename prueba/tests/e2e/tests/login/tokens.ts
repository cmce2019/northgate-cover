import {expect, type Page, type Request, type Route} from '@playwright/test';
import {OIDC, REALM} from './login';

/*
 * What the page of a test gets from the login server and sends. Nothing here gives a token to `expect`, whose failure would show it:
 * only names of places, addresses without their query, and booleans.
 */
export const TOKEN_API = `**${OIDC}/token`;
export const AUTH_PATH = `${OIDC}/auth`;

type Answer = Record<string, unknown>;
export type Given = {access: string; id: string; refresh: string};

/** The answers of the login server with tokens, in their order. The page gets each one after it was written down here. */
export class TokenAnswers {
  readonly given: Given[] = [];
  /** `authorization_code` or `refresh_token`, for each request. */
  readonly asked: string[] = [];
  private held: Promise<void> = Promise.resolve();
  private refused: ((route: Route) => Promise<void>) | undefined;

  static async of(page: Page): Promise<TokenAnswers> {
    const answers = new TokenAnswers();
    await page.route(TOKEN_API, (route) => answers.pass(route));
    return answers;
  }

  /** Until the returned function is called, the page waits for its tokens. */
  hold(): () => void {
    let release = () => {};
    this.held = new Promise((done) => (release = done));
    return release;
  }

  /** From now on the page gets this answer to a renewal, and the login server gets no request. Without one, it works again. */
  answerRenewals(answer: ((route: Route) => Promise<void>) | undefined): void {
    this.refused = answer;
  }

  get renewals(): number {
    return this.asked.filter((grant) => grant === 'refresh_token').length;
  }

  get newest(): Given {
    expect(this.given.length, 'answers with tokens').toBeGreaterThan(0);
    return this.given.at(-1)!;
  }

  private async pass(route: Route): Promise<void> {
    const grant = new URLSearchParams(route.request().postData() ?? '').get('grant_type') ?? 'none';
    this.asked.push(grant);
    await this.held;
    if (this.refused && grant === 'refresh_token') {
      return this.refused(route);
    }
    const response = await route.fetch();
    if (response.ok()) {
      const body = (await response.json()) as Answer;
      this.given.push({access: String(body['access_token']), id: String(body['id_token']), refresh: String(body['refresh_token'])});
    }
    return route.fulfill({response});
  }
}

/** What Keycloak answers when the session has ended (E18_AC7). */
export const refusedRenewal = (route: Route): Promise<void> =>
  route.fulfill({status: 400, contentType: 'application/json', body: '{"error":"invalid_grant","error_description":"Session not active"}'});

/** Path and query, without the values that belong to a login. */
export function placeOf(address: string): string {
  const {pathname, search, hash} = new URL(address);
  return `${pathname}${search.replace(/\b(code|state|nonce|session_state|code_challenge|id_token_hint)=[^&]*/g, '$1=…')}${hash}`
    .replace(/eyJ[\w.-]+/g, '<token>');
}

export const place = (page: Page): string => placeOf(page.url());

/** How often a page went to the login server, and how often this one asked for a password. */
export type Visits = {asked: number; loginPages: number; documents: number};

export function visitsOf(page: Page): Visits {
  const visits: Visits = {asked: 0, loginPages: 0, documents: 0};
  page.on('request', (request) => {
    if (request.isNavigationRequest() && request.frame() === page.mainFrame()) {
      visits.documents++;
      visits.asked += new URL(request.url()).pathname === AUTH_PATH ? 1 : 0;
    }
  });
  page.on('response', (response) => {
    const {pathname} = new URL(response.url());
    if (response.request().resourceType() === 'document' && response.status() === 200 && pathname.startsWith(`${REALM}/`)) {
      visits.loginPages++;
    }
  });
  return visits;
}

/** The API of the application, except the health check, which nobody needs a login for. */
export function isApi(request: Request): boolean {
  const {pathname} = new URL(request.url());
  return pathname.startsWith('/api/v1/') && pathname !== '/api/v1/health';
}

/** Method and path of a request, and what is wrong with its token, for a failure that shows no token. */
export function requestWith(request: Request, tokens: Given[]): string {
  const {origin, pathname} = new URL(request.url());
  const sent = request.headers()['authorization'];
  const index = tokens.findIndex(({access}) => sent === `Bearer ${access}`);
  return `${request.method()} ${origin}${pathname.replace(/[0-9a-f]{8}-[0-9a-f-]{27}/g, '<id>')}: ${tokenName(sent, index)}`;
}

function tokenName(sent: string | undefined, index: number): string {
  if (sent === undefined) {
    return 'no token';
  }
  if (index < 0) {
    return 'another Authorization';
  }
  return `access token ${index + 1}`;
}

/** Fixes the clock of the page. Its timers go on, so that nothing waits for a time that does not come. */
export async function setClock(page: Page, start: Date, seconds = 0): Promise<void> {
  await page.clock.setFixedTime(new Date(start.getTime() + seconds * 1000));
}
