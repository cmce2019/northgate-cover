import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { join } from 'node:path';
import { expect, test as base, type APIRequestContext, type APIResponse, type Page } from '@playwright/test';
import { day } from '../quotes/quotes';
import { answerOf, expectProblem, UNAVAILABLE_MESSAGE, type Answer } from './problem';
import { logTests } from './own-copy-logs';
import { answersOf, BURST, useUpTheLimit } from './many-requests';
import {
  AGENTS, authorization, CLIENT, DISCOVERY, expectDiscovery, expectLoginForm, forgetTokens, logIn, login, OIDC, passwordsOf, typeLogin, userName, type Agent,
} from '../login/login';
import {
  documentsOf, expectAfterLogOut, expectQuestion, LOG_OUT_FAILED, logOutAgain, logoutOfTheQuestion, place, visitsOf, type Visits,
} from '../login/tokens';

// These tests use up the request limit, and freeze and stop containers, so they start a copy that no other test uses.
// Slot + 100 and + 200 belong to the tests of run.sh, and + 400 to the ones of the README. These files never run at the same time.
const ROOT = join(__dirname, '../../../../..');
const SLOT = Number(process.env['HARNESS_SLOT'] ?? '0') + 300;
const URL_OF_COPY = `http://localhost:${8080 + SLOT}`;
const LIMIT_PER_SECOND = 50;

/** A login of its own: a test may have replaced Keycloak, or used up the limit of the login a moment before. */
async function newToken(agent?: Agent): Promise<{ Authorization: string }> {
  let token = { Authorization: '' };
  await expect(async () => {
    forgetTokens();
    token = await authorization(URL_OF_COPY, agent);
  }).toPass({ timeout: 30_000, intervals: [500] });
  return token;
}

/** `request` sends the token of Alba Marsh, and both API instances have read the keys of the login. */
const test = base.extend({
  request: async ({ playwright }, use) => {
    const request = await playwright.request.newContext({ baseURL: URL_OF_COPY, extraHTTPHeaders: await newToken() });
    await expectWorksAgain(30, async (timeout) => (await request.get('/api/v1/agent', { timeout })).ok());
    await use(request);
    await request.dispose();
  },
});

test.describe.configure({ mode: 'serial' });
// Without a trace: the one of a failed test would have its tokens.
test.use({ baseURL: URL_OF_COPY, trace: 'off' });

function run(command: string, ...args: string[]): string {
  return execFileSync(command, args, {
    cwd: ROOT,
    env: { ...process.env, HARNESS_SLOT: String(SLOT) },
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'inherit'],
    maxBuffer: 64 * 1024 * 1024,
  }).trim();
}

function containersOf(service: string): string[] {
  const project = run(
    'docker', 'ps', '--filter', `publish=${8080 + SLOT}`, '--format', '{{.Label "com.docker.compose.project"}}',
  );
  expect(project, 'the project that publishes the port of this copy').toMatch(/^\S+$/);
  return run(
    'docker', 'ps', '-q',
    '--filter', `label=com.docker.compose.project=${project}`,
    '--filter', `label=com.docker.compose.service=${service}`,
  ).split('\n').filter(Boolean);
}

/** Connections stay open and nothing answers. */
async function whileFrozen(containers: string[], work: () => Promise<void>): Promise<void> {
  try {
    run('docker', 'pause', ...containers);
    await work();
  } finally {
    // Always: run.sh may not remove a frozen container. One that is not frozen is an error for Docker.
    const frozen = containers.filter((id) => run('docker', 'inspect', '--format', '{{.State.Paused}}', id) === 'true');
    if (frozen.length > 0) {
      run('docker', 'unpause', ...frozen);
    }
  }
}

function startsOfAllContainers(): string {
  const all = ['db', 'api', 'web', 'keycloak'].flatMap(containersOf);
  expect(all).toHaveLength(5);
  return run('docker', 'inspect', '--format', '{{.Id}} {{.State.StartedAt}} {{.RestartCount}}', ...all);
}

/** Until it works this many times in a row: Nginx sends the requests to both API instances in turn. */
async function expectWorksAgain(seconds: number, works: (timeout: number) => Promise<boolean>): Promise<void> {
  const limit = performance.now() + seconds * 1000;
  let inARow = 0;
  while (inARow < 6) {
    const left = limit - performance.now();
    expect(left, `works again in ${seconds} s`).toBeGreaterThan(0);
    // An answer that does not come in time counts as a failure, not as an error of the test.
    inARow = (await works(left).catch(() => false)) ? inARow + 1 : 0;
    if (inARow === 0) {
      await new Promise((resolve) => setTimeout(resolve, 200));
    }
  }
}

/**
 * After a test that froze containers. Docker calls a frozen one unhealthy, and still does when it works again, until its next
 * health check. run.sh does not accept an unhealthy container (E16, S14), and a later test needs run.sh.
 * After `expectWorksAgain`, whose seconds count from the end of the freeze.
 */
async function expectHealthyAgain(containers: string[]): Promise<void> {
  await expect.poll(() => run('docker', 'inspect', '--format', '{{.State.Health.Status}}', ...containers).split('\n'), {
    message: 'health of the containers that were frozen', timeout: 60_000,
  }).toEqual(containers.map(() => 'healthy'));
}

const createQuote = (request: APIRequestContext, timeout: number): Promise<APIResponse> =>
  request.post('/api/v1/quotes', {
    timeout,
    data: { businessName: 'Frozen Shop', businessType: 'RETAIL_SHOP', insuredValue: '300000.00', startDate: day(1) },
  });

async function issuedPolicy(request: APIRequestContext): Promise<string> {
  const quote = await createQuote(request, 10_000);
  expect(quote.status(), await quote.text()).toBe(201);
  const policy = await request.post('/api/v1/policies', {
    headers: { 'Idempotency-Key': randomUUID() },
    data: { quoteId: ((await quote.json()) as { id: string }).id },
  });
  expect(policy.status(), await policy.text()).toBe(201);
  return ((await policy.json()) as { id: string }).id;
}

test.beforeAll(() => {
  test.setTimeout(15 * 60_000);
  run('./run.sh');
});

test.afterAll(() => {
  test.setTimeout(3 * 60_000);
  run('./run.sh', 'reset');
});

test('E02_AC1 S14_AC8 more requests than the limit get 429 in the same format', async () => {
  const total = 600;
  const headers = await newToken();
  const send = (length: number) =>
    answersOf(URL_OF_COPY, Array.from({ length }, () => ({ method: 'GET', path: '/api/v1/nothing', headers })));
  const started = performance.now();
  // However slow the application is, a burst is accepted, and a request after more than the burst is not.
  const burst = await send(BURST);
  const between = await useUpTheLimit(URL_OF_COPY, '/api/v1');
  const answers = await send(total);
  const seconds = (performance.now() - started) / 1000;

  expect(burst.map((answer) => answer.status).filter((status) => status !== 404), 'answers in the burst').toEqual([]);
  const limited = answers.filter((answer) => answer.status === 429);
  const accepted = answers.filter((answer) => answer.status === 404);
  expect(limited.length + accepted.length).toBe(total);
  expectAccepted([...burst, ...between, ...answers], seconds);
  expect(limited.length).toBeGreaterThan(0);
  for (const answer of limited) {
    expectProblem(answer, 429, 'RATE_LIMITED');
  }
  const ids = new Set(answers.map((answer) => answer.headers['x-correlation-id']));
  expect(ids.size, 'each response has its own correlation ID').toBe(total);
});

/** All the requests of `seconds` to one limit that was unused before. */
function expectAccepted(all: Answer[], seconds: number): void {
  const accepted = all.filter((answer) => answer.status !== 429).length;
  expect(accepted, 'accepted requests').toBeGreaterThanOrEqual(BURST);
  // One more than the burst at once, and then 50 for each second that passed.
  expect(accepted, 'accepted requests').toBeLessThanOrEqual(BURST + 1 + Math.ceil(LIMIT_PER_SECOND * seconds));
}

test('E02_AC1 S14_AC8 the limit is only for /api/', async () => {
  const total = 600;
  const answers = await answersOf(URL_OF_COPY, Array.from({ length: total }, () => ({ method: 'GET', path: '/' })));
  const statuses = answers.map((answer) => answer.status);

  expect(statuses).toHaveLength(total);
  expect(statuses.filter((status) => status !== 200)).toEqual([]);
});

/** Uses up one limit, and at once sends requests that count for the other one. Both must be unused before. */
async function expectOwnLimit(used: string, other: string): Promise<void> {
  const send = (length: number) => answersOf(URL_OF_COPY, Array.from({ length }, () => ({ method: 'GET', path: used })));
  const started = performance.now();
  const burst = await send(BURST);
  const between = await useUpTheLimit(URL_OF_COPY, used.startsWith('/api/') ? '/api/v1' : '/auth/resources/x');
  const answers = await send(600);
  const seconds = (performance.now() - started) / 1000;
  // They would need seconds to be accepted again if the ones before had counted.
  const others = await answersOf(URL_OF_COPY, Array.from({ length: 50 }, () => ({ method: 'GET', path: other })));

  expect(burst.map((answer) => answer.status).filter((status) => status !== 200), `the burst of ${used}`).toEqual([]);
  const limited = answers.filter((answer) => answer.status === 429);
  const accepted = answers.filter((answer) => answer.status === 200);
  expect(limited.length).toBeGreaterThan(0);
  for (const answer of limited) {
    expectProblem(answer, 429, 'RATE_LIMITED');
  }
  expect(limited.length + accepted.length, 'answers with 200 or 429').toBe(answers.length);
  expectAccepted([...burst, ...between, ...answers], seconds);
  expect(others.map((answer) => answer.status).filter((status) => status !== 200), other).toEqual([]);
}

test('S13_AC6 with the database frozen every request gets 503 in less than 10 s and works again afterwards', async ({
  request,
}) => {
  test.setTimeout(4 * 60_000);
  // The tests before this one used up the request limit.
  await expectWorksAgain(30, async (timeout) => (await request.get('/api/v1/health', { timeout })).ok());
  const policy = `/api/v1/policies/${await issuedPolicy(request)}`;
  const starts = startsOfAllContainers();
  const timeout = 10_000;
  const database = containersOf('db');

  await whileFrozen(database, async () => {
    for (const round of ['first', 'second']) {
      await test.step(`${round} requests`, async () => {
        // A slower answer is an error of the request.
        const [health, read, save] = await Promise.all([
          request.get('/api/v1/health', { timeout }),
          request.get(policy, { timeout }),
          createQuote(request, timeout),
        ]);
        expect(health.status(), await health.text()).toBe(503);
        expect(await health.json()).toMatchObject({ status: 'DOWN' });
        expectProblem(await answerOf(read), 503, 'SERVICE_UNAVAILABLE');
        expectProblem(await answerOf(save), 503, 'SERVICE_UNAVAILABLE');
      });
    }
  });

  await expectWorksAgain(60, async (left) => {
    const answers = await Promise.all([
      request.get('/api/v1/health', { timeout: left }),
      request.get(policy, { timeout: left }),
      createQuote(request, left),
    ]);
    return answers.map((answer) => answer.status()).join() === '200,200,201';
  });
  await expectHealthyAgain(database);
  expect(startsOfAllContainers()).toBe(starts);
});

// Between two tests that wait for seconds with something frozen. They leave both limits unused, before and after this one.
test('E18_AC8 the login has the same limit of its own, and never uses up the one of the API', async () => {
  await expectDiscovery(URL_OF_COPY);
  await expectOwnLimit(DISCOVERY, '/api/v1/health');
});

test('S13_AC7 with both API instances frozen Nginx answers 503 and they work again afterwards', async ({ request }) => {
  test.setTimeout(4 * 60_000);
  const instances = containersOf('api');
  expect(instances).toHaveLength(2);
  const starts = startsOfAllContainers();

  await whileFrozen(instances, async () => {
    // At the same time: after one of them, Nginx knows that both instances are frozen and answers at once.
    const [read, save] = await Promise.all([
      request.get('/api/v1/health', { timeout: 25_000 }),
      createQuote(request, 15_000),
    ]);
    expectProblem(await answerOf(read), 503, 'SERVICE_UNAVAILABLE');
    expectProblem(await answerOf(save), 503, 'SERVICE_UNAVAILABLE');
  });

  await expectWorksAgain(30, async (left) => {
    const answers = await Promise.all([request.get('/api/v1/health', { timeout: left }), createQuote(request, left)]);
    return answers.map((answer) => answer.status()).join() === '200,201';
  });
  await expectHealthyAgain(instances);
  expect(startsOfAllContainers()).toBe(starts);
});

test('E18_AC8 with Keycloak frozen only the login gives 503, and it works again without a restart', async ({ request }) => {
  test.setTimeout(4 * 60_000);
  const password = (await passwordsOf(URL_OF_COPY))['agent-a'];
  await login(URL_OF_COPY, 'agent-a', password);
  const starts = startsOfAllContainers();
  const timeout = 15_000;
  const keycloak = containersOf('keycloak');

  await whileFrozen(keycloak, async () => {
    // At the same time: after one of them, Nginx could know that Keycloak is frozen. A slower answer is an error of the request.
    const ofTheLogin = Promise.all([
      request.get(DISCOVERY, { timeout }),
      request.post(`${OIDC}/token`, { timeout, form: { grant_type: 'refresh_token', client_id: CLIENT, refresh_token: 'none' } }),
    ]);
    // Meanwhile the API works as before.
    const ofTheApi = (async () => {
      for (let call = 1; call <= 20; call++) {
        expect((await request.get('/api/v1/health', { timeout: 5_000 })).status(), `health check ${call} of 20`).toBe(200);
      }
      expect((await createQuote(request, 5_000)).status(), 'a new quote').toBe(201);
    })();
    const [[read, token]] = await Promise.all([ofTheLogin, ofTheApi]);
    expectProblem(await answerOf(read), 503, 'SERVICE_UNAVAILABLE');
    expectProblem(await answerOf(token), 503, 'SERVICE_UNAVAILABLE');
  });

  // A complete login, with the page, the password and the tokens.
  await expectWorksAgain(30, async (left) => {
    const works = (await request.get(DISCOVERY, { timeout: left })).ok();
    return works && (await login(URL_OF_COPY, 'agent-a', password)).access !== '';
  });
  await expectHealthyAgain(keycloak);
  expect(startsOfAllContainers()).toBe(starts);
});

// After the test above, for the same reason.
test('E18_AC8 requests to the API never use up the limit of the login', async () => {
  // Without a login server, the page would answer 200 at this address.
  await expectDiscovery(URL_OF_COPY);
  await expectOwnLimit('/api/v1/health', DISCOVERY);
});

// Nginx takes the type of an answer from the extension of the address, if nothing else says it.
const WITH_AN_EXTENSION = ['x.css', 'x.js', 'x.png'];

for (const folder of ['/auth/resources/x', '/api/v1'] as const) {
  test(`E18_AC8 the 429 has the standard format for ${folder}/x.css and other addresses with an extension`, async () => {
    const headers = await newToken();
    const ask = async (name: string) =>
      (await answersOf(URL_OF_COPY, [{ method: 'GET', path: `${folder}/${name}`, headers }]))[0].status;
    // Nothing is there, which each address says when the limit accepts it. A test before can have used it up.
    for (const name of WITH_AN_EXTENSION) {
      await expect.poll(() => ask(name), { message: `${folder}/${name} under the limit` }).toBe(404);
    }
    await useUpTheLimit(URL_OF_COPY, folder);
    const answers = await answersOf(
      URL_OF_COPY, Array.from({ length: 600 }, (_, i) => ({ method: 'GET', path: `${folder}/${WITH_AN_EXTENSION[i % 3]}`, headers })),
    );
    // The type first: of all of them, so that a failure names each one that is wrong.
    const statuses = new Set(answers.map((answer) => answer.status));
    expect([...statuses].filter((status) => status !== 404)).toEqual([429]);
    const limited = answers.filter((answer) => answer.status === 429);
    expect([...new Set(limited.map((answer) => answer.headers['content-type']))]).toEqual(['application/problem+json']);
    for (const answer of limited) {
      expectProblem(answer, 429, 'RATE_LIMITED');
    }
  });
}

// After the two above: while Keycloak is frozen for seconds, both limits recover for the next test.
test('E18_AC8 with Keycloak frozen the 503 has the standard format for addresses with an extension', async ({ request }) => {
  test.setTimeout(3 * 60_000);
  await expectWorksAgain(30, async (timeout) => (await request.get(DISCOVERY, { timeout })).ok());
  const keycloak = containersOf('keycloak');
  await whileFrozen(keycloak, async () => {
    const answers = await Promise.all(WITH_AN_EXTENSION.map(
      async (name) => answerOf(await request.get(`/auth/resources/x/${name}`, { timeout: 15_000 })),
    ));
    expect(answers.map(({ status, headers }) => `${status} ${headers['content-type']}`))
      .toEqual(WITH_AN_EXTENSION.map(() => '503 application/problem+json'));
    for (const answer of answers) {
      expectProblem(answer, 503, 'SERVICE_UNAVAILABLE');
    }
  });
  await expectWorksAgain(30, async (timeout) => (await request.get(DISCOVERY, { timeout })).ok());
  await expectHealthyAgain(keycloak);
});

/** The message with its link in 15 s, without anybody in the header, and the page stays where it is. */
async function expectNoLogin(page: Page, visits: Visits, started: number): Promise<void> {
  const main = page.getByRole('main');
  await expect(main.getByRole('alert')).toHaveText(UNAVAILABLE_MESSAGE, { timeout: 20_000 });
  await expect(main.getByRole('link', { name: 'Try again', exact: true })).toBeVisible();
  expect((performance.now() - started) / 1000, 'seconds until the message').toBeLessThan(15);
  await expect(page.getByRole('banner').getByText('Policies', { exact: true })).toBeVisible();
  await expect(page.getByRole('banner')).not.toContainText(/Alba|Agent|Log out/);
  await expect(page.getByText('Service: available')).toBeVisible();
  await page.waitForLoadState('networkidle');
  expect(visits.asked, 'visits to the login server').toBe(0);
}

test('E19_AC6 with Keycloak frozen a page says it within 15 s, and Try again works after it', async ({ page }) => {
  test.setTimeout(4 * 60_000);
  await expectWorksAgain(30, async () => (await expectDiscovery(URL_OF_COPY), true));
  await logIn(page, URL_OF_COPY);
  const keycloak = containersOf('keycloak');
  await whileFrozen(keycloak, async () => {
    const visits = visitsOf(page);
    const started = performance.now();
    await page.goto('/quotes?status=EXPIRED');
    await expectNoLogin(page, visits, started);
  });
  await expectWorksAgain(30, async () => (await expectDiscovery(URL_OF_COPY), true));
  // The session is still there: nothing is asked.
  await page.getByRole('main').getByRole('link', { name: 'Try again', exact: true }).click();
  await expect(page.getByRole('banner')).toContainText('Alba Marsh', { timeout: 15_000 });
  await expect(page.getByText(UNAVAILABLE_MESSAGE)).toHaveCount(0);
  await expectHealthyAgain(keycloak);
});

test('E19_AC6 with Keycloak stopped a page says it, and after a new start Try again asks for the login', async ({ page }) => {
  test.setTimeout(4 * 60_000);
  const keycloak = containersOf('keycloak');
  run('docker', 'stop', ...keycloak);
  try {
    const visits = visitsOf(page);
    const started = performance.now();
    await page.goto('/policies?status=ACTIVE');
    await expectNoLogin(page, visits, started);
    expect(place(page).startsWith('/auth/'), 'the page is an address of the login server').toBe(false);
  } finally {
    run('docker', 'start', ...keycloak);
  }
  await expectWorksAgain(120, async () => (await expectDiscovery(URL_OF_COPY), true));
  await expectHealthyAgain(keycloak);
  await page.getByRole('main').getByRole('link', { name: 'Try again', exact: true }).click();
  await expect(userName(page)).toBeVisible({ timeout: 15_000 });
  await typeLogin(page, 'agent-a', (await passwordsOf(URL_OF_COPY))['agent-a']);
  await expect(page.getByRole('banner')).toContainText('Alba Marsh', { timeout: 15_000 });
});

const logOut = (page: Page) => page.getByRole('banner').getByRole('button', { name: 'Log out', exact: true });

/** A page with an agent, `Log out` in it while Keycloak does not work, and the message in less than 15 s. */
async function expectLogOutFails(page: Page): Promise<void> {
  const started = performance.now();
  await logOut(page).click();
  await expectAfterLogOut(page, LOG_OUT_FAILED, 20_000);
  expect((performance.now() - started) / 1000, 'seconds until the message').toBeLessThan(15);
}

async function expectNewTabAsks(page: Page): Promise<void> {
  const tab = await page.context().newPage();
  await tab.goto('/policies');
  await expectLoginForm(tab);
  await tab.close();
}

test('E19_AC4 with Keycloak frozen Log out says that it did not work, and Log out again ends the session after it', async ({ page }) => {
  test.setTimeout(4 * 60_000);
  await expectWorksAgain(30, async () => (await expectDiscovery(URL_OF_COPY), true));
  await logIn(page, URL_OF_COPY);
  await page.goto('/quotes');
  await expect(page.getByRole('banner')).toContainText('Alba Marsh', { timeout: 15_000 });
  const keycloak = containersOf('keycloak');
  await whileFrozen(keycloak, () => expectLogOutFails(page));
  await expectWorksAgain(30, async () => (await expectDiscovery(URL_OF_COPY), true));
  await expectHealthyAgain(keycloak);

  // Not whether the session still lives: Keycloak can read the logout of before when it goes on, and end the session late. That a session
  // which lives is ended by Log out again is in login/session.spec.ts, where the login server never gets the first logout.
  await logOutAgain(page).click();
  await expectLoginForm(page);
  await expectNewTabAsks(page);
});

test('E19_AC4 with Keycloak stopped Log out says that it did not work, and Log out again works after a new start', async ({ page }) => {
  test.setTimeout(4 * 60_000);
  await logIn(page, URL_OF_COPY);
  await page.goto('/quotes');
  await expect(page.getByRole('banner')).toContainText('Alba Marsh', { timeout: 15_000 });
  const keycloak = containersOf('keycloak');
  run('docker', 'stop', ...keycloak);
  try {
    await expectLogOutFails(page);
  } finally {
    run('docker', 'start', ...keycloak);
  }
  await expectWorksAgain(120, async () => (await expectDiscovery(URL_OF_COPY), true));
  await expectHealthyAgain(keycloak);

  await logOutAgain(page).click();
  await expectLoginForm(page);
  await expectNewTabAsks(page);
});

// After the ones above: Keycloak starts again, which takes seconds. A new start has new keys and has forgotten every session.
test('E19_AC4 after a new start of Keycloak Log out leads to the login page, and a login works', async ({ page }) => {
  test.setTimeout(4 * 60_000);
  await logIn(page, URL_OF_COPY);
  await page.goto('/policies');
  const banner = page.getByRole('banner');
  await expect(banner).toContainText('Alba Marsh', { timeout: 15_000 });
  const keycloak = containersOf('keycloak');
  run('docker', 'restart', ...keycloak);
  await expectWorksAgain(120, async () => (await expectDiscovery(URL_OF_COPY), true));
  await expectHealthyAgain(keycloak);

  // The old page is still there, with its agent: only the button ends it.
  await banner.getByRole('button', { name: 'Log out', exact: true }).click();
  await expectLoginForm(page);
  await typeLogin(page, 'agent-a', (await passwordsOf(URL_OF_COPY))['agent-a']);
  await expect(banner).toContainText('Alba Marsh', { timeout: 15_000 });
});

async function expectWorkingAs(page: Page, agent: Agent): Promise<void> {
  await expect(page.getByRole('banner').getByText(`Working as ${AGENTS[agent].name}`, { exact: true })).toBeVisible({ timeout: 15_000 });
}

/** The session of a login in another tab: the login server asks, the application never opens, and `Logout` ends that session. */
async function expectQuestionThenLoginPage(page: Page, documents: string[]): Promise<void> {
  await expectQuestion(page, documents);
  await logoutOfTheQuestion(page).click();
  await expectLoginForm(page);
  await expectNewTabAsks(page);
}

for (const agent of ['agent-b', 'agent-a'] as const) {
  test(`E19_AC4 after a new start of Keycloak and a login of ${agent} in another tab, Log out asks and does not open the application`, async ({ page }) => {
    test.setTimeout(4 * 60_000);
    await logIn(page, URL_OF_COPY);
    await page.goto('/quotes');
    await expectWorkingAs(page, 'agent-a');
    const other = await page.context().newPage();
    await other.goto('/policies');
    await expectWorkingAs(other, 'agent-a');
    const keycloak = containersOf('keycloak');
    run('docker', 'restart', ...keycloak);
    await expectWorksAgain(120, async () => (await expectDiscovery(URL_OF_COPY), true));
    await expectHealthyAgain(keycloak);
    await other.reload();
    await expectLoginForm(other);
    await typeLogin(other, agent, (await passwordsOf(URL_OF_COPY))[agent]);
    await expectWorkingAs(other, agent);

    // This tab still has the ID token of before, which the new Keycloak refuses.
    await expectWorkingAs(page, 'agent-a');
    const documents = documentsOf(page);
    await logOut(page).click();
    await expectQuestionThenLoginPage(page, documents);
  });
}

test('E19_AC4 after a Log out with Keycloak stopped and a login of another agent, Log out again asks and does not open the application', async ({ page }) => {
  test.setTimeout(4 * 60_000);
  await logIn(page, URL_OF_COPY);
  await page.goto('/quotes');
  await expectWorkingAs(page, 'agent-a');
  const keycloak = containersOf('keycloak');
  run('docker', 'stop', ...keycloak);
  try {
    await expectLogOutFails(page);
  } finally {
    run('docker', 'start', ...keycloak);
  }
  await expectWorksAgain(120, async () => (await expectDiscovery(URL_OF_COPY), true));
  await expectHealthyAgain(keycloak);
  const other = await page.context().newPage();
  await other.goto('/policies');
  await expectLoginForm(other);
  await typeLogin(other, 'agent-b', (await passwordsOf(URL_OF_COPY))['agent-b']);
  await expectWorkingAs(other, 'agent-b');

  await expectAfterLogOut(page, LOG_OUT_FAILED);
  const documents = documentsOf(page);
  await logOutAgain(page).click();
  await expectQuestionThenLoginPage(page, documents);
});

/** What an agent gets from the API while nobody can read the keys, for each API instance. */
async function expectNoKeys(token: { Authorization: string }): Promise<void> {
  const seconds: number[] = [];
  for (let call = 1; call <= 4; call++) {
    const started = performance.now();
    const answer = await send('/api/v1/quotes', token);
    seconds.push((performance.now() - started) / 1000);
    expectProblem(answer, 503, 'SERVICE_UNAVAILABLE');
    expect((await send('/api/v1/health')).status, `health check ${call} of 4`).toBe(200);
  }
  // After all four: one time alone does not show if the other instance and the next requests are slow too.
  const all = `seconds of the answers: ${seconds.map((time) => time.toFixed(1)).join(', ')}`;
  for (const time of seconds) {
    expect(time, all).toBeLessThan(5);
  }
}

async function send(path: string, headers: Record<string, string> = {}): Promise<Answer> {
  const response = await fetch(URL_OF_COPY + path, { headers, signal: AbortSignal.timeout(15_000) });
  return { status: response.status, headers: Object.fromEntries(response.headers), body: await response.text() };
}

const worksFor = (token: { Authorization: string }) => async () => (await send('/api/v1/quotes', token)).status === 200;

async function restartApis(): Promise<string[]> {
  const instances = containersOf('api');
  expect(instances).toHaveLength(2);
  run('docker', 'restart', ...instances);
  await expectHealthyAgain(instances);
  await expectWorksAgain(60, async () => (await send('/api/v1/health')).status === 200);
  return instances;
}

test('E04_AC8 E29_AC1 E29_AC3 with Keycloak stopped tokens still work, an API that starts then answers 503, and it works again by itself', async () => {
  test.setTimeout(6 * 60_000);
  const [alba, bruno] = [await newToken(), await newToken('agent-b')];
  await expectWorksAgain(30, worksFor(alba));
  const keycloak = containersOf('keycloak');
  let instances: string[] = [];
  let starts = '';
  run('docker', 'stop', ...keycloak);
  try {
    // Both instances have the keys. They have not seen the token of Bruno yet.
    for (let call = 1; call <= 6; call++) {
      expect((await send('/api/v1/quotes', bruno)).status, `request ${call} of 6`).toBe(200);
    }
    instances = await restartApis();
    starts = run('docker', 'inspect', '--format', '{{.State.StartedAt}}', ...instances);
    await expectNoKeys(alba);
  } finally {
    run('docker', 'start', ...keycloak);
  }
  await expectWorksAgain(120, async () => (await expectDiscovery(URL_OF_COPY), true));
  await expectHealthyAgain(keycloak);

  await expectWorksAgain(30, worksFor(await newToken()));
  expect(run('docker', 'inspect', '--format', '{{.State.StartedAt}}', ...instances), 'the API was not started again').toBe(starts);
});

test('E04_AC8 E29_AC1 E29_AC3 with Keycloak frozen an API without the keys answers 503 within 5 s, and it works again by itself', async () => {
  test.setTimeout(6 * 60_000);
  const token = await newToken();
  const keycloak = containersOf('keycloak');
  await whileFrozen(keycloak, async () => {
    await restartApis();
    await expectNoKeys(token);
  });
  // The same Keycloak with the same keys, so the same token.
  await expectWorksAgain(30, worksFor(token));
  await expectHealthyAgain(keycloak);
});

test('NFR2_AC6 with both API containers stopped the answer is a problem and the page says it', async ({
  page,
  request,
}) => {
  test.setTimeout(3 * 60_000);
  const containers = containersOf('api');
  expect(containers).toHaveLength(2);
  run('docker', 'stop', ...containers);

  const sent = 'chosen-by-the-client-2';
  const answer = await answerOf(await request.get('/api/v1/health', { headers: { 'X-Correlation-Id': sent } }));
  expectProblem(answer, 503, 'SERVICE_UNAVAILABLE');
  expect(answer.headers['x-correlation-id']).not.toBe(sent);

  await logIn(page, URL_OF_COPY);
  await page.goto('/');
  // The search and the state of the service at the bottom each say it.
  for (const part of ['main', 'contentinfo'] as const) {
    await expect(page.getByRole(part).getByRole('alert'), part).toHaveText(UNAVAILABLE_MESSAGE, { timeout: 15_000 });
  }
  await expect(page.getByRole('alert')).toHaveCount(2);
  await expect(page.getByRole('contentinfo').getByText('Service: unavailable')).toBeVisible();
});

// Last: they start what the test before stopped, and stop it again.
logTests(8080 + SLOT, () => run('./run.sh'));
