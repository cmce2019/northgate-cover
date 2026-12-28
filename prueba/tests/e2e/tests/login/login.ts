import {expect, test as base, type Browser, type BrowserContext, type Page} from '@playwright/test';
import {createHash, createPublicKey, randomBytes, verify, type JsonWebKey} from 'node:crypto';
import {readFileSync} from 'node:fs';
import {join} from 'node:path';
import {dockerLines} from '../checkout';
import {byName} from '../order';

/*
 * The login of a test: the same requests as a browser, without a browser. `url` is always the address that run.sh prints.
 * A failure never shows a password or a token: compare them as booleans, and give no body of an answer to `expect`.
 */
export const REALM = '/auth/realms/northgate';
export const OIDC = `${REALM}/protocol/openid-connect`;
export const DISCOVERY = `${REALM}/.well-known/openid-configuration`;
export const CLIENT = 'northgate-web';

export const AGENTS = {
  'agent-a': {variable: 'AGENT_A_PASSWORD', sub: '5f0c6a52-0d1e-4c57-9a37-6d1c1b0a0001', name: 'Alba Marsh'},
  'agent-b': {variable: 'AGENT_B_PASSWORD', sub: '5f0c6a52-0d1e-4c57-9a37-6d1c1b0a0002', name: 'Bruno Field'},
} as const;
type Cookie = Awaited<ReturnType<BrowserContext['cookies']>>[number];
export type Agent = keyof typeof AGENTS;
export const AGENT_NAMES = Object.keys(AGENTS) as Agent[];
export type Passwords = Record<Agent, string>;

export type Claims = Record<string, unknown> & {iat: number; exp: number};
export type Tokens = {code: string; access: string; id: string; refresh: string};
/** A value replaces the one of a correct request, and `undefined` leaves it out. */
export type Changes = Record<string, string | undefined>;
/** What a browser keeps after a login. */
export type Session = {cookies: Cookie[]; origins: []};
export type Refused = {status: number; hasToken: boolean};
/** Without a token in it, so that a test can compare it. The seconds say how long each token is valid. */
export type TokenAnswer = {status: number; error: unknown; expiresIn: unknown; refreshExpiresIn: unknown};

/** The passwords in a file of `.local`. Only the number of lines reaches the message of a failure. */
export function passwordsIn(file: string): Passwords {
  const text = readFileSync(file, 'utf8');
  const valueOf = (agent: Agent): string => {
    const lines = [...text.matchAll(new RegExp(`^${AGENTS[agent].variable}=(.*)$`, 'gm'))];
    expect(lines.length, `lines ${AGENTS[agent].variable} of the password file`).toBe(1);
    return lines[0][1];
  };
  return {'agent-a': valueOf('agent-a'), 'agent-b': valueOf('agent-b')};
}

/** The labels of the container that publishes the port say which copy it is and where its folder is. */
export async function passwordsOf(url: string): Promise<Passwords> {
  const found = await dockerLines('ps', '--filter', `publish=${new URL(url).port}`, '--format',
    '{{.Label "com.docker.compose.project"}}\t{{.Label "com.docker.compose.project.working_dir"}}');
  expect(found, `the container that publishes the port of ${url}`).toHaveLength(1);
  const [project, folder] = found[0].split('\t');
  return passwordsIn(join(folder, '.local', `${project}.env`));
}

/** One visit to the login page, with its own cookies and its own secret of PKCE. */
export class LoginPage {
  readonly verifier = randomBytes(48).toString('base64url');
  /** The cookies that each answer set, as their name and what the browser must do with them, without their values. */
  readonly cookiesSet: string[][] = [];
  private readonly cookies = new Map<string, Cookie>();
  private action = '';
  private hidden: [string, string][] = [];

  constructor(private readonly url: string) {}

  /** The address of the login page, as the application opens it. */
  address(changes: Changes = {}): string {
    return `${this.url}${OIDC}/auth?${parameters({
      client_id: CLIENT, response_type: 'code', scope: 'openid profile', state: 'state-of-the-test', redirect_uri: `${this.url}/`,
      code_challenge: createHash('sha256').update(this.verifier).digest('base64url'), code_challenge_method: 'S256',
    }, changes)}`;
  }

  async ask(changes: Changes = {}): Promise<{status: number; location: URL | undefined; hasForm: boolean}> {
    return this.send(this.address(changes));
  }

  async open(): Promise<void> {
    const {status, hasForm} = await this.ask();
    expect({status, hasForm}, 'the login page').toEqual({status: 200, hasForm: true});
  }

  /** Sends the form of the page before. A login that is refused shows the form again. */
  async submit(username: string, password: string): Promise<{status: number; location: URL | undefined; hasForm: boolean}> {
    return this.send(this.action, new URLSearchParams({username, password}));
  }

  /** The code of a login that works. */
  async codeFor(agent: Agent, password: string): Promise<string> {
    await this.open();
    return this.submitForCode(agent, password);
  }

  async submitForCode(agent: Agent, password: string): Promise<string> {
    const {status, location} = await this.submit(agent, password);
    expect(status, `status of the login of ${agent}`).toBe(302);
    expect(`${location?.origin}${location?.pathname}`, 'where the login leads').toBe(`${this.url}/`);
    expect(location?.searchParams.get('state')).toBe('state-of-the-test');
    const code = location?.searchParams.get('code') ?? '';
    expect(code !== '', 'the login gives a code').toBe(true);
    return code;
  }

  /** The cookies as a browser would have them. */
  session(): Session {
    return {cookies: [...this.cookies.values()].filter(({value}) => value !== ''), origins: []};
  }

  /** Opens the address that ends the session. Without `id_token_hint` it asks first, with a form. */
  async logout(sent: Changes = {}): Promise<{status: number; location: URL | undefined; hasForm: boolean}> {
    return this.send(`${this.url}${OIDC}/logout?${parameters({}, sent)}`);
  }

  /** Answers yes to that question. */
  async confirmLogout(): Promise<{status: number; location: URL | undefined; hasForm: boolean}> {
    return this.send(this.action, new URLSearchParams([...this.hidden, ['confirmLogout', 'Logout']]));
  }

  private async send(address: string, form?: URLSearchParams) {
    const response = await fetch(address, {
      method: form === undefined ? 'GET' : 'POST', body: form, redirect: 'manual',
      headers: {Cookie: [...this.cookies.values()].map(({name, value}) => `${name}=${value}`).join('; ')},
    });
    this.cookiesSet.push(response.headers.getSetCookie().map((cookie) => {
      const marks = cookie.split(';').slice(1).map((mark) => mark.trim().toLowerCase()).filter((mark) => /^(secure|samesite)/.test(mark));
      return [cookie.split('=')[0], ...marks.toSorted(byName)].join('; ');
    }));
    for (const cookie of response.headers.getSetCookie()) {
      const [, name, value] = /^([^=]+)=([^;]*)/.exec(cookie)!;
      this.cookies.set(name, {
        name, value, domain: new URL(this.url).hostname, path: /;\s*Path=([^;]+)/i.exec(cookie)?.[1] ?? '/', expires: -1,
        httpOnly: /;\s*HttpOnly/i.test(cookie), secure: /;\s*Secure/i.test(cookie),
        sameSite: /;\s*SameSite=None/i.test(cookie) ? 'None' : 'Lax',
      });
    }
    const html = await response.text();
    const action = /<form[^>]*\saction="([^"]+)"/.exec(html)?.[1].replaceAll('&amp;', '&');
    if (action !== undefined) {
      // The form of the logout has an address without its origin.
      const target = new URL(action, address);
      expect(target.origin, 'where the form sends the password').toBe(this.url);
      this.action = target.href;
      this.hidden = [...html.matchAll(/<input type="hidden" name="([^"]+)" value="([^"]*)"/g)].map(([, name, value]) => [name, value]);
    }
    const location = response.headers.get('location');
    return {
      status: response.status, location: location === null ? undefined : new URL(location, address), hasForm: action !== undefined,
    };
  }
}

/** A complete login: page, form and tokens. */
export async function login(url: string, agent: Agent, password: string, page = new LoginPage(url)): Promise<Tokens> {
  return (await loginWithAnswer(url, agent, password, page)).tokens;
}

export async function loginWithAnswer(
  url: string, agent: Agent, password: string, page = new LoginPage(url),
): Promise<{answer: TokenAnswer; tokens: Tokens}> {
  const code = await page.codeFor(agent, password);
  const {status, body} = await askForToken(url, codeGrant(url, code, page.verifier));
  expect(status, `status of the tokens of ${agent}`).toBe(200);
  expect(body['token_type']).toBe('Bearer');
  return {answer: answerOf(status, body), tokens: tokensOf(code, body)};
}

/** Sends a renewal token. `tokens` are the new ones, and without them the login server refused it. */
export async function renew(url: string, {code, refresh}: Tokens): Promise<{answer: TokenAnswer; tokens: Tokens | undefined}> {
  const {status, body} = await askForToken(url, {grant_type: 'refresh_token', client_id: CLIENT, refresh_token: refresh});
  return {answer: answerOf(status, body), tokens: hasToken(body) ? tokensOf(code, body) : undefined};
}

/** For a request that must not give a token. */
export async function refusal(url: string, form: Changes): Promise<Refused> {
  const {status, body} = await askForToken(url, form);
  return {status, hasToken: hasToken(body)};
}

export const codeGrant = (url: string, code: string, verifier: string): Changes =>
  ({grant_type: 'authorization_code', client_id: CLIENT, code, redirect_uri: `${url}/`, code_verifier: verifier});

/** What the token says, after its signature was checked with the public keys of the login server. */
export async function verifiedClaims(url: string, token: string): Promise<Claims> {
  const [header, payload, signature] = token.split('.');
  const {alg, kid} = decoded(header) as {alg: string; kid: string};
  expect(alg).toBe('RS256');
  const response = await fetch(`${url}${OIDC}/certs`);
  expect(response.status).toBe(200);
  const {keys} = (await response.json()) as {keys: (JsonWebKey & {kid: string})[]};
  const key = keys.find((one) => one.kid === kid);
  expect(key, `the public key ${kid}`).toBeDefined();
  expect(verify('RSA-SHA256', Buffer.from(`${header}.${payload}`), createPublicKey({key: key!, format: 'jwk'}),
    Buffer.from(signature, 'base64url')), 'the signature is the one of this key').toBe(true);
  return decoded(payload) as Claims;
}

/** E18_AC2 for one agent. */
export async function expectAccessToken(url: string, agent: Agent, {access}: Tokens): Promise<void> {
  const claims = await verifiedClaims(url, access);
  const {sub, name} = AGENTS[agent];
  expect({sub: claims['sub'], name: claims['name'], iss: claims['iss'], aud: claims['aud'], roles: claims['roles']})
    .toEqual({sub, name, iss: `${url}${REALM}`, aud: 'northgate-api', roles: ['agent']});
  expect(claims.exp - claims.iat, 'seconds that it is valid').toBe(300);
}

/** E18_AC1. One request, without a second try: it must work as soon as run.sh ends. */
export async function expectDiscovery(url: string): Promise<void> {
  const response = await fetch(url + DISCOVERY, {signal: AbortSignal.timeout(5000)});
  expect(response.status, 'status of the login server').toBe(200);
  expect(((await response.json()) as {issuer: string}).issuer).toBe(`${url}${REALM}`);
}

async function askForToken(url: string, form: Changes): Promise<{status: number; body: Record<string, unknown>}> {
  const response = await fetch(`${url}${OIDC}/token`, {method: 'POST', body: parameters({}, form)});
  return {status: response.status, body: (await response.json()) as Record<string, unknown>};
}

const hasToken = (body: Record<string, unknown>): boolean => ['access_token', 'id_token', 'refresh_token'].some((name) => name in body);

const tokensOf = (code: string, body: Record<string, unknown>): Tokens =>
  ({code, access: String(body['access_token']), id: String(body['id_token']), refresh: String(body['refresh_token'])});

const answerOf = (status: number, body: Record<string, unknown>): TokenAnswer =>
  ({status, error: body['error'], expiresIn: body['expires_in'], refreshExpiresIn: body['refresh_expires_in']});

function parameters(values: Changes, changes: Changes): URLSearchParams {
  const all = Object.entries({...values, ...changes}).filter((entry): entry is [string, string] => entry[1] !== undefined);
  return new URLSearchParams(all);
}

function decoded(part: string): unknown {
  return JSON.parse(Buffer.from(part, 'base64url').toString('utf8'));
}

/*
 * A token of the login server is valid for 5 minutes. One that is older than 200 s is not used for a new test or request, so that it does
 * not end in the middle.
 */
const TOKEN_IS_NEW_MS = 200_000;
const newTokens = new Map<string, {token: Promise<Tokens>; until: number}>();

/** The header of a request to the API of this copy, as this agent. The tests of one process share the token. */
export async function authorization(url: string, agent: Agent = 'agent-a'): Promise<{Authorization: string}> {
  const key = `${url} ${agent}`;
  let found = newTokens.get(key);
  if (found === undefined || performance.now() > found.until) {
    found = {token: passwordsOf(url).then((passwords) => login(url, agent, passwords[agent])), until: performance.now() + TOKEN_IS_NEW_MS};
    newTokens.set(key, found);
    // Another try gets another login.
    found.token.catch(() => newTokens.delete(key));
  }
  return {Authorization: `Bearer ${(await found.token).access}`};
}

/** After each start that can replace Keycloak. A new one has new keys, so the API refuses the tokens of the one before. */
export const forgetTokens = (): void => newTokens.clear();

/** A new login for a browser, without typing: a page of this copy then opens without asking for anything. */
export async function sessionOf(url: string, agent: Agent = 'agent-a'): Promise<Session> {
  const page = new LoginPage(url);
  await page.codeFor(agent, (await passwordsOf(url))[agent]);
  return page.session();
}

/** For the copies that a test starts itself. A new Keycloak forgets the session. */
export async function logIn(page: Page, url: string, agent: Agent = 'agent-a'): Promise<void> {
  await page.context().addCookies((await sessionOf(url, agent)).cookies);
}

/** The login page of Keycloak, in a browser. */
export const userName = (page: Page) => page.getByLabel('Username', {exact: true});

/**
 * Waits for the login page. Not with `toBeVisible`, whose failure lists the addresses that the page went to: no address may have a token,
 * and a failure must not show the one that does.
 */
export async function expectLoginForm(page: Page): Promise<void> {
  await expect.poll(() => userName(page).isVisible(), {message: 'the login page is there', timeout: 15_000}).toBe(true);
}

/**
 * Waits until the application has started. It does that only when its login has ended, also when that failed. Before, the page is empty and
 * stands still, and then the browser leaves it for the login server and comes back: each load does this again, also with a session.
 * Like `expectLoginForm`, a failure must not list the addresses that the page went to. With `orLoginPage` the login page is right too: without
 * a session the login ends only when somebody types it.
 */
export async function loginEnded(page: Page, {orLoginPage = false} = {}): Promise<void> {
  const application = page.locator('[ng-version]');
  const awaited = orLoginPage ? application.or(userName(page)).first() : application;
  const hasStarted = await awaited.waitFor({state: 'attached', timeout: 15_000}).then(() => true, () => false);
  expect(hasStarted, 'the application has started, so its login has ended').toBe(true);
}

/** Types the login as a person does. The page shows the login page already, or will. */
export async function typeLogin(page: Page, agent: Agent, password: string): Promise<void> {
  await expect(page.getByRole('button', {name: 'Sign In'})).toBeEnabled({timeout: 15_000});
  await userName(page).fill(agent);
  // Not `fill`, whose failure shows the text, and both at once, so that no failure shows a page with the password in it.
  await page.locator('input[type=password]').evaluate((field, value) => {
    (field as HTMLInputElement).value = value;
    (field as HTMLInputElement).form!.querySelector<HTMLElement>('[type=submit]')!.click();
  }, password);
}

/*
 * All tests share the limit of the login: 50 requests per second, with a burst of 100. Each address that a test opens loads the page twice,
 * before and after the login, with 6 requests to the login in all. So together the tests open at most 4 addresses, which are 8 pages, per
 * second. That leaves half of the limit to the tests of the login itself. Without it, some got the 429.
 */
const TURNS_PER_SECOND = 4;
const TURNS_AT_ONCE = 2;
let nextTurn = 0;

/** For `goto` and `reload` the page of `test` calls it. A test calls it before a click that loads the page again. */
export async function takeTurn(): Promise<void> {
  const between = (1000 * test.info().config.workers) / TURNS_PER_SECOND;
  const now = performance.now();
  nextTurn = Math.max(nextTurn, now - between * (TURNS_AT_ONCE - 1));
  const wait = nextTurn - now;
  nextTurn += between;
  if (wait > 0) {
    await new Promise((resolve) => setTimeout(resolve, wait));
  }
}

/** What the security policy of a page blocked in this process, for the test that runs. */
const blockedNow: string[] = [];
type Violation = {directive: string; blocked: string; page: string};

/**
 * Every page of every context tells what its security policy blocked, also a page that a test opens itself. Addresses without their query:
 * it can have the code of a login.
 */
async function listenToPolicy(browser: Browser, use: (browser: Browser) => Promise<void>): Promise<void> {
  const newContext = browser.newContext.bind(browser);
  browser.newContext = async (...options) => {
    const context = await newContext(...options);
    await context.exposeBinding('tellWhatWasBlocked', (_source, {directive, blocked, page}: Violation) => {
      const [what, where] = [blocked, page].map((address) => address.split(/[?#]/)[0]);
      blockedNow.push(`${directive} blocked ${what} at ${where}`);
    });
    await context.addInitScript(() => addEventListener('securitypolicyviolation', (event) => {
      (window as unknown as {tellWhatWasBlocked(violation: object): void}).tellWhatWasBlocked(
        {directive: event.effectiveDirective, blocked: event.blockedURI, page: event.documentURI});
    }, {capture: true}));
    return context;
  };
  await use(browser);
  browser.newContext = newContext;
}

/**
 * For every test that opens a page of the application or sends requests to its API with `request`: Alba Marsh is logged in, once for each
 * process of Playwright. A test that
 * renews, logs out or ends a session has its own with `testWithOwnSession`, or the ones after it would lose theirs.
 * It fails when the security policy of a page blocked something (S40_AC6). A test that wants that takes it out of `blocked`.
 * Without a trace, which would have the cookies and the tokens of each request.
 * `goto` and `reload` of its page end when the login has ended, or at the login page. So the 5 s of the next `expect` are not for the login too,
 * which can take longer without a fault of the application (E36). A page of another address has no login.
 */
export const test = base.extend<{blocked: string[]}, {sharedSession: Session}>({
  browser: [async ({browser}, use) => listenToPolicy(browser, use), {scope: 'worker'}],
  // Automatic, so it starts before the pages and ends after they were closed: nothing arrives later.
  blocked: [async ({}, use) => {
    blockedNow.length = 0;
    await use(blockedNow);
    expect(blockedNow, 'what the security policy of the pages blocked').toEqual([]);
  }, {auto: true}],
  sharedSession: [async ({}, use) => use(await sessionOf(process.env['BASE_URL']!)), {scope: 'worker'}],
  storageState: ({sharedSession}, use) => use(sharedSession),
  // The option `extraHTTPHeaders` would also give the token to every request of the page.
  request: async ({playwright}, use) => {
    const baseURL = process.env['BASE_URL']!;
    const request = await playwright.request.newContext({baseURL, extraHTTPHeaders: await authorization(baseURL)});
    await use(request);
    await request.dispose();
  },
  page: async ({page}, use) => {
    const [goto, reload] = [page.goto.bind(page), page.reload.bind(page)];
    const own = new URL(process.env['BASE_URL']!);
    const open = async (address: string, load: () => ReturnType<Page['reload']>) => {
      await takeTurn();
      const answer = await load();
      if (new URL(address, own).origin === own.origin) {
        await loginEnded(page, {orLoginPage: true});
      }
      return answer;
    };
    page.goto = (address, options) => open(address, () => goto(address, options));
    page.reload = (options) => open(page.url(), () => reload(options));
    await use(page);
  },
  trace: ['off', {scope: 'worker'}],
});

export const testWithOwnSession = test.extend({storageState: async ({}, use) => use(await sessionOf(process.env['BASE_URL']!))});

/**
 * Chromium with its memory of the pages that were left, which Back shows again as they were. Playwright switches it off, and the small
 * browser that it uses for the other tests does not have it. A test must prove with `KeptPages` that a page came from there.
 */
export const testWithKeptPages = testWithOwnSession.extend<object, object>({
  channel: ['chromium', {scope: 'worker'}],
  launchOptions: [{ignoreDefaultArgs: ['--disable-back-forward-cache']}, {scope: 'worker'}],
});

export const testWithoutSession = test.extend({storageState: ({}, use) => use({cookies: [], origins: []})});
