import {expect, type Page, type Request, type Route} from '@playwright/test';
import {createHash, generateKeyPairSync, sign} from 'node:crypto';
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

/** The paths of the documents that the page asks for from now on, in their order. */
export function documentsOf(page: Page): string[] {
  const paths: string[] = [];
  page.on('request', (request) => {
    if (request.isNavigationRequest() && request.frame() === page.mainFrame()) {
      paths.push(new URL(request.url()).pathname);
    }
  });
  return paths;
}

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

/**
 * The pages that the browser shows again from its memory (`persisted`), and whether something could be seen at that moment. Without this
 * proof a test of Back would also pass in a browser that only loads the page again.
 */
export class KeptPages {
  readonly shown: {path: string; visible: boolean}[] = [];

  /** Call it before the page is opened, so that it listens before the application does. */
  static async of(page: Page): Promise<KeptPages> {
    const pages = new KeptPages();
    await page.exposeFunction('tellTheTest', (path: string, visible: boolean) => pages.shown.push({path, visible}));
    await page.addInitScript(() => addEventListener('pageshow', (event) => {
      if (event.persisted) {
        const visible = Array.from(document.body.querySelectorAll('*'))
          .some((element) => element.checkVisibility({visibilityProperty: true, opacityProperty: true}));
        (window as unknown as {tellTheTest: (path: string, visible: boolean) => void}).tellTheTest(location.pathname, visible);
      }
    }));
    return pages;
  }

  /** As the buttons of the browser: `page.goBack()` waits for a load, which does not come for such a page. */
  static async go(page: Page, steps: number): Promise<void> {
    await page.evaluate((count) => history.go(count), steps);
  }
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

/** Changes the claims of the ID token, signed with a key of the test that the page gets from the login server as its own. */
export async function answerWithClaims(page: Page, changes: Record<string, unknown>): Promise<void> {
  const {publicKey, privateKey} = generateKeyPairSync('rsa', {modulusLength: 2048});
  const jwk = publicKey.export({format: 'jwk'});
  const kid = createHash('sha256').update(String(jwk.n)).digest('base64url');
  await page.route(`**${OIDC}/certs`, (route) =>
    route.fulfill({contentType: 'application/json', body: JSON.stringify({keys: [{...jwk, kid, use: 'sig', alg: 'RS256'}]})}));
  await page.route(TOKEN_API, async (route) => {
    const response = await route.fetch();
    const body = (await response.json()) as Answer;
    const claims = JSON.parse(Buffer.from(String(body['id_token']).split('.')[1], 'base64url').toString('utf8')) as Answer;
    const text = [{alg: 'RS256', typ: 'JWT', kid}, {...claims, ...changes}]
      .map((part) => Buffer.from(JSON.stringify(part)).toString('base64url')).join('.');
    const id = `${text}.${sign('RSA-SHA256', Buffer.from(text), privateKey).toString('base64url')}`;
    await route.fulfill({response, json: {...body, id_token: id}});
  });
}

export const answerWithName = (page: Page, name: string): Promise<void> => answerWithClaims(page, {name});

/** The places of the browser that have a token: the exact ones, or any text with the form of one, also in Base64. */
export async function placesWithTokens(page: Page, given: Given[]): Promise<string[]> {
  const texts: Record<string, string> = await page.evaluate(async () => {
    const stored: Record<string, string> = {address: location.href, 'cookies of the page': document.cookie, 'history state': JSON.stringify(history.state) ?? ''};
    for (const [name, storage] of Object.entries({localStorage, sessionStorage})) {
      for (const [key, value] of Object.entries(storage)) {
        stored[`${name} ${key}`] = `${key} ${value}`;
      }
    }
    const open = (name: string) => new Promise<IDBDatabase>((done, fail) => {
      const request = indexedDB.open(name);
      request.onsuccess = () => done(request.result);
      request.onerror = () => fail(request.error);
    });
    for (const {name} of await indexedDB.databases()) {
      const database = await open(name!);
      for (const store of Array.from(database.objectStoreNames)) {
        const values = await new Promise<unknown>((done, fail) => {
          const request = database.transaction(store).objectStore(store).getAll();
          request.onsuccess = () => done(request.result);
          request.onerror = () => fail(request.error);
        });
        stored[`IndexedDB ${name} ${store}`] = JSON.stringify(values) ?? '';
      }
      database.close();
    }
    return stored;
  });
  // Also the cookies of other paths: a script of the login page could read them.
  for (const {name, value, httpOnly} of await page.context().cookies()) {
    if (!httpOnly) {
      texts[`cookie ${name}`] = value;
    }
  }
  return Object.entries(texts).filter(([, text]) => hasToken(text, given)).map(([name]) => name);
}

export function hasToken(text: string, given: Given[]): boolean {
  const exact = given.flatMap((one) => Object.values(one)).flatMap((token) => [token, Buffer.from(token).toString('base64').slice(0, 40)]);
  // Three parts: Keycloak also writes other data in Base64 in its addresses.
  return [text, decoded(text)].some((one) => /eyJ[\w-]+\.eyJ[\w-]+\.[\w-]+/.test(one) || exact.some((token) => one.includes(token)));
}

function decoded(text: string): string {
  try {
    return decodeURIComponent(text);
  } catch {
    return text;
  }
}

/** Fixes the clock of the page. Its timers go on, so that nothing waits for a time that does not come. */
export async function setClock(page: Page, start: Date, seconds = 0): Promise<void> {
  await page.clock.setFixedTime(new Date(start.getTime() + seconds * 1000));
}

export const LOGOUT_PATH = `${OIDC}/logout`;
export const isLogout = (address: URL): boolean => address.pathname === LOGOUT_PATH;
export const LOGOUT_FAILED = 'Log out did not work, and you may still be logged in. Try again in a moment.';

/** The page after `Log out`, before the browser goes on to the login. `headings` are the ones of the pages that these tests leave. */
export type AfterLogOut = {header: string; loggingOut: boolean; message: boolean; again: boolean; headings: number; sessionEnded: boolean};
const NOTHING_LEFT = {header: 'Northgate Cover Policies Quotes', headings: 0, sessionEnded: false};
export const LOGGING_OUT: AfterLogOut = {...NOTHING_LEFT, loggingOut: true, message: false, again: false};
export const LOG_OUT_FAILED: AfterLogOut = {...NOTHING_LEFT, loggingOut: false, message: true, again: true};

/** `undefined` while the browser changes the document. */
async function afterLogOut(page: Page): Promise<AfterLogOut | undefined> {
  const main = page.getByRole('main');
  const visible = (text: string) => main.getByText(text).first().isVisible();
  try {
    return {
      header: (await page.getByRole('banner').allInnerTexts()).join(' ').replace(/\s+/g, ' ').trim(),
      loggingOut: await visible('Logging out…'),
      message: await main.getByRole('alert').filter({hasText: LOGOUT_FAILED}).first().isVisible(),
      again: await logOutAgain(page).isVisible(), headings: await main.getByRole('heading', {name: /^(Policies|Quotes)$/}).count(),
      sessionEnded: await visible('Your session has ended'),
    };
  } catch {
    return undefined;
  }
}

/**
 * Waits for this state of the page. As `expectLoginForm`, not with the assertions of a locator, whose failure lists the addresses that the
 * page went to.
 */
export async function expectAfterLogOut(page: Page, expected: AfterLogOut, timeout = 15_000): Promise<void> {
  await expect.poll(() => afterLogOut(page), {message: 'the page after Log out', timeout}).toEqual(expected);
}

const QUESTION = 'Do you want to log out?';

/**
 * Waits for the question of the login server after `Log out`. The failure says who the application works as, if it was opened. `documents`
 * are the ones since the click: only the question, so the application was never there, not even for a moment.
 */
export async function expectQuestion(page: Page, documents: string[]): Promise<void> {
  const shown = async (): Promise<string> => {
    if (await page.getByText(QUESTION).isVisible()) {
      return QUESTION;
    }
    const header = (await page.getByRole('banner').allInnerTexts()).join(' ').replace(/\s+/g, ' ');
    return /Working as .+(?= Log out)/.exec(header)?.[0] ?? 'neither the question nor an agent';
  };
  await expect.poll(() => shown().catch(() => 'another document is coming'), {message: 'the page after Log out', timeout: 15_000}).toBe(QUESTION);
  expect(documents, 'documents since Log out').toEqual([LOGOUT_PATH]);
}

/** The answer yes to that question. */
export const logoutOfTheQuestion = (page: Page) => page.getByRole('button', {name: 'Logout', exact: true});

export const logOutAgain = (page: Page) => page.getByRole('main').getByRole('button', {name: 'Log out again', exact: true});
