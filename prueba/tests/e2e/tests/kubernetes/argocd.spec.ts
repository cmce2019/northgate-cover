import {spawn} from 'node:child_process';
import {randomUUID} from 'node:crypto';
import {request as httpsRequest} from 'node:https';
import {join} from 'node:path';
import {expect, test} from '@playwright/test';
import {docker, execute} from '../checkout';
import {useUpTheLimit} from '../errors/many-requests';
import {expectProblem} from '../errors/problem';
import {DISCOVERY} from '../login/login';
import {day} from '../quotes/quotes';
import {ACCESS, ClusterScript, get, isReady, kube, kubectl, list, NAME, NODE, nodeId, podsOf, PORT, URL_OF_CLUSTER} from './cluster';
import {reference, type Version} from './deployed';
import {containersOf, DEPLOY, NAMESPACE, passwordCommand, workloads, type KubeObject} from './manifests';
import {anotherWebConf, asDevelopment, ReleaseServers, type Published} from './release';
import {answer, asAgent, expectBothAgentsWork, expectErrorOfCompose, expectWorks, hasUnfinishedHelm, runSql, send, statusOf} from './requests';

/*
 * environment.sh and Argo CD in a real cluster, with versions that arrive in a branch, as after a release. As cluster.spec.ts it runs only with
 * NORTHGATE_CLUSTER=1, and one test after another: each version is the next one of the same cluster.
 */
const HAS_CLUSTER = process.env['NORTHGATE_CLUSTER'] === '1';
test.describe.configure({mode: 'serial', timeout: 8 * 60_000});
// A trace would keep the password and the token of each request.
test.use({trace: 'off'});

/** By the tag `verify.sh cluster` finds them. */
function clusterTest(title: string, body: () => Promise<void>): void {
  if (HAS_CLUSTER) {
    test(title, {tag: '@cluster'}, body);
  } else {
    test.skip(`${title} (needs NORTHGATE_CLUSTER=1)`, {tag: '@cluster'}, body);
  }
}

const SECOND = 1000;
const MINUTE = 60 * SECOND;
const [CREATE_MINUTES, DELETE_MINUTES] = [15, 3];
const HEALTH = '/api/v1/health';
const LAST_LINE = `Northgate Cover: ${URL_OF_CLUSTER}`;

let script: ClusterScript | undefined;
let servers: ReleaseServers | undefined;
let versions: Record<'one' | 'two' | 'three' | 'four', Version>;
/** Version 2, which the steps of `publish` and `deploy` bring (E28). */
let published: Published;
/** Every image that deployed/dev has named. This cluster follows deployed/prod. */
const ofDevelopment: string[] = [];
/** The commits of deployed/prod. */
let [commitOfOne, commitOfFour] = ['', ''];
let killed: {node: string | undefined; passwords: string};
let first: {code: number; stdout: string; output: string};
/** Never given to `expect`, which would show it. */
let secret = '';
let policyId = '';
/** What the API answers about the policy, before any other version. */
let policy: unknown;

type Application = {
  metadata: {name: string; annotations?: Record<string, string>}; operation?: object;
  status?: {
    sync: {status: string; revision?: string}; health: {status: string}; conditions?: {type: string; message: string}[];
    operationState?: {
      phase: string; message: string; startedAt: string; retryCount?: number;
      syncResult?: {resources?: {kind: string; name: string; status?: string; hookPhase?: string; message: string}[]};
    };
  };
};

const inArgo = async (...args: string[]): Promise<string> => {
  const {code, stdout, output} = await kubectl('--namespace', 'argocd', ...args);
  expect(code, output).toBe(0);
  return stdout.trim();
};
const application = async (name = 'northgate'): Promise<Application> => JSON.parse(await inArgo('get', 'application', name, '--output', 'json')) as Application;
/** Also while the node starts, when nothing answers. */
const applicationNow = (): Promise<Application | undefined> => application().catch(() => undefined);

/** During a try the revision is already the new one, so it counts only together with the other two. */
const isAt = (commit: string) => (one?: Application): boolean =>
  one?.status?.sync.revision === commit && one.status.sync.status === 'Synced' && one.status.health.status === 'Healthy' && one.operation === undefined;
const hasGivenUp = (one?: Application): boolean =>
  one !== undefined && one.operation === undefined && ['Failed', 'Error'].includes(one.status?.operationState?.phase ?? '');

async function until(what: string, milliseconds: number, isTrue: (one?: Application) => boolean): Promise<Application> {
  const end = performance.now() + milliseconds;
  let last = await applicationNow();
  while (!isTrue(last)) {
    expect(performance.now(), `${what} in ${milliseconds / SECOND} s. Argo CD: ${JSON.stringify(last?.status)}`).toBeLessThan(end);
    await new Promise((done) => setTimeout(done, SECOND));
    last = await applicationNow();
  }
  return last!;
}

/** Without the pause until Argo CD asks Git again. Not where a test measures the time. */
const lookAtGit = () => inArgo('annotate', 'application', 'northgate', 'argocd.argoproj.io/refresh=hard', '--overwrite');

const WORKLOADS = {'northgate-api': 'api', 'northgate-keycloak': 'keycloak', 'northgate-web': 'web'} as const;

/** Every pod of our three images that is there, also one that is ending, with its image. */
async function running(): Promise<string[]> {
  const pods = await list('pods', '--selector', `app.kubernetes.io/name in (${Object.values(WORKLOADS).join(',')})`);
  return pods.map(({metadata, spec, status}) => `${metadata.labels?.['app.kubernetes.io/name']} ${containersOf(spec)[0].image} \
${isReady({metadata, spec, status} as KubeObject) ? 'ready' : `not ready ${status.containerStatuses?.[0]?.imageID ?? ''}`}`).sort();
}
const expected = (version: Version, apis = 2): string[] => Object.entries(WORKLOADS)
  .flatMap(([name, workload]) => Array.from({length: workload === 'api' ? apis : 1}, () => `${workload} ${reference(version[name as keyof Version])} ready`))
  .sort();

/** Until only the images of this version run. The old Keycloak needs some moments to stop, after Argo CD says that all is healthy. */
async function expectRuns(version: Version, milliseconds: number, apis = 2): Promise<void> {
  await expect.poll(running, {message: 'the pods of the version', timeout: Math.max(milliseconds, SECOND), intervals: [SECOND]}).toEqual(expected(version, apis));
}

/** Asks once a second from before `body` until after it. */
async function whileItAnswers(body: () => Promise<void>): Promise<void> {
  const others: string[] = [];
  let [count, isDone] = [0, false];
  await expectWorks(60, HEALTH);
  const asking = (async () => {
    while (!isDone) {
      const next = new Promise((done) => setTimeout(done, SECOND));
      const status = await statusOf(HEALTH, 10);
      count += 1;
      others.push(...(status === 200 ? [] : [`${new Date().toISOString()} ${status}`]));
      await next;
    }
  })();
  const started = performance.now();
  try {
    await body();
  } finally {
    isDone = true;
    await asking;
  }
  expect(others, `answers that are not 200, of ${count}`).toEqual([]);
  expect(count, 'requests, one each second').toBeGreaterThan((performance.now() - started) / SECOND * 0.8);
}

/** The pods and their containers, so also a pod that started again counts as another one. */
const instances = async (...workloads: string[]): Promise<string[]> =>
  (await Promise.all(workloads.map((name) => podsOf('deployment', name)))).flat()
    .map(({metadata, status}) => `${metadata.uid} ${status.containerStatuses[0].containerID}`).sort();

async function readPolicy(): Promise<unknown> {
  // A new Keycloak has ended the sessions from before.
  const {status, body} = await send('GET', `/api/v1/policies/${policyId}`, await asAgent());
  expect(status, body).toBe(200);
  return JSON.parse(body);
}

const passwordsNow = async (): Promise<string> => JSON.stringify((await get('secret', 'northgate-passwords')).data);

async function create(): Promise<{code: number; stdout: string; output: string}> {
  return script!.run('create', CREATE_MINUTES);
}

test.beforeAll(async () => {
  // With the images of the checkout, which another test may have built already.
  test.setTimeout((CREATE_MINUTES * 2 + 10) * MINUTE);
  servers = new ReleaseServers();
  script = await ClusterScript.prepare(`${DEPLOY}/environment.sh`, ['prod', '--cluster', NAME, '--repository', servers.address]);
  await script.interrupt('create', 'SIGKILL', CREATE_MINUTES, 'Helm installs Argo CD', () => hasUnfinishedHelm('argocd'));
  expect(await hasUnfinishedHelm('argocd'), 'Helm did not end before it was killed').toBe(true);
  killed = {node: await nodeId(), passwords: await passwordsNow()};

  await servers.start();
  const one = await servers.checkout();
  published = await servers.publishAsCI(await servers.others('2', await servers.api('2', one, {
    // Earlier than the last one of the checkout, as after stories that were built side by side.
    migration: {file: 'V202612100000__test_of_version_two.sql', sql: 'CREATE TABLE of_version_two (id int);'},
  })));
  const three = await servers.api('3', one, {
    // The job works. The API listens at a port that no probe asks.
    settings: {SERVER_PORT: '8099'}, migration: {file: 'V209901010000__test_of_version_three.sql', sql: 'CREATE TABLE of_version_three (id int);'},
  });
  const four = await servers.api('4', one, {
    migration: {file: 'V209901020000__test_of_version_four.sql', sql: 'ALTER TABLE rows_of_the_test ADD CONSTRAINT only_positive CHECK (id > 0);'},
  });
  versions = {one, two: published.version, three, four};
  ofDevelopment.push(...await servers.publishDevelopment('Development 1'));
  commitOfOne = await servers.publish('Version 1', one);
  first = await create();
  expect(first.code, first.output).toBe(0);
});

test.afterAll(async () => {
  test.setTimeout((DELETE_MINUTES + 3) * MINUTE);
  try {
    await script?.cleanUp();
  } finally {
    await servers?.delete();
  }
});

clusterTest('E09_AC1 E09_AC8 create finishes after a kill while Helm installed Argo CD, and the version of the branch answers', async () => {
  expect(first.stdout.trim().split('\n').at(-1)).toBe(LAST_LINE);
  expect(await nodeId(), 'the same cluster').toBe(killed.node);
  secret = await passwordsNow();
  expect(secret === killed.passwords, 'the same passwords').toBe(true);
  expect(isAt(commitOfOne)(await application())).toBe(true);
  await expectRuns(versions.one, 30 * SECOND);

  const page = await answer('/');
  expect(page.status).toBe(200);
  expect(page.body).toContain('<app-root');
  expect((JSON.parse((await answer(DISCOVERY)).body) as {issuer: string}).issuer).toBe(`${URL_OF_CLUSTER}/auth/realms/northgate`);

  // A policy with two movements, whose answers have to stay the same until the end of this file.
  const agent = await asAgent();
  const post = async (path: string, body: object, headers: Record<string, string> = {}) =>
    send('POST', path, {...agent, 'Idempotency-Key': randomUUID(), ...headers}, body);
  const quote = await post('/api/v1/quotes', {businessName: 'Release Shop', businessType: 'RETAIL_SHOP', insuredValue: '300000.00', startDate: day(0)});
  expect(quote.status, quote.body).toBe(201);
  const issued = await post('/api/v1/policies', {quoteId: (JSON.parse(quote.body) as {id: string}).id});
  expect(issued.status, issued.body).toBe(201);
  policyId = (JSON.parse(issued.body) as {id: string}).id;
  const endorsed = await post(`/api/v1/policies/${policyId}/endorsements`, {insuredValue: '600000.00', effectiveDate: day(30), reason: 'New stock'},
    {'If-Match': String(issued.headers['etag'])});
  expect(endorsed.status, endorsed.body).toBe(200);
  policy = await readPolicy();
  expect(policy).toMatchObject({
    premiumInForce: '630.00', versions: [{annualPremium: '630.00'}, {annualPremium: '1386.00'}], movements: [{type: 'ISSUE'}, {type: 'ENDORSEMENT'}],
  });
});

clusterTest('E09_AC1 the errors of the gateway are the ones of E06_AC4', async () => {
  const agent = await asAgent();
  const post = (bytes: number) => answer(HEALTH, 10, {
    method: 'POST', body: 'a'.repeat(bytes), headers: {...agent, 'Content-Type': 'application/json', 'Content-Length': String(bytes)},
  });
  expectErrorOfCompose(await post(64 * 1024 + 1), 400, 'MALFORMED_REQUEST');
  expectProblem(await post(64 * 1024), 405, 'METHOD_NOT_ALLOWED');
  const long = {Host: `localhost:${PORT}`, 'X-Large': 'a'.repeat(60_000)};
  expectErrorOfCompose(await answer(HEALTH, 10, {headers: long}), 400, 'MALFORMED_REQUEST');
  expectErrorOfCompose(await answer(HEALTH, 10, {method: 'TRACE'}), 405, 'METHOD_NOT_ALLOWED');
  for (const path of ['/api', '/auth/admin/']) {
    expectErrorOfCompose(await answer(path), 404, 'NOT_FOUND');
  }
  const limited = (await useUpTheLimit(URL_OF_CLUSTER, '/api/v1')).filter(({status}) => status === 429);
  expect(limited.length).toBeGreaterThan(0);
  limited.forEach((one) => expectErrorOfCompose(one, 429, 'RATE_LIMITED'));
});

clusterTest('E09_AC7 a project that follows our repository cannot make a Secret, another Application or anything outside northgate', async () => {
  const object = (kind: string, name: string, more = '') =>
    `apiVersion: ${kind === 'Application' ? 'argoproj.io/v1alpha1' : 'v1'}\nkind: ${kind}\nmetadata:\n  name: ${name}\n${more}`;
  const other = `spec:\n  project: default\n  destination: {server: "https://kubernetes.default.svc"}\n  source: {repoURL: "${servers!.address}", path: ., targetRevision: main}\n`;
  await servers!.publishFiles('test', {
    'allowed/one.yaml': object('ConfigMap', 'allowed-by-the-project'),
    'secret/one.yaml': object('Secret', 'forbidden'),
    'application/one.yaml': object('Application', 'forbidden', `  namespace: argocd\n${other}`),
    'elsewhere/one.yaml': object('ConfigMap', 'forbidden', '  namespace: default\n'),
    'cluster/one.yaml': object('Namespace', 'forbidden'),
  });
  const cases = {allowed: 'allowed', secret: 'secret', application: 'application', elsewhere: 'elsewhere', cluster: 'cluster', repository: 'allowed'};
  const names = Object.keys(cases).map((name) => `test-${name}`);
  const file = Object.entries(cases).map(([name, path]) => `apiVersion: argoproj.io/v1alpha1
kind: Application
metadata: {name: test-${name}, namespace: argocd}
spec:
  project: northgate
  source: {repoURL: "${name === 'repository' ? 'http://another.example/repository.git' : servers!.address}", targetRevision: test, path: ${path}}
  destination: {server: "https://kubernetes.default.svc", namespace: ${NAMESPACE}}
  syncPolicy: {automated: {}}
`).join('---\n');
  try {
    await inInput(file);
    // The same steps work for what is allowed, so nothing but the project refuses the others.
    await expect.poll(async () => (await kubectl('--namespace', NAMESPACE, 'get', 'configmap', 'allowed-by-the-project')).code, {timeout: 2 * MINUTE}).toBe(0);
    for (const name of names.slice(1)) {
      await expect.poll(async () => JSON.stringify((await application(name)).status ?? {}), {message: `the reason of ${name}`, timeout: MINUTE})
        .toMatch(/not permitted/);
    }
    for (const [namespace, what] of [
      [NAMESPACE, 'secret/forbidden'], ['argocd', 'application/forbidden'], ['default', 'configmap/forbidden'], ['default', 'namespace/forbidden'],
    ]) {
      const {code, output} = await kubectl('--namespace', namespace, 'get', what);
      expect([what, code, output]).toEqual([what, 1, expect.stringContaining('NotFound')]);
    }
  } finally {
    await kubectl('--namespace', 'argocd', 'delete', 'application', '--ignore-not-found', ...names);
    await kubectl('--namespace', NAMESPACE, 'delete', 'configmap', 'allowed-by-the-project', '--ignore-not-found');
  }
});

function inInput(text: string): Promise<void> {
  return new Promise((done, fail) => {
    const child = spawn('kubectl', ['--kubeconfig', ACCESS, '--context', `kind-${NAME}`, 'apply', '--filename', '-'], {stdio: ['pipe', 'ignore', 'pipe']});
    let errors = '';
    child.stderr.on('data', (part: Buffer) => { errors += part; });
    child.on('error', fail);
    child.on('close', (code) => (code === 0 ? done() : fail(new Error(errors))));
    child.stdin.end(text);
  });
}

clusterTest('E09_AC7 Argo CD has four parts with digests, and its page opens only with kubectl port-forward', async () => {
  const pods = (JSON.parse(await inArgo('get', 'pods', '--output', 'json')) as {items: KubeObject[]}).items;
  const parts = pods.filter(({status}) => status.phase === 'Running').map(({metadata}) => metadata.labels?.['app.kubernetes.io/name']).sort();
  expect(parts).toEqual(['argocd-application-controller', 'argocd-redis', 'argocd-repo-server', 'argocd-server']);
  const images = pods.flatMap(({spec}) => containersOf(spec).map(({image}) => image));
  expect(images.length).toBeGreaterThanOrEqual(4);
  expect(images.filter((image) => !/^(quay|docker)\.io\/\S+@sha256:[0-9a-f]{64}$/.test(image))).toEqual([]);
  const services = (JSON.parse(await inArgo('get', 'services', '--output', 'json')) as {items: KubeObject[]}).items;
  expect(services.map(({spec}) => spec.type).filter((type) => type !== 'ClusterIP')).toEqual([]);
  expect((await docker('port', NODE)).split('\n').filter((line) => !line.startsWith('6443/')).length, 'ports of the node').toBe(1);

  const place = ['--kubeconfig', ACCESS, '--context', `kind-${NAME}`, '--namespace', 'argocd'];
  const forward = spawn('kubectl', [...place, 'port-forward', 'service/argocd-server', ':443'], {stdio: ['ignore', 'pipe', 'ignore']});
  try {
    const port = await new Promise<number>((done, fail) => {
      forward.stdout.on('data', (text: Buffer) => {
        const found = /127\.0\.0\.1:(\d+)/.exec(String(text));
        if (found) done(Number(found[1]));
      });
      forward.on('close', (code) => fail(new Error(`port-forward ended with ${code}`)));
    });
    // Its certificate is one that it made itself.
    const status = await new Promise<number>((done, fail) => {
      httpsRequest({host: '127.0.0.1', port, path: '/', rejectUnauthorized: false, timeout: 20 * SECOND}, (response) => {
        response.resume();
        done(response.statusCode ?? 0);
      }).on('error', fail).end();
    });
    expect(status).toBe(200);
  } finally {
    forward.kill();
  }

  // Only what is compared may be in a message, so neither the password nor the output is.
  const command = passwordCommand().replaceAll('northgate-prod', 'northgate');
  const {code, isOneWord} = await execute('/bin/bash', ['-c', command], {cwd: join(DEPLOY, '..'), env: {...process.env, KUBECONFIG: '/dev/null'}})
    .then(({code, stdout}) => ({code, isOneWord: /^[^\s=]+\n?$/.test(stdout)}), () => ({code: -1, isOneWord: false}));
  expect({code, isOneWord}, 'the command of the README for the password').toEqual({code: 0, isOneWord: true});
});

clusterTest('E09_AC2 a version with other images runs within 5 minutes, with exactly its digests, and every request gets 200', async () => {
  // Nothing had changed for 3 minutes, so Argo CD had nothing to do: no difference comes back for ever. Its second operation starts by itself at once.
  const quiet = Date.parse((await application()).status!.operationState!.startedAt) + 3 * MINUTE;
  await new Promise((done) => setTimeout(done, Math.max(0, quiet - Date.now())));
  const now = await application();
  expect(Date.parse(now.status!.operationState!.startedAt) + 3 * MINUTE).toBe(quiet);
  expect(isAt(commitOfOne)(now)).toBe(true);

  await whileItAnswers(async () => {
    const started = performance.now();
    const commit = await servers!.deployAsCI(published);
    await until('version 2', 5 * MINUTE, isAt(commit));
    await expectRuns(versions.two, 5 * MINUTE - (performance.now() - started));
  });
  expect(await runSql("select to_regclass('of_version_two')")).toBe('of_version_two');
  expect(await readPolicy()).toEqual(policy);
});

clusterTest('E28_AC2 E28_AC1 the pods and the job have the digests that publish gave, and in the node they are the images that were tested', async () => {
  const image = (await get('job', 'migrations')).spec.template.spec.containers[0].image as string;
  // The digests and nothing else came from the outputs of the job.
  expect([...await running(), `job ${image}`]).toEqual([...expected(published.version), `job ${published.outputs.api}`]);
  for (const [name, {newName, digest}] of Object.entries(published.version)) {
    const {status} = JSON.parse(await docker('exec', NODE, 'crictl', 'inspecti', '--output', 'json', `${newName}@${digest}`)) as {status: {id: string}};
    expect(status.id, name).toBe(published.imageIds[name]);
  }
});

/** The images of every pod, and of what makes them. A Deployment keeps the ReplicaSets of its last ten versions. */
async function imagesEver(): Promise<string[]> {
  const objects = (await Promise.all(['pods', 'jobs', 'replicasets', 'statefulsets'].map((kind) => list(kind)))).flat();
  return workloads(objects).flatMap(({pod}) => containersOf(pod).map(({image}) => image));
}

/** What Argo CD brought, its last ten versions. */
const revisionsEver = async (): Promise<string[]> =>
  ((await application()) as {status?: {history?: {revision: string}[]}}).status?.history?.map(({revision}) => revision) ?? [];

clusterTest('E22_AC3 a new version in deployed/dev changes nothing in a cluster that follows deployed/prod, and no pod ever has one of its images', async () => {
  const [before, pods] = [await application(), await instances('api', 'web', 'keycloak')];
  ofDevelopment.push(...await servers!.publishDevelopment('Development 2'));
  // Argo CD removes the annotation after it has looked at Git, and would start the operation at once.
  await lookAtGit();
  const now = await until('Argo CD has looked at Git', MINUTE, (one) => one !== undefined && one.metadata.annotations?.['argocd.argoproj.io/refresh'] === undefined);
  expect(isAt(before.status!.sync.revision!)(now)).toBe(true);
  expect(now.status!.operationState!.startedAt).toBe(before.status!.operationState!.startedAt);
  expect(await instances('api', 'web', 'keycloak')).toEqual(pods);
  const images = await imagesEver();
  expect(images).toContain(reference(versions.two['northgate-api']));
  expect(images.filter((image) => ofDevelopment.includes(image))).toEqual([]);
});

/** The version of the checkout again, as "Roll back" does it. */
async function rollBack(minutes: number): Promise<void> {
  const started = performance.now();
  const commit = await servers!.rollBack(commitOfOne);
  await until('the version before', minutes * MINUTE, isAt(commit));
  await expectRuns(versions.one, minutes * MINUTE - (performance.now() - started));
}

clusterTest('E09_AC3 after a rollback the digests from before run within 5 minutes, also with an earlier migration of the version, and the data is the same', async () => {
  await whileItAnswers(() => rollBack(5));
  // A migration is never undone.
  expect(await runSql("select to_regclass('of_version_two')")).toBe('of_version_two');
  expect(await readPolicy()).toEqual(policy);
});

clusterTest('E09_AC4 E09_AC3 a version whose API never gets ready changes nothing for the users, and a rollback brings a healthy state', async () => {
  test.setTimeout(20 * MINUTE);
  const before = await instances('api', 'web', 'keycloak');
  await whileItAnswers(async () => {
    // The 5 minutes of extras/deploy/base are a test of the files.
    await servers!.publish('Version 3', versions.three, {more: `patches:
  - patch: |
      apiVersion: apps/v1
      kind: Deployment
      metadata: {name: api, namespace: ${NAMESPACE}}
      spec: {progressDeadlineSeconds: 60}
`});
    await lookAtGit();
    await until('Degraded', 5 * MINUTE, (one) => one?.status?.health.status === 'Degraded');
    // The new pod is there and waits. All the others are the ones from before.
    const [now, api] = [await instances('api', 'web', 'keycloak'), await podsOf('deployment', 'api')];
    expect(before.filter((one) => !now.includes(one))).toEqual([]);
    expect(api.filter((pod) => !isReady(pod)).map(({spec}) => containersOf(spec)[0].image)).toEqual([reference(versions.three['northgate-api'])]);
    expect(await runSql("select to_regclass('of_version_three')")).toBe('of_version_three');
    // Argo CD is still trying.
    await rollBack(10);
  });
  expect(await instances('api', 'web', 'keycloak')).toEqual(before);
  expect(await readPolicy()).toEqual(policy);
});

const mapsOfWeb = async (): Promise<string[]> => (await list('configmaps')).map(({metadata}) => metadata.name).filter((name) => name.startsWith('web-')).sort();

/** Until Argo CD has begun with version 4: before that it still shows the tries and the failure of an earlier operation. */
async function publishFour(): Promise<void> {
  const before = (await application()).status!.operationState!.startedAt;
  commitOfFour = await servers!.publish('Version 4', versions.four, {change: anotherWebConf});
  await lookAtGit();
  await until('Argo CD begins with version 4', MINUTE, (one) => one?.status?.sync.revision === commitOfFour && one.status.operationState!.startedAt !== before);
}

clusterTest('E09_AC4 after a migration that fails Nginx starts again with its old configuration, and a rollback works while Argo CD is still trying', async () => {
  test.setTimeout(20 * MINUTE);
  await runSql('CREATE TABLE rows_of_the_test (id int); INSERT INTO rows_of_the_test VALUES (-1)');
  const [others, [old]] = [await instances('api', 'keycloak'), await mapsOfWeb()];
  await whileItAnswers(async () => {
    await publishFour();
    await until('the first try has failed', 5 * MINUTE, (one) => (one?.status?.operationState?.retryCount ?? 0) >= 1);
    expect(await mapsOfWeb()).toHaveLength(2);
    const [pod] = await podsOf('deployment', 'web');
    await kube('delete', 'pod', pod.metadata.name);
    await expect.poll(async () => (await podsOf('deployment', 'web')).filter(isReady).length, {timeout: MINUTE}).toBe(1);
    const [again] = await podsOf('deployment', 'web');
    expect(JSON.stringify(again.spec.volumes)).toContain(old);
    expect((await answer('/')).body).toContain('<app-root');
    await rollBack(10);
  });
  expect(await instances('api', 'keycloak')).toEqual(others);
  expect(await mapsOfWeb()).toEqual([old]);
  expect(await readPolicy()).toEqual(policy);
});

clusterTest('E09_AC1 E09_AC8 a second create after a rollback keeps everything, and starts nothing in Argo CD', async () => {
  test.setTimeout((CREATE_MINUTES + 2) * MINUTE);
  const [node, pods, {status}] = [await nodeId(), await instances('api', 'web', 'keycloak'), await application()];
  const again = await create();
  expect(again.code, again.output).toBe(0);
  expect(again.stdout.trim().split('\n').at(-1)).toBe(LAST_LINE);
  expect(await nodeId()).toBe(node);
  expect(await instances('api', 'web', 'keycloak')).toEqual(pods);
  expect((await application()).status!.operationState!.startedAt).toBe(status!.operationState!.startedAt);
  expect(await passwordsNow() === secret, 'the same passwords').toBe(true);
  expect(await readPolicy()).toEqual(policy);
});

clusterTest('E09_AC4 E09_AC8 after Argo CD gave up create names the job, and with the data corrected the same command brings the version', async () => {
  test.setTimeout((CREATE_MINUTES * 2 + 10) * MINUTE);
  const before = await instances('api', 'web', 'keycloak');
  await whileItAnswers(async () => {
    await publishFour();
    const {status} = await until('Argo CD gives up', 6 * MINUTE, hasGivenUp);
    expect(status!.operationState!.phase).toBe('Failed');
    const failed = await create();
    expect(failed.code, failed.output).not.toBe(0);
    expect(failed.stdout).not.toContain('Northgate Cover:');
    expect(failed.output.split('\n').filter((line) => /\bJob\b.*\bmigrations\b/.test(line)), failed.output).not.toEqual([]);
    expect(await instances('api', 'web', 'keycloak')).toEqual(before);
  });

  await runSql('DELETE FROM rows_of_the_test');
  // Argo CD corrects nothing after it gave up. The new operation starts the database again and waits for it, before the migrations.
  await kube('scale', 'statefulset/db', '--replicas=0');
  await kube('wait', 'pod/db-0', '--for=delete', '--timeout=90s');
  const works = await create();
  expect(works.code, works.output).toBe(0);
  // `create` ends when all is synced and healthy. Argo CD can still try to remove the old configuration of Nginx once more.
  await until('version 4', 3 * MINUTE, isAt(commitOfFour));
  await expectRuns(versions.four, MINUTE);
  expect(await runSql("select count(*) from pg_constraint where conname = 'only_positive'")).toBe('1');
  expect(await passwordsNow() === secret, 'the same passwords').toBe(true);
  expect(await readPolicy()).toEqual(policy);
});

clusterTest('E09_AC5 Argo CD corrects two manual changes, each one within a minute', async () => {
  const replicas = async () => (await get('deployment', 'api')).spec.replicas as number;
  await kube('scale', 'deployment/api', '--replicas=0');
  await expect.poll(replicas, {message: 'the instances of the API', timeout: MINUTE, intervals: [500]}).toBe(2);
  const {metadata: {uid}} = await get('service', 'web');
  await kube('delete', 'service', 'web');
  await expect.poll(async () => {
    const {code, stdout} = await kubectl('--namespace', NAMESPACE, 'get', 'service', 'web', '--output', 'jsonpath={.metadata.uid}');
    return code === 0 && stdout !== '' && stdout !== uid;
  }, {message: 'the Service of the page', timeout: MINUTE, intervals: [500]}).toBe(true);
  await expectWorks(120, HEALTH, '/');
});

clusterTest('E09_AC5 E21_AC5 after the node starts again the application answers by itself, both agents log in within 2 minutes, and the data is the same', async () => {
  test.setTimeout(12 * MINUTE);
  await docker('restart', NODE);
  await expectWorks(5 * 60, HEALTH, '/', DISCOVERY);
  // Keycloak has other keys now, and each API pod reads them by itself. Nobody runs `create`.
  await expect(expectBothAgentsWork).toPass({timeout: 2 * MINUTE, intervals: [SECOND]});
  expect(await readPolicy()).toEqual(policy);
  await until('healthy again', 3 * MINUTE, isAt(commitOfFour));
});

clusterTest('E22_AC2 E22_AC4 with the overlay of development a version runs with one API and exactly its digests, and every request gets 200', async () => {
  test.setTimeout(12 * MINUTE);
  await whileItAnswers(async () => {
    // First the same images with one instance less. So the next version replaces the only instance, as each merge does in development.
    const one = await servers!.publish('Development, version 4', versions.four, {change: (deploy) => { anotherWebConf(deploy); asDevelopment(deploy); }});
    await lookAtGit();
    await until('one instance', 5 * MINUTE, isAt(one));
    await expectRuns(versions.four, MINUTE, 1);
    const next = await servers!.publish('Development, version 2', versions.two, {change: (deploy) => { anotherWebConf(deploy); asDevelopment(deploy); }});
    await lookAtGit();
    await until('the next version', 5 * MINUTE, isAt(next));
    await expectRuns(versions.two, MINUTE, 1);
  });
  expect(await readPolicy()).toEqual(policy);
  // From the start until now. What only started, and never got ready, is in the first list.
  expect((await imagesEver()).filter((image) => ofDevelopment.includes(image))).toEqual([]);
  const [revisions, commits] = [await revisionsEver(), await servers!.history('deployed/prod')];
  expect(revisions.length).toBeGreaterThan(1);
  expect(revisions.filter((revision) => !commits.includes(revision))).toEqual([]);
});

clusterTest('E09_AC5 when the database is no longer in Git its volume stays, and with it in Git again the data is there', async () => {
  test.setTimeout(20 * MINUTE);
  const volume = async () => (await list('persistentvolumeclaims')).map(({metadata, spec}) => `${metadata.name} ${metadata.uid} ${spec.volumeName}`);
  const before = await volume();
  expect(before).toHaveLength(1);
  const without = await servers!.publish('Without the database', versions.four, {change: anotherWebConf, more: `patches:
  - patch: |
      apiVersion: apps/v1
      kind: StatefulSet
      metadata: {name: db, namespace: ${NAMESPACE}}
      $patch: delete
`});
  await lookAtGit();
  // The API has no database now, so the application does not get healthy.
  await expect.poll(async () => (await list('statefulsets')).length, {message: 'the StatefulSet is gone', timeout: 6 * MINUTE, intervals: [SECOND]}).toBe(0);
  expect((await application()).status!.sync.revision).toBe(without);
  expect(await volume()).toEqual(before);

  const again = await servers!.publish('With the database', versions.four, {change: anotherWebConf});
  await lookAtGit();
  await until('the database is back', 10 * MINUTE, isAt(again));
  await expectWorks(120, HEALTH);
  expect(await volume()).toEqual(before);
  expect(await readPolicy()).toEqual(policy);
});

clusterTest('E09_AC1 delete leaves no cluster', async () => {
  const deleted = await script!.run('delete', DELETE_MINUTES);
  expect(deleted.code, deleted.output).toBe(0);
  expect(await nodeId()).toBeUndefined();
});
