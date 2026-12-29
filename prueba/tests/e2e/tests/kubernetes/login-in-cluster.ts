import {randomUUID} from 'node:crypto';
import {expect, test, type Browser, type Page} from '@playwright/test';
import {execute} from '../checkout';
import {expectProblem, type Answer} from '../errors/problem';
import {header} from '../interface/pages';
import {byName} from '../order';
import {
  AGENT_NAMES, AGENTS, DISCOVERY, expectAccessToken, expectLoginForm, login, loginEnded, LoginPage, OIDC, renew, typeLogin,
  type Agent, type Passwords, type Tokens,
} from '../login/login';
import {day, detail, expectDetails, QuoteForm} from '../quotes/quotes';
import {OWN_QUOTE_SENTENCE, ReviewForm} from '../quotes/review';
import {gatewayPod, get, isReady, kube, NAME, NODE, passwords, podsOf, SCRIPT, URL_OF_CLUSTER as url} from './cluster';
import type {KubeObject} from './manifests';
import {answer, expectWorks, runSql, send, statusOf} from './requests';

/*
 * The login in the cluster of cluster.spec.ts, which calls this once: another cluster would need some minutes and 2.3 GiB more. A new start
 * of the node is tested in argocd.spec.ts. The file of the tests has no trace, which would keep passwords and tokens. For the same reason no failure here shows a token, a password or an address with a code.
 *
 * The tests use the `test` of Playwright and not the one of login.ts: another browser of the worker would mean another worker, and so another cluster.
 */
const HEALTH = '/api/v1/health';
const QUOTES = '/api/v1/quotes?size=1';
const SECOND = 1000;
const MINUTE = 60 * SECOND;
/** E21_AC5: from the moment that Keycloak is ready again. */
const WORKS_AGAIN = 2 * MINUTE;
const HOW_TO_LOG_IN = `Log in as agent-a or agent-b. extras/deploy/cluster.sh agents ${NAME} shows their passwords.`;

/** With the tag, `verify.sh cluster` finds them (E28). */
function clusterTest(title: string, body: (browser: Browser) => Promise<void>): void {
  if (process.env['NORTHGATE_CLUSTER'] === '1') {
    test(title, {tag: '@cluster'}, async ({browser}) => body(browser));
  } else {
    test.skip(`${title} (needs NORTHGATE_CLUSTER=1)`, {tag: '@cluster'}, async ({browser}) => body(browser));
  }
}

/** As a person gets them. Not with ClusterScript, which keeps every output, and another test looks for passwords there. */
async function passwordsOfAgents(): Promise<Passwords> {
  const {code, stdout, output} = await execute(SCRIPT, ['agents', NAME], {env: {...process.env, KUBECONFIG: undefined}});
  expect(code, 'exit code of agents').toBe(0);
  const [, a, b] = /^agent-a (\S+)\nagent-b (\S+)\n$/.exec(stdout) ?? [];
  expect(a !== undefined && output === stdout, 'agents prints exactly two lines').toBe(true);
  return {'agent-a': a, 'agent-b': b};
}

const bearer = ({access}: Tokens) => ({Authorization: `Bearer ${access}`});
const apiPods = () => podsOf('deployment', 'api');

/** One request to a pod, from its node, so that the gateway does not choose the pod. curl reads the token from its input: no argument has it. */
async function askPod({status: {podIP}}: KubeObject, path: string, tokens?: Tokens): Promise<Answer> {
  const {code, stdout} = await execute('docker',
    ['exec', '--interactive', NODE, 'curl', '--silent', '--include', '--max-time', '10', '--header', '@-', `http://${podIP}:8080${path}`],
    {input: tokens === undefined ? 'X-Nothing: 1\n' : `Authorization: ${bearer(tokens).Authorization}\n`});
  if (code !== 0) {
    return {status: 0, headers: {}, body: `curl ended with ${code}`};
  }
  const end = stdout.indexOf('\r\n\r\n');
  const [first, ...lines] = stdout.slice(0, end).split('\r\n');
  return {
    status: Number(first.split(' ')[1]), body: stdout.slice(end + 4),
    headers: Object.fromEntries(lines.map((line) => [line.slice(0, line.indexOf(':')).toLowerCase(), line.slice(line.indexOf(':') + 1).trim()])),
  };
}

/** What each API pod says to these tokens, one after another. */
async function statusesAtEachPod(...all: Tokens[]): Promise<number[]> {
  const statuses: number[] = [];
  for (const pod of await apiPods()) {
    for (const tokens of all) {
      statuses.push((await askPod(pod, QUOTES, tokens)).status);
    }
  }
  return statuses;
}

/** Everything that changes when a pod is another one, starts again or stops getting requests. */
const stateOf = ({metadata: {name, uid}, status}: KubeObject) => {
  const [{containerID, restartCount}] = status.containerStatuses as {containerID: string; restartCount: number}[];
  const ready = (status.conditions as {type: string; status: string; lastTransitionTime: string}[]).find(({type}) => type === 'Ready');
  return {name, uid, containerID, restartCount, isReady: ready?.status, since: ready?.lastTransitionTime};
};

/** After a change of Keycloak a login may fail for some seconds. Only there the tests repeat it, until this moment. */
async function untilItWorks<T>(what: string, end: number, action: () => Promise<T>): Promise<T> {
  for (;;) {
    try {
      return await action();
    } catch (error) {
      if (performance.now() > end) {
        throw new Error(`${what} does not work in time: ${(error as Error).message}`);
      }
      await new Promise((done) => setTimeout(done, SECOND));
    }
  }
}

/** The page of the login, in a new window of the browser. */
async function openLogin(browser: Browser, path: string): Promise<Page> {
  const page = await (await browser.newContext({baseURL: url})).newPage();
  await page.goto(path);
  await expectLoginForm(page);
  return page;
}

async function logInAs(page: Page, agent: Agent, password: string): Promise<void> {
  await typeLogin(page, agent, password);
  await loginEnded(page);
  await expect(header(page).getByText(`Working as ${AGENTS[agent].name}`, {exact: true})).toBeVisible({timeout: 15_000});
}

/** How often the gateway passed on a request for the keys of the tokens. */
async function questionsForKeys(): Promise<number> {
  const log = await kube('logs', (await gatewayPod()).metadata.name, '--container', 'nginx', '--tail=-1');
  return log.split('\n').filter((line) => line.includes(`"path":"${OIDC}/certs"`)).length;
}

/** `output` is what the first `create` said on its normal output. */
export function loginTests(output: () => string): void {
  clusterTest('E21_AC3 create says how to see the passwords, and agents prints the ones of the cluster', async () => {
    expect(output().trimEnd().split('\n').slice(-2)).toEqual([HOW_TO_LOG_IN, `Northgate Cover: ${url}`]);
    const [shown, inCluster] = [await passwordsOfAgents(), await passwords()];
    expect(shown['agent-a'] === inCluster['AGENT_A_PASSWORD'], 'the password of agent-a').toBe(true);
    expect(shown['agent-b'] === inCluster['AGENT_B_PASSWORD'], 'the password of agent-b').toBe(true);
  });

  clusterTest('E21_AC1 Alba creates a quote in the browser and cannot approve it, and Bruno, who logs in after her Log out, can', async (browser) => {
    const all = await passwordsOfAgents();
    const page = await openLogin(browser, '/quotes/new');
    try {
      await logInAs(page, 'agent-a', all['agent-a']);
      // The login leads back to the address that was asked for.
      const form = new QuoteForm(page);
      await expect(form.create).toBeEnabled({timeout: 15_000});
      await form.fill('Cluster Bar', 'Restaurant', '600000.00', day(0));
      await form.create.click();
      await expectDetails(page, {'Business name': 'Cluster Bar', 'Insured value': '€600,000.00', Status: 'Waiting for review'});
      await expect(detail(page, 'Created by')).toContainText('Alba Marsh');
      const path = new URL(page.url()).pathname;

      await expect(page.getByText(OWN_QUOTE_SENTENCE, {exact: true})).toBeVisible();
      await new ReviewForm(page).expectAbsent();
      // The page offers no review, so the test asks the API as Alba.
      const alba = bearer(await login(url, 'agent-a', all['agent-a']));
      const refused = await send('POST', `/api/v1${path}/review`, alba, {decision: 'APPROVED', comment: 'I like my own quote'});
      expectProblem(refused, 422, 'REVIEWER_IS_CREATOR');

      await header(page).getByRole('button', {name: 'Log out', exact: true}).click();
      await expectLoginForm(page);
      await logInAs(page, 'agent-b', all['agent-b']);
      await page.goto(path);
      const review = new ReviewForm(page);
      await review.comment.fill('Seen on site');
      await review.approve.click();
      await expectDetails(page, {Status: 'Ready', Decision: 'Approved'});
      await expect(detail(page, 'Created by')).toContainText('Alba Marsh');
      await expect(detail(page, 'Reviewed by')).toContainText('Bruno Field');
    } finally {
      await page.context().close();
    }
  });

  clusterTest('E21_AC1 a login leads back to a search of 200 characters outside ASCII', async (browser) => {
    const text = '漢'.repeat(200);
    const page = await openLogin(browser, `/policies?q=${encodeURIComponent(text)}&status=ACTIVE`);
    try {
      const found = page.waitForResponse((response) => new URL(response.url()).pathname === '/api/v1/policies', {timeout: 30_000});
      await logInAs(page, 'agent-a', (await passwordsOfAgents())['agent-a']);
      expect((await found).status(), 'status of the search').toBe(200);
      expect((await page.getByLabel('Policy number or business name').inputValue()) === text, 'the field has the whole text').toBe(true);
      const {pathname, searchParams} = new URL(page.url());
      expect({pathname, sameText: searchParams.get('q') === text, status: searchParams.get('status')}).toEqual({pathname: '/policies', sameText: true, status: 'ACTIVE'});
    } finally {
      await page.context().close();
    }
  });

  clusterTest('E21_AC1 a request without a token gets 401 with WWW-Authenticate: Bearer, and the same one with a token works', async () => {
    const refused = await answer(QUOTES);
    expectProblem(refused, 401, 'UNAUTHENTICATED');
    expect(refused.headers['www-authenticate']).toBe('Bearer');
    const tokens = await login(url, 'agent-a', (await passwordsOfAgents())['agent-a']);
    expect((await answer(QUOTES, 10, {headers: bearer(tokens)})).status).toBe(200);
  });

  clusterTest('E21_AC4 no cookie of the login is marked Secure, all are SameSite=Lax, and the page and /login.json have the headers of Compose', async () => {
    const page = new LoginPage(url);
    const tokens = await login(url, 'agent-a', (await passwordsOfAgents())['agent-a'], page);
    expect((await page.logout({id_token_hint: tokens.id, post_logout_redirect_uri: `${url}/`})).status, 'status of the logout').toBe(302);
    expect(page.cookiesSet.slice(0, 2).map((cookies) => cookies.length > 0), 'the login page and the login set cookies').toEqual([true, true]);
    const all = page.cookiesSet.flat();
    expect(all).toEqual(all.map((cookie) => `${cookie.split(';')[0]}; samesite=lax`));

    const index = await answer('/');
    const [, file] = /<script\b[^>]*\ssrc="([^"]+\.js)"/.exec(index.body) ?? [];
    expect(file, 'a script of the page').toBeDefined();
    const settings = await answer('/login.json');
    expect(JSON.parse(settings.body)).toEqual({issuer: '/auth/realms/northgate', clientId: 'northgate-web', scope: 'openid profile'});
    const names = ['cache-control', 'content-security-policy', 'referrer-policy', 'x-content-type-options'];
    const headersOf = ({headers}: Answer) => names.map((name) => headers[name]);
    const policy = expect.stringMatching(/^default-src 'self'; .*frame-ancestors 'none'$/);
    expect(headersOf(settings)).toEqual(['no-store', policy, 'same-origin', 'nosniff']);
    for (const one of [index, await answer(`/${file}`), await answer('/policies')]) {
      expect(one.status).toBe(200);
      expect(headersOf(one)).toEqual([undefined, policy, 'same-origin', 'nosniff']);
    }
  });

  clusterTest('E21_AC2 both agents get tokens of the address of the cluster, and each API pod accepts the same ones', async () => {
    const all = await passwordsOfAgents();
    const tokens: Tokens[] = [];
    for (const agent of AGENT_NAMES) {
      tokens.push(await login(url, agent, all[agent]));
      await expectAccessToken(url, agent, tokens.at(-1)!);
    }
    expect(await statusesAtEachPod(...tokens)).toEqual([200, 200, 200, 200]);
    // The pods do not accept everything.
    for (const pod of await apiPods()) {
      expectProblem(await askPod(pod, QUOTES), 401, 'UNAUTHENTICATED');
    }
  });

  clusterTest('E21_AC2 without a Keycloak pod the API pods go on with a token that they know, and a new one says 503 and is healthy', async () => {
    const all = await passwordsOfAgents();
    const known = await login(url, 'agent-a', all['agent-a']);
    expect(await statusesAtEachPod(known)).toEqual([200, 200]);
    const before = await apiPods();
    const others: number[] = [];
    let isDone = false;
    const asking = (async () => {
      while (!isDone) {
        const status = await statusOf(HEALTH, 10);
        others.push(...(status === 200 ? [] : [status]));
        await new Promise((done) => setTimeout(done, 250));
      }
    })();
    try {
      const keycloak = (await podsOf('deployment', 'keycloak')).map(({metadata}) => `pod/${metadata.name}`);
      await kube('scale', 'deployment/keycloak', '--replicas=0');
      await kube('wait', ...keycloak, '--for=delete', '--timeout=90s');
      expect((await answer(DISCOVERY)).status, 'the login without Keycloak').toBe(503);
      expect(await statusesAtEachPod(known), 'the token that both know').toEqual([200, 200]);

      const [replaced, stays] = before;
      await kube('delete', `pod/${replaced.metadata.name}`, '--timeout=90s');
      await kube('rollout', 'status', 'deployment/api', '--timeout=180s');
      const now = await apiPods();
      const fresh = now.find(({metadata}) => !before.some((one) => one.metadata.uid === metadata.uid))!;
      expect(fresh, 'the new API pod').toBeDefined();
      expect(isReady(fresh), 'the new API pod is ready without Keycloak').toBe(true);
      expect((await askPod(fresh, HEALTH)).status).toBe(200);
      expectProblem(await askPod(fresh, QUOTES, known), 503, 'SERVICE_UNAVAILABLE');
      expect((await askPod(stays, QUOTES, known)).status, 'the pod that read the keys before').toBe(200);
      // All of this took longer than a probe of Kubernetes needs to notice something.
      expect(now.map(stateOf)).toContainEqual(stateOf(stays));
    } finally {
      isDone = true;
      await asking;
      await kube('scale', 'deployment/keycloak', '--replicas=1');
      await kube('rollout', 'status', 'deployment/keycloak', '--timeout=180s');
    }
    expect(others, 'answers of the health that are not 200').toEqual([]);

    // The API was there first. The pod that has no keys yet reads them now, and never through the gateway.
    const questions = await questionsForKeys();
    const end = performance.now() + WORKS_AGAIN;
    const tokens = await untilItWorks('a login', end, () => login(url, 'agent-b', all['agent-b']));
    await expect.poll(() => statusesAtEachPod(tokens), {message: 'a new token at each API pod', timeout: WORKS_AGAIN}).toEqual([200, 200]);
    // A line is written after its answer. This request is the last one, so its line comes after all the others.
    expect((await answer(`${OIDC}/certs`)).status).toBe(200);
    await expect.poll(questionsForKeys, {timeout: 30_000}).toBeGreaterThan(questions);
    expect(await questionsForKeys(), 'only the question of this test').toBe(questions + 1);
  });

  /** The one pod of Keycloak that is ready, if its program is not the one with this ID. */
  async function anotherKeycloak(before: string): Promise<KubeObject | undefined> {
    const pods = await podsOf('deployment', 'keycloak');
    const [pod] = pods;
    return pods.length === 1 && isReady(pod) && stateOf(pod).containerID !== before ? pod : undefined;
  }

  /** How many rows each table has that a person fills in. */
  const rows = () => runSql('select (select count(*) from quote), (select count(*) from policy)');

  for (const [how, replace] of [
    ['its pod is deleted', async (pod: KubeObject) => { await kube('delete', `pod/${pod.metadata.name}`, '--timeout=90s'); }],
    // What a release and a rollback do: the pod gets another template.
    ['a release replaces it', async (pod: KubeObject) => {
      await kube('rollout', 'restart', 'deployment/keycloak');
      await kube('rollout', 'status', 'deployment/keycloak', '--timeout=300s');
      await kube('wait', `pod/${pod.metadata.name}`, '--for=delete', '--timeout=90s');
    }],
  ] as const) {
    clusterTest(`E21_AC5 when ${how}, both agents log in and work on both API pods within 2 minutes, and the data is unchanged`, async () => {
      test.setTimeout(10 * MINUTE);
      const all = await passwordsOfAgents();
      const old = await login(url, 'agent-a', all['agent-a']);
      const post = (tokens: Tokens, path: string, body: object) => send('POST', path, {...bearer(tokens), 'Idempotency-Key': randomUUID()}, body);
      const newQuote = async (tokens: Tokens, businessName: string, insuredValue: string): Promise<string> => {
        const {status, body} = await post(tokens, '/api/v1/quotes', {businessName, businessType: 'RESTAURANT', insuredValue, startDate: day(0)});
        expect(status, body).toBe(201);
        return (JSON.parse(body) as {id: string}).id;
      };
      const quoteId = await newQuote(old, 'Kept Bar', '600000.00');
      const issued = await post(old, '/api/v1/policies', {quoteId: await newQuote(old, 'Kept Kitchen', '300000.00')});
      expect(issued.status, issued.body).toBe(201);
      const paths = [`/api/v1/quotes/${quoteId}`, `/api/v1/policies/${(JSON.parse(issued.body) as {id: string}).id}`];
      const readAll = (tokens: Tokens) => Promise.all(paths.map(async (path) => {
        const {status, body} = await answer(path, 10, {headers: bearer(tokens)});
        return {status, body: JSON.parse(body) as unknown};
      }));
      const [data, count] = [await readAll(old), await rows()];
      expect(data).toMatchObject([{status: 200, body: {status: 'PENDING_REVIEW'}}, {status: 200, body: {premiumInForce: '1020.00'}}]);

      const [pod] = await podsOf('deployment', 'keycloak');
      await replace(pod);
      await expect.poll(async () => (await anotherKeycloak(stateOf(pod).containerID)) !== undefined, {message: 'the new Keycloak is ready', timeout: 5 * MINUTE})
        .toBe(true);
      const end = performance.now() + WORKS_AGAIN;

      // Everybody has to log in again: the new one does not know the session.
      const {answer: renewal, tokens: renewed} = await untilItWorks('the login server', end, async () => {
        const one = await renew(url, old);
        expect(one.answer.status).toBeLessThan(500);
        return one;
      });
      expect({status: renewal.status, error: renewal.error, hasTokens: renewed !== undefined}).toEqual({status: 400, error: 'invalid_grant', hasTokens: false});

      const [alba, bruno] = await untilItWorks('a login of both agents that each API pod accepts', end, async () => {
        const both = [await login(url, 'agent-a', all['agent-a']), await login(url, 'agent-b', all['agent-b'])];
        expect(await statusesAtEachPod(...both)).toEqual([200, 200, 200, 200]);
        return both;
      });
      expect(performance.now(), 'the 2 minutes').toBeLessThan(end);
      expect(await readAll(alba), 'the quote and the policy').toEqual(data);
      expect(await rows(), 'the number of quotes and policies').toBe(count);
      // Both work: Bruno approves what Alba creates now.
      const id = await newQuote(alba, 'New Bar', '600000.00');
      const reviewed = await post(bruno, `/api/v1/quotes/${id}/review`, {decision: 'APPROVED', comment: 'Seen on site'});
      expect(reviewed.status, reviewed.body).toBe(200);
      expect(JSON.parse(reviewed.body)).toMatchObject({status: 'READY', createdBy: {name: 'Alba Marsh'}, review: {reviewedBy: {name: 'Bruno Field'}}});
      await expectWorks(60, HEALTH, DISCOVERY);
    });
  }

  clusterTest('E21_AC5 a version of Keycloak that never gets ready does not replace the running one, and sessions and logins go on', async () => {
    const all = await passwordsOfAgents();
    let session = await login(url, 'agent-a', all['agent-a']);
    const [running] = await podsOf('deployment', 'keycloak');
    const goesOn = async (when: string) => {
      const {tokens} = await renew(url, session);
      expect(tokens !== undefined, `the session goes on ${when}`).toBe(true);
      session = tokens!;
      const other = await login(url, 'agent-b', all['agent-b']);
      expect(await statusesAtEachPod(session, other), when).toEqual([200, 200, 200, 200]);
      expect((await podsOf('deployment', 'keycloak')).map(stateOf), when).toContainEqual(stateOf(running));
    };
    const {spec} = await get('deployment', 'keycloak');
    const [{name}] = spec.template.spec.containers as {name: string}[];
    await kube('set', 'image', 'deployment/keycloak', `${name}=northgate-keycloak:does-not-exist`);
    try {
      // The new pod is there and Kubernetes has tried to get its image.
      await expect.poll(async () => (await podsOf('deployment', 'keycloak'))
        .map(({status}) => (status.containerStatuses as {state: {waiting?: {reason: string}}}[] | undefined)?.[0].state.waiting?.reason ?? 'none').sort(byName),
      {timeout: 90_000}).toEqual([expect.stringMatching(/^(ErrImagePull|ImagePullBackOff)$/), 'none']);
      await goesOn('beside a version that never gets ready');
    } finally {
      await kube('rollout', 'undo', 'deployment/keycloak');
      await kube('rollout', 'status', 'deployment/keycloak', '--timeout=300s');
    }
    await expect.poll(async () => (await podsOf('deployment', 'keycloak')).length, {timeout: 60_000}).toBe(1);
    await goesOn('after the rollback');
  });
}
