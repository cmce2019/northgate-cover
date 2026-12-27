import {lookup} from 'node:dns/promises';
import {randomUUID} from 'node:crypto';
import {existsSync, statSync} from 'node:fs';
import {join} from 'node:path';
import {expect, test} from '@playwright/test';
import {docker, dockerLines, execute, ownSlot} from '../checkout';
import {answersOf, BURST, useUpTheLimit, type HttpRequest} from '../errors/many-requests';
import {expectProblem, type Answer} from '../errors/problem';
import {DISCOVERY, login, OIDC} from '../login/login';
import {day} from '../quotes/quotes';
import {
  ACCESS, apply, ClusterScript, controlPod, forgetFiles, gatewayPod, get, imagesOf, isReady, kube, kubectl, list, localFiles, NAME, NODE, nodeId, passwords, podsOf, PORT, SCRIPT,
  URL_OF_CLUSTER,
} from './cluster';
import {WebServer} from './other-program';
import {
  containersOf, errorsOfCompose, EXTENSIONS, GATEWAY_TAGS, gitCheckout, JWK_SET_URI, LOGIN_CLOSED, LOGIN_CLOSED_WITH_EXTENSION, LOGIN_OPEN,
  missingSettings, NAMESPACE, OWN_IMAGES, ROOT, type KubeObject,
} from './manifests';

/*
 * The application in a real cluster, which this file creates and deletes. It needs about 2.3 GiB and some minutes, so it runs only
 * with NORTHGATE_CLUSTER=1. Without it each test is in the list of results as skipped, with the reason in its name.
 * One after another: they stop and freeze parts of the only cluster.
 */
const HAS_CLUSTER = process.env['NORTHGATE_CLUSTER'] === '1';
test.describe.configure({mode: 'serial', timeout: 5 * 60_000});
// A trace would keep the password and the token of each request.
test.use({trace: 'off'});

function clusterTest(title: string, body: () => Promise<void>): void {
  if (HAS_CLUSTER) {
    test(title, body);
  } else {
    test.skip(`${title} (needs NORTHGATE_CLUSTER=1)`, body);
  }
}

const [CREATE_MINUTES, DELETE_MINUTES] = [15, 3];
const LAST_LINE = `Northgate Cover: ${URL_OF_CLUSTER}`;
/** What a person searches or sends. It must not be in a log of the gateway. */
const MARKER = `marker-${randomUUID()}`;

/** What a create that does not finish says at its end. */
const HOW_TO_GO_ON = `create did not finish. Correct the reason above and run it again: it goes on and keeps the data. If it fails again in the same way: \
deploy/cluster.sh delete ${NAME}, and then create. That deletes the data.`;
const HOW_TO_DELETE = `delete did not finish. Correct the reason above and run it again: deploy/cluster.sh delete ${NAME}`;
const ID_FILE = join(ROOT, '.local', `kind-${NAME}.id`);

let script: ClusterScript | undefined;
/** Two times `create` did not end, and each time the next one had to go on from there. */
let interrupted: {code: number; output: string; node: string | undefined; mounts: string[]; hasTrace: boolean}[];
let first: {code: number; stdout: string; output: string};
let firstAnswer: Answer;
/** Read when the cluster is new, before a test changes something. */
let atTheStart: {job: KubeObject; database: KubeObject; api: KubeObject[]};
let quote: {id: string; businessName: string};

const the = (): ClusterScript => {
  expect(script, 'the cluster').toBeDefined();
  return script!;
};

test.beforeAll(async () => {
  // The first two are stopped after about a minute. A machine that downloads the image of the node needs more.
  test.setTimeout((CREATE_MINUTES * 2 + 2) * 60_000);
  script = await ClusterScript.prepare();
  interrupted = [];
  for (const [signal, state, isThere] of [
    ['SIGINT', 'kind prepares the node', async () => the().hasCreatedNode() && the().calls().some(({program, args}) => program === 'docker' && args.includes('kubeadm'))],
    ['SIGKILL', 'helm installs the gateway', hasUnfinishedHelm],
  ] as const) {
    const {code, output} = await script.interrupt('create', signal, CREATE_MINUTES / 2, state, isThere);
    interrupted.push({code, output, node: await nodeId(), mounts: await mountsOfNode(), hasTrace: existsSync(ID_FILE)});
  }
  expect(await hasUnfinishedHelm(), 'helm did not end before it was killed').toBe(true);
  first = await script.run('create', CREATE_MINUTES);
  expect(first.code, first.output).toBe(0);
  // At once and only one time: `create` ends when the first request works.
  firstAnswer = await answer('/api/v1/health');
  atTheStart = {job: await get('job', 'migrations'), database: (await podsOf('statefulset', 'db'))[0], api: await podsOf('deployment', 'api')};
});

test.afterAll(async () => {
  test.setTimeout((DELETE_MINUTES + 2) * 60_000);
  await script?.cleanUp();
});

/** Where the node has something of this machine. One of them says which checkout made it. */
const mountsOfNode = (): Promise<string[]> => dockerLines('inspect', '--format', '{{range .Mounts}}{{println .Destination}}{{end}}', NODE);

/** The Secret by which Helm knows its try. While it is there, Helm refuses every other one. */
async function hasUnfinishedHelm(): Promise<boolean> {
  const {code, stdout} = await kubectl('--namespace', 'nginx-gateway', 'get', 'secret', '--selector', 'owner=helm,status=pending-install', '--output', 'name');
  return code === 0 && stdout.trim() !== '';
}

async function answer(path: string, seconds = 10, request: Partial<HttpRequest> = {}): Promise<Answer> {
  const time = new Promise<never>((_, fail) => {
    setTimeout(() => fail(new Error(`${request.method ?? 'GET'} ${path}: no answer in ${seconds} s`)), seconds * 1000).unref();
  });
  return (await Promise.race([answersOf(URL_OF_CLUSTER, [{method: 'GET', path, ...request}]), time]))[0];
}

/** Every address of the API needs a token, except the health. */
async function asAgent(): Promise<Record<string, string>> {
  const {access} = await login(URL_OF_CLUSTER, 'agent-a', (await passwords())['AGENT_A_PASSWORD']);
  return {Authorization: `Bearer ${access}`};
}

/** A JSON request. The body of a failure is only shown when it is an answer of the API. */
async function send(method: string, path: string, headers: Record<string, string>, body?: object, seconds = 10): Promise<Answer> {
  const text = body === undefined ? undefined : JSON.stringify(body);
  return answer(path, seconds, {method, body: text, headers: {
    ...headers, ...(text === undefined ? {} : {'Content-Type': 'application/json', 'Content-Length': String(Buffer.byteLength(text))}),
  }});
}

/** The answer has the texts that Nginx has with Compose, and an ID of the gateway in the body and the header. */
function expectErrorOfCompose(found: Answer, status: number, code: string): void {
  expectProblem(found, status, code);
  const {correlationId, ...body} = JSON.parse(found.body) as Record<string, unknown>;
  const {correlationId: _, ...expected} = errorsOfCompose().find((error) => error.body['code'] === code)!.body;
  expect(body).toEqual(expected);
  expect(correlationId).toBe(found.headers['x-correlation-id']);
}

const statusOf = (path: string, seconds: number): Promise<number> => answer(path, seconds).then(({status}) => status, () => 0);

/** Until each address answers 200 this many times in a row: the gateway sends the requests to the pods in turn. */
async function expectWorks(seconds: number, ...paths: string[]): Promise<void> {
  let inARow = 0;
  await expect.poll(async () => {
    const statuses = await Promise.all(paths.map((path) => statusOf(path, 5)));
    inARow = statuses.every((status) => status === 200) ? inARow + 1 : 0;
    return inARow;
  }, {message: `200 of ${paths.join(' and ')}`, timeout: seconds * 1000, intervals: [250]}).toBeGreaterThanOrEqual(6);
}

/** Without any pod of a Deployment, and afterwards with all of them again. */
async function withoutPods(deployment: string, works: string, body: () => Promise<void>): Promise<void> {
  const {spec: {replicas}} = await get('deployment', deployment);
  const pods = (await podsOf('deployment', deployment)).map(({metadata}) => `pod/${metadata.name}`);
  expect(pods).toHaveLength(replicas);
  try {
    await kube('scale', `deployment/${deployment}`, '--replicas=0');
    await kube('wait', ...pods, '--for=delete', '--timeout=90s');
    await body();
  } finally {
    await kube('scale', `deployment/${deployment}`, `--replicas=${replicas}`);
    await kube('rollout', 'status', `deployment/${deployment}`, '--timeout=180s');
  }
  await expectWorks(30, works);
}

clusterTest('E06_AC1 create ends when everything works: the page, the API, a new quote and the login', async () => {
  expect(first.stdout.trim().split('\n').at(-1)).toBe(LAST_LINE);
  expect(firstAnswer.status, firstAnswer.body).toBe(200);
  expect(JSON.parse(firstAnswer.body)).toMatchObject({status: 'UP'});

  const page = await answer('/');
  expect(page.status).toBe(200);
  expect(page.headers['content-type']).toMatch(/^text\/html/);
  expect(page.body).toContain('<app-root');
  // An address of the page and not of a file.
  expect((await answer('/quotes/new')).body).toBe(page.body);

  const discovery = await answer(DISCOVERY);
  expect(discovery.status).toBe(200);
  expect((JSON.parse(discovery.body) as {issuer: string}).issuer).toBe(`${URL_OF_CLUSTER}/auth/realms/northgate`);

  const body = {businessName: 'Cluster Shop', businessType: 'RETAIL_SHOP', insuredValue: '500000.00', startDate: day(1)};
  expectProblem(await send('POST', '/api/v1/quotes', {}, body), 401, 'UNAUTHENTICATED');
  const created = await send('POST', '/api/v1/quotes', await asAgent(), body);
  expect(created.status, created.body).toBe(201);
  quote = JSON.parse(created.body) as typeof quote;
  expect(quote).toMatchObject({businessName: 'Cluster Shop', insuredValue: '500000.00', annualPremium: '1050.00'});
});

clusterTest('E06_AC8 create goes on with the same node after Ctrl-C while kind worked, and after a kill while helm worked', async () => {
  const [stopped, killed] = interrupted;
  expect(stopped.code, stopped.output).toBe(130);
  expect(stopped.output.trimEnd().split('\n').at(-1)).toBe(HOW_TO_GO_ON);
  expect(stopped.node, 'the node that kind made to its end').toMatch(/^[0-9a-f]{64}$/);
  expect(stopped.mounts.filter((mount) => mount.startsWith('/northgate-')), 'the mark of this checkout').toEqual([expect.stringMatching(/^\/northgate-checkout-[0-9a-f]{40}$/)]);
  // `stop` of harness.json deletes the cluster of a story only if this file is there.
  expect(interrupted.map(({hasTrace}) => hasTrace)).toEqual([true, true]);
  expect(killed.node).toBe(stopped.node);
  expect(await nodeId()).toBe(stopped.node);
  const made = the().calls().filter(({program, args}) => program === 'kind' && args[0] === 'create');
  expect(made, 'kind create cluster').toHaveLength(1);
});

clusterTest('E06_AC1 all traffic comes in through Gateway API, at one port of this machine', async () => {
  const [container] = JSON.parse(await docker('inspect', NODE)) as {HostConfig: {PortBindings: Record<string, {HostIp: string; HostPort: string}[]>}}[];
  const {'6443/tcp': control, ...published} = container.HostConfig.PortBindings;
  expect(published).toEqual({'30080/tcp': [{HostIp: '127.0.0.1', HostPort: String(PORT)}]});
  expect(control.map(({HostIp}) => HostIp), 'the control of the cluster').toEqual(['127.0.0.1']);

  const open = (await list('services')).filter(({spec}) => spec.type !== 'ClusterIP');
  expect(open.map(({spec}) => spec.ports.map(({nodePort}: {nodePort: number}) => nodePort))).toEqual([[30080]]);
  const {metadata} = await gatewayPod();
  expect(Object.entries(open[0].spec.selector as Record<string, string>).filter(([key, value]) => metadata.labels?.[key] !== value),
    'the open service leads to the gateway').toEqual([]);
  expect(await list('ingresses')).toEqual([]);

  const [gateway, ...others] = await list('gateways.gateway.networking.k8s.io');
  expect(others).toEqual([]);
  const isTrue = (conditions: {type: string; status: string}[], type: string) => conditions.some((one) => one.type === type && one.status === 'True');
  expect(isTrue(gateway.status.conditions, 'Programmed'), 'the gateway is programmed').toBe(true);
  const routes = await list('httproutes.gateway.networking.k8s.io');
  expect(routes.length).toBeGreaterThan(0);
  expect(routes.filter(({status}) => !(status.parents as any[]).every(({conditions}) => isTrue(conditions, 'Accepted')))
    .map(({metadata: {name}}) => name), 'routes that are not accepted').toEqual([]);
});

clusterTest('E06_AC1 the API has the address of the tokens, and reads their keys from Keycloak', async () => {
  const inApi = (...command: string[]) => kube('exec', 'deployment/api', '--', ...command);
  expect((await inApi('printenv', 'OIDC_ISSUER_URI', 'OIDC_JWK_SET_URI')).split('\n'))
    .toEqual([`${URL_OF_CLUSTER}/auth/realms/northgate`, JWK_SET_URI]);
  const {keys} = JSON.parse(await inApi('wget', '-q', '-T', '5', '-O', '-', JWK_SET_URI)) as {keys: unknown[]};
  expect(keys.length).toBeGreaterThan(0);
  expect(JSON.parse((await answer(`${OIDC}/certs`)).body), 'the keys at the gateway').toEqual({keys});
});

clusterTest('E06_AC1 every image that runs has a digest except our own three', async () => {
  const [gateway, control] = [await gatewayPod(), await controlPod()];
  const images = [...await list('pods'), control].flatMap(({spec}) => containersOf(spec).map(({image}) => image));
  expect(images.filter((image) => !/@sha256:[0-9a-f]{64}$/.test(image) && !OWN_IMAGES.includes(image.split(':')[0]))).toEqual([]);
  const repository = 'ghcr.io/nginx/nginx-gateway-fabric';
  expect(control.spec.containers.map(({image}: {image: string}) => image)).toEqual([`${repository}:${GATEWAY_TAGS.control}`]);
  expect(gateway.spec.containers.map(({image}: {image: string}) => image)).toEqual([`${repository}/nginx:${GATEWAY_TAGS.nginx}`]);
});

clusterTest('E06_AC2 the cluster refuses a pod that is not restricted, and every running container has its settings', async () => {
  const refused = await kubectl('--namespace', NAMESPACE, 'run', 'not-restricted', '--image=northgate-web:none', '--dry-run=server');
  expect(refused.code, refused.output).not.toBe(0);
  expect(refused.output).toMatch(/violates PodSecurity "restricted/);

  const pods = await list('pods');
  // db, migrations, two of the API, Keycloak, the page and the gateway.
  expect(pods.length).toBeGreaterThanOrEqual(7);
  const isJob = ({metadata}: KubeObject) => ((metadata as {ownerReferences?: {kind: string}[]}).ownerReferences ?? []).some(({kind}) => kind === 'Job');
  expect(pods.flatMap((pod) => missingSettings(pod.metadata.name, pod.spec, isJob(pod)))).toEqual([]);
  // Rule 3 of kubernetes.md. The chart offers no liveness probe for the control, so only its resources.
  const control = missingSettings('control', (await controlPod()).spec, false);
  expect(control.filter((setting) => /request|limit/.test(setting))).toEqual([]);
});

clusterTest('E06_AC2 no pod has a token of Kubernetes, and the one of the gateway is only for its control', async () => {
  const gateway = await gatewayPod();
  const pods = await list('pods');
  expect(pods.length).toBeGreaterThanOrEqual(7);
  // Where every program looks for the token of Kubernetes, whoever put it there.
  const mounted = pods.filter(({spec}) => containersOf(spec).some(({volumeMounts = []}) =>
    volumeMounts.some(({mountPath}) => mountPath.startsWith('/var/run/secrets/kubernetes.io')))).map(({metadata}) => metadata.name);
  expect(mounted, 'pods with the token of Kubernetes').toEqual([]);
  type Volume = {projected?: {sources: {serviceAccountToken?: {audience?: string}}[]}};
  const tokens = pods.flatMap(({metadata: {name}, spec}) => ((spec.volumes ?? []) as Volume[])
    .flatMap(({projected}) => projected?.sources ?? []).filter(({serviceAccountToken}) => serviceAccountToken !== undefined)
    .map(({serviceAccountToken}) => ({name, audience: serviceAccountToken!.audience ?? 'kubernetes'})));
  expect(tokens.map(({name}) => name)).toEqual([gateway.metadata.name]);
  expect(tokens[0].audience, 'who accepts the token').not.toMatch(/kubernetes/);
});

clusterTest('E06_AC2 the gateway pod starts again when Nginx never gets its configuration', async () => {
  const nginx = (await gatewayPod()).spec.containers.find(({name}: {name: string}) => name === 'nginx');
  expect(nginx?.livenessProbe).toMatchObject({httpGet: {path: '/readyz', port: 8081}, periodSeconds: 10, failureThreshold: 6});
});

clusterTest('E06_AC5 the migrations started after PostgreSQL and ended before the API', async () => {
  const {job, database, api} = atTheStart;
  expect(job.status.succeeded).toBe(1);
  // With seconds, as Kubernetes keeps them.
  const time = (text: string) => Date.parse(text);
  const databaseStart = database.status.containerStatuses[0].state.running.startedAt as string;
  expect(time(job.status.startTime), 'start of the job').toBeGreaterThanOrEqual(time(databaseStart));
  expect(api).toHaveLength(2);
  for (const {metadata} of api) {
    expect(time(metadata.creationTimestamp!), `start of ${metadata.name}`).toBeGreaterThanOrEqual(time(job.status.completionTime));
  }
});

// The name of a source is the one of the workload whose labels its pod has.
const CONNECTIONS: Record<string, string[]> = {
  'without-labels': [], db: [], migrations: ['db'], api: ['db', 'keycloak'], web: [], keycloak: [], gateway: ['api', 'keycloak', 'nginx-gateway', 'web'],
};

clusterTest('E06_AC3 every connection is denied, in and out, except the allowed traffic', async () => {
  const workloadPods: Record<string, KubeObject> = {
    db: atTheStart.database, api: (await podsOf('deployment', 'api'))[0], web: (await podsOf('deployment', 'web'))[0],
    keycloak: (await podsOf('deployment', 'keycloak'))[0], gateway: await gatewayPod(),
    migrations: (await list('pods', '--selector', 'batch.kubernetes.io/job-name=migrations'))[0],
  };
  // One that `create` needs too. Only the connection is opened, nothing is sent.
  const {address: internet} = await lookup('ghcr.io', {family: 4});
  const targets: Record<string, string> = {
    ...Object.fromEntries(Object.entries({db: 5432, api: 8080, web: 8080, keycloak: 8080, gateway: 80})
      .map(([name, port]) => [name, `${workloadPods[name].status.podIP} ${port}`])),
    'nginx-gateway': `${(await controlPod()).status.podIP} 8443`,
    internet: `${internet} 443`,
  };

  // These pods have the labels of a workload, so the policies treat them the same. They are never ready, so they get no request.
  const image = (workloadPods['db'].spec.containers as {image: string}[])[0].image;
  const probe = (name: string, namespace: string, labels: Record<string, string>) => ({
    apiVersion: 'v1', kind: 'Pod', metadata: {name: `probe-${name}`, namespace, labels},
    spec: {
      automountServiceAccountToken: false, terminationGracePeriodSeconds: 0,
      securityContext: {runAsNonRoot: true, runAsUser: 70, runAsGroup: 70, seccompProfile: {type: 'RuntimeDefault'}},
      containers: [{
        name: 'probe', image, command: ['sleep', '3600'], readinessProbe: {exec: {command: ['false']}},
        resources: {requests: {cpu: '1m', memory: '4Mi'}, limits: {memory: '64Mi'}},
        securityContext: {allowPrivilegeEscalation: false, readOnlyRootFilesystem: true, capabilities: {drop: ['ALL']}},
      }],
    },
  });
  // Without the ones that Kubernetes adds, by which a controller could take the pod for its own.
  const ownLabels = (pod: KubeObject) => Object.fromEntries(Object.entries(pod.metadata.labels ?? {})
    .filter(([key]) => !/pod-template-hash|controller-uid|controller-revision-hash|statefulset\.kubernetes\.io|pod-index/.test(key)));
  const outside = 'northgate-probe';
  const pods = Object.keys(CONNECTIONS).map((name) =>
    probe(name, NAMESPACE, name === 'without-labels' ? {} : {...ownLabels(workloadPods[name]), 'northgate.test/probe': name}));

  /** The names of the targets that answer. Each one that does not needs its whole 3 s, so all at the same time. */
  const reached = async (namespace: string, name: string): Promise<string[]> => {
    const command = Object.entries(targets).map(([target, place]) => `(nc -z -w 3 ${place} </dev/null >/dev/null 2>&1 && echo ${target}) &`).join(' ');
    const {code, stdout, output} = await kubectl('--namespace', namespace, 'exec', `pod/probe-${name}`, '--', 'sh', '-c', `${command} wait; echo end`);
    expect(code, output).toBe(0);
    const lines = stdout.trim().split('\n');
    expect(lines.pop()).toBe('end');
    return lines.sort();
  };
  const isRunning = async (namespace: string) => {
    const {stdout} = await kubectl('--namespace', namespace, 'get', 'pods', '--output', 'json');
    return (JSON.parse(stdout) as {items: KubeObject[]}).items.filter(({metadata}) => metadata.name.startsWith('probe-'))
      .map(({status}) => (status.containerStatuses ?? []).some((one: any) => one.state.running !== undefined));
  };

  try {
    await apply({apiVersion: 'v1', kind: 'Namespace', metadata: {name: outside}}, probe('outside', outside, {}), ...pods);
    await expect.poll(async () => [...await isRunning(NAMESPACE), ...await isRunning(outside)], {timeout: 90_000})
      .toEqual([...pods, 'outside'].map(() => true));

    // The same command reaches the internet where nothing denies it, so a denied connection below is one of the policies.
    await expect.poll(() => reached(outside, 'outside'), {timeout: 30_000}).toContain('internet');
    expect((await reached(outside, 'outside')).filter((name) => !['gateway', 'internet', 'nginx-gateway'].includes(name)),
      'from another namespace').toEqual([]);

    // Kubernetes applies the policies to a new pod some moments after its start.
    const all = async () => Object.fromEntries(await Promise.all(Object.keys(CONNECTIONS).map(async (name) => [name, await reached(NAMESPACE, name)])));
    await expect.poll(all, {timeout: 60_000}).toEqual(CONNECTIONS);
    expect(await all(), 'a second time').toEqual(CONNECTIONS);

    for (const name of Object.keys(CONNECTIONS)) {
      const dns = await kubectl('--namespace', NAMESPACE, 'exec', `pod/probe-${name}`, '--', 'nslookup', 'kubernetes.default.svc.cluster.local');
      expect(dns.code, `the DNS from ${name}: ${dns.output}`).toBe(0);
    }
  } finally {
    await kubectl('delete', 'namespace', outside, '--ignore-not-found', '--wait=false');
    await kube('delete', 'pod', '--ignore-not-found', '--force', ...pods.map(({metadata}) => metadata.name));
  }
});

clusterTest('E06_AC4 a body of more than 64 kB, a long header and TRACE get the errors of Compose', async () => {
  const headers = await asAgent();
  const post = (bytes: number) => answer('/api/v1/health', 10, {
    method: 'POST', body: 'a'.repeat(bytes), headers: {...headers, 'Content-Type': 'application/json', 'Content-Length': String(bytes)},
  });
  expectErrorOfCompose(await post(64 * 1024 + 1), 400, 'MALFORMED_REQUEST');
  // At the limit it reaches the API, which does not know this method.
  expectProblem(await post(64 * 1024), 405, 'METHOD_NOT_ALLOWED');
  // The Host first, as browsers send it. If Nginx has not read it yet, the default server of the gateway answers (known differences).
  const long = {Host: `localhost:${PORT}`, 'X-Large': 'a'.repeat(60_000)};
  expectErrorOfCompose(await answer('/api/v1/health', 10, {headers: long}), 400, 'MALFORMED_REQUEST');
  for (const path of ['/api/v1/health', '/', DISCOVERY]) {
    expectErrorOfCompose(await answer(path, 10, {method: 'TRACE'}), 405, 'METHOD_NOT_ALLOWED');
  }
});

clusterTest('E06_AC4 only the addresses of the login are open below /auth, and /api alone is not found', async () => {
  // Also in the ways to write them that Nginx reads as another address.
  const written = [
    '/auth/realms/northgate/protocol/openid-connect/certs%0A', '/auth/resources/..;/admin/', '/auth/resources/%2e%2e/admin/', '//auth/admin/',
    '/auth/%61dmin/',
  ];
  for (const path of ['/api', ...LOGIN_CLOSED, ...written]) {
    await test.step(path, async () => expectErrorOfCompose(await answer(path), 404, 'NOT_FOUND'));
  }
  for (const path of LOGIN_OPEN) {
    // Whatever Keycloak says to a request without its parameters, it is not one of the errors of the gateway.
    const {status, headers, body} = await answer(path);
    expect(`${status} ${headers['content-type']}`, path).not.toMatch(/application\/problem\+json|^5/);
    expect(body, path).not.toContain('urn:northgate:error');
  }
  // Keycloak gets the address that was matched, and not the one that was sent, which it could read in another way.
  for (const path of ['/', '/auth/admin/../', '/auth/x/%2e%2e/'].map((start) => `${start}${DISCOVERY.slice(start === '/' ? 0 : 6)}`)) {
    const {status, body} = await answer(path);
    expect([status, body], path).toEqual([200, expect.stringContaining(`"issuer":"${URL_OF_CLUSTER}/auth/realms/northgate"`)]);
  }
  // The list starts at the beginning of the address: this one is of the page.
  expect((await answer(`/x${DISCOVERY}`)).body).toContain('<app-root');
});

clusterTest('E06_AC4 an error has the type of Compose, whatever the address ends with', async () => {
  const headers = await asAgent();
  const wrong: string[] = [];
  const expectType = async (path: string, status: number, code: string, request: Partial<HttpRequest> = {}) => {
    const found = await answer(path, 10, request);
    // Every address that is wrong, not only the first one.
    if (found.headers['content-type'] === 'application/problem+json') {
      await test.step(path, () => expectErrorOfCompose(found, status, code));
    } else {
      wrong.push(`${request.method ?? 'GET'} ${path}: ${found.status} ${found.headers['content-type']}`);
    }
  };
  for (const path of LOGIN_CLOSED_WITH_EXTENSION) {
    await expectType(path, 404, 'NOT_FOUND');
  }
  const body = 'a'.repeat(64 * 1024 + 1);
  const large = {method: 'POST', body, headers: {...headers, 'Content-Type': 'application/json', 'Content-Length': String(body.length)}};
  for (const extension of EXTENSIONS) {
    for (const folder of ['/api/v1', '/auth', '/auth/resources/x', '']) {
      await expectType(`${folder}/x${extension}`, 405, 'METHOD_NOT_ALLOWED', {method: 'TRACE'});
      await expectType(`${folder}/x${extension}`, 400, 'MALFORMED_REQUEST', large);
    }
  }
  expect(wrong).toEqual([]);

  // These have the answer of the API and of the page, as with Compose.
  const page = await answer('/quotes/new');
  for (const extension of EXTENSIONS) {
    expectProblem(await send('GET', `/api/v1/x${extension}`, headers), 404, 'NOT_FOUND');
    for (const name of ['/x', ...(extension === '' ? [] : ['/api', '/auth'])]) {
      const {status, headers: {'content-type': type}, body: text} = await answer(`${name}${extension}`);
      expect({status, type, isPage: text === page.body}, `${name}${extension}`).toEqual({status: 200, type: page.headers['content-type'], isPage: true});
    }
  }
});

clusterTest('E06_AC4 the errors of the API pass unchanged, and the gateway replaces the correlation ID of a client', async () => {
  const agent = await asAgent();
  expectProblem(await send('GET', '/api/v1/nothing', agent), 404, 'NOT_FOUND');
  const invalid = await send('POST', '/api/v1/quotes', agent, {businessName: '', businessType: 'RETAIL_SHOP', insuredValue: '500000.00', startDate: day(1)});
  expectProblem(invalid, 400, 'VALIDATION_FAILED');
  expect(JSON.parse(invalid.body)).toMatchObject({errors: [{field: 'businessName'}]});

  const sent = 'chosen-by-the-client-1';
  for (const path of ['/api/v1/health', '/api/v1/nothing', '/api', '/auth/admin/']) {
    const {headers, body} = await answer(path, 10, {headers: {...agent, 'X-Correlation-Id': sent}});
    expect(headers['x-correlation-id'], path).toMatch(/^[A-Za-z0-9-]{8,64}$/);
    expect(headers['x-correlation-id'], path).not.toBe(sent);
    expect(body, path).not.toContain(sent);
  }
});

const [LIMIT_PER_SECOND, MANY] = [50, 600];

/** Uses up one limit, and at once sends requests that count for the other one. Both must be unused before. */
async function expectOwnLimit(used: string, other: string): Promise<void> {
  const many = (total: number, path: string) => answersOf(URL_OF_CLUSTER, Array.from({length: total}, () => ({method: 'GET', path})));
  const started = performance.now();
  // However slow the application is, a burst is accepted, and a request after more than the burst is not.
  const burst = await many(BURST, used);
  const between = await useUpTheLimit(URL_OF_CLUSTER, used.startsWith('/api/') ? '/api/v1' : '/auth/resources/x');
  const answers = await many(MANY, used);
  const seconds = (performance.now() - started) / 1000;
  const others = await many(50, other);

  const limited = answers.filter(({status}) => status === 429);
  const accepted = answers.filter(({status}) => status === 200);
  expect(limited.length + accepted.length, 'answers with 200 or 429').toBe(MANY);
  expect(limited.length).toBeGreaterThan(0);
  limited.forEach((one) => expectErrorOfCompose(one, 429, 'RATE_LIMITED'));
  expect(burst.filter(({status}) => status !== 200).map(({status}) => status), `the burst of ${used}`).toEqual([]);
  // One more than the burst at once, and then 50 for each second that passed.
  const all = [...burst, ...between, ...answers].filter(({status}) => status !== 429).length;
  expect(all, 'accepted requests').toBeGreaterThanOrEqual(BURST);
  expect(all, 'accepted requests').toBeLessThanOrEqual(BURST + 1 + Math.ceil(LIMIT_PER_SECOND * seconds));
  expect(others.filter(({status}) => status !== 200).map(({status}) => status), other).toEqual([]);
}

clusterTest('E06_AC4 more requests than the limit get 429, and the login has a count of its own', async () => {
  await expectWorks(30, '/api/v1/health', DISCOVERY);
  await expectOwnLimit(`/api/v1/health?q=${MARKER}`, DISCOVERY);
  await new Promise((done) => setTimeout(done, 1000 * (BURST / LIMIT_PER_SECOND + 1)));
  await expectOwnLimit(DISCOVERY, '/api/v1/health');
  // The page has no limit.
  const pages = await answersOf(URL_OF_CLUSTER, Array.from({length: MANY}, () => ({method: 'GET', path: '/'})));
  expect(pages.filter(({status}) => status !== 200).map(({status}) => status)).toEqual([]);
});

clusterTest('E06_AC4 with all API pods frozen the answer is 503 within 25 s, the page opens, and they work again', async () => {
  const inNode = (...args: string[]) => execute('docker', ['exec', NODE, ...args]);
  await expectWorks(60, '/api/v1/health');
  expect((await podsOf('deployment', 'api')).filter(isReady)).toHaveLength(2);
  expect((await inNode('pgrep', '-c', '-f', 'app.jar')).stdout.trim(), 'processes of the API').toBe('2');
  try {
    expect((await inNode('pkill', '-STOP', '-f', 'app.jar')).code).toBe(0);
    const [read, page] = await Promise.all([answer(`/api/v1/health?q=${MARKER}`, 25), answer('/')]);
    expectErrorOfCompose(read, 503, 'SERVICE_UNAVAILABLE');
    expect(page.status).toBe(200);
  } finally {
    await inNode('pkill', '-CONT', '-f', 'app.jar');
  }
  // Kubernetes can have replaced one that did not answer.
  await expectWorks(120, '/api/v1/health');
  await kube('rollout', 'status', 'deployment/api', '--timeout=120s');
});

clusterTest('E06_AC4 without an API pod the answer is 503 within 5 s, and the page and the login work', async () => {
  await withoutPods('api', '/api/v1/health', async () => {
    for (const path of [`/api/v1/health?q=${MARKER}`, ...EXTENSIONS.map((extension) => `/api/v1/quotes/x${extension}`)]) {
      expectErrorOfCompose(await answer(path, 5), 503, 'SERVICE_UNAVAILABLE');
    }
    const page = await answer('/');
    expect(page.status).toBe(200);
    expect(page.body).toContain('<app-root');
    expect((await answer(DISCOVERY)).status).toBe(200);
  });
});

clusterTest('E06_AC4 without a Keycloak pod the login gives 503 and the API answers', async () => {
  await withoutPods('keycloak', DISCOVERY, async () => {
    for (const path of [DISCOVERY, `${OIDC}/auth?q=${MARKER}`, ...EXTENSIONS.map((extension) => `/auth/resources/x/x${extension}`)]) {
      expectErrorOfCompose(await answer(path), 503, 'SERVICE_UNAVAILABLE');
    }
    expect((await answer('/api/v1/health')).status).toBe(200);
  });
});

clusterTest('E06_AC6 no log has a password, and the log of the gateway has the requests without the search text', async () => {
  const agent = await asAgent();
  const search = await answer(`/api/v1/policies?q=${MARKER}`, 10, {headers: {...agent, Referer: `${URL_OF_CLUSTER}/?q=${MARKER}`}});
  expect(search.status, search.body).toBe(200);
  const id = search.headers['x-correlation-id'];

  const secret = Object.entries(await passwords());
  const {metadata: {name: gateway}} = await gatewayPod();
  // A line is written after its answer.
  await expect.poll(async () => (await kube('logs', gateway, '--all-containers')).includes(id), {timeout: 30_000}).toBe(true);
  const found: string[] = [];
  let logs = 0;
  for (const namespace of [NAMESPACE, 'nginx-gateway']) {
    const {stdout} = await kubectl('--namespace', namespace, 'get', 'pods', '--output', 'json');
    for (const {metadata: {name}} of (JSON.parse(stdout) as {items: KubeObject[]}).items) {
      const {code, output} = await kubectl('--namespace', namespace, 'logs', name, '--all-containers');
      expect(code, `the log of ${name}`).toBe(0);
      logs += 1;
      found.push(...secret.filter(([, value]) => isIn(output, value)).map(([variable]) => `${name} has ${variable}`));
      if (name === gateway) {
        found.push(...(output.includes(MARKER) ? [`${name} has the search text`] : []));
        const line = output.split('\n').find((one) => one.includes(id)) ?? '';
        expect(JSON.parse(line), 'the line of the search').toMatchObject(
          {'service.name': 'nginx', event: 'request', correlationId: id, method: 'GET', path: '/api/v1/policies', status: 200});
      }
    }
  }
  expect(logs).toBeGreaterThanOrEqual(8);
  expect(found).toEqual([]);
});

/** Also in the form in which a Secret keeps it. */
const isIn = (text: string, password: string): boolean =>
  [password, Buffer.from(password).toString('base64')].some((form) => text.includes(form));

const runSql = (sql: string) => kube('exec', 'db-0', '--', 'psql', '-v', 'ON_ERROR_STOP=1', '-U', 'northgate', '-d', 'northgate', '-Atc', sql);

clusterTest('E06_AC5 when the migrations fail, create names the job, and the same API pods answer 200 the whole time', async () => {
  test.setTimeout((CREATE_MINUTES + 3) * 60_000);
  await expectWorks(60, '/api/v1/health');
  // The same pods with the same containers, and nobody asked for others.
  const instances = async () => ({
    generation: (await get('deployment', 'api')).metadata.generation,
    pods: (await podsOf('deployment', 'api')).map(({metadata, status}) =>
      `${metadata.uid} ${status.containerStatuses[0].containerID}`).sort(),
  });
  const before = await instances();
  expect(before.pods).toHaveLength(2);

  const version = await runSql('select version from flyway_schema_history where checksum is not null order by installed_rank limit 1');
  expect(version).toMatch(/^\d+$/);
  const change = (step: string) => runSql(`update flyway_schema_history set checksum = checksum ${step} where version = '${version}'`);
  const statuses: number[] = [];
  let isDone = false;
  await change('+ 1');
  try {
    const asking = (async () => {
      while (!isDone) {
        statuses.push(await statusOf('/api/v1/health', 10));
        await new Promise((done) => setTimeout(done, 200));
      }
    })();
    const failed = await the().run('create', CREATE_MINUTES).finally(() => { isDone = true; });
    await asking;
    expect(failed.code, failed.output).not.toBe(0);
    expect(failed.output.split('\n').filter((line) => /\bmigrations\b/.test(line) && /fail|error/i.test(line)), failed.output).not.toEqual([]);
    expect(failed.stdout, 'the last line of a create that works').not.toContain(LAST_LINE);
  } finally {
    await change('- 1');
  }
  expect((await get('job', 'migrations')).status.failed).toBe(1);
  expect(statuses.length).toBeGreaterThan(10);
  expect(statuses.filter((status) => status !== 200), `other answers of ${statuses.length}`).toEqual([]);
  expect(await instances()).toEqual(before);
});

// With 127.0.0.1 in kind.yaml, the port is free at ::1 with every Docker, and localhost is that one first.
clusterTest('E06_AC8 create does not print the address when another program answers 200 at ::1, and names the port', async () => {
  test.setTimeout((CREATE_MINUTES + 2) * 60_000);
  const other = await WebServer.start('::1', PORT);
  try {
    const refused = await the().run('create', CREATE_MINUTES);
    expect(refused.code, refused.output).not.toBe(0);
    expect(refused.stdout).not.toContain('Northgate Cover:');
    // The address of an error can have the port too, so not only the number.
    expect(refused.output).toMatch(new RegExp(`\\b${PORT}\\b`));
    expect(refused.output.trimEnd().split('\n').at(-1)).toBe(HOW_TO_GO_ON);
  } finally {
    await other.stop();
  }
  // The test after this one runs create again.
});

clusterTest('E06_AC1 E06_AC8 a second create keeps the data, the passwords and the port, also when the node is stopped and .local/ is gone', async () => {
  test.setTimeout((CREATE_MINUTES + 3) * 60_000);
  const [before, id] = [await passwords(), await nodeId()];
  await docker('stop', NODE);
  forgetFiles();
  // A port of kind cannot change, so another slot changes nothing.
  const second = await the().run('create', CREATE_MINUTES, SCRIPT, ownSlot + 1);
  expect(second.code, second.output).toBe(0);
  expect(second.stdout.trim().split('\n').at(-1)).toBe(LAST_LINE);
  expect(await nodeId(), 'the same cluster').toBe(id);
  expect((JSON.parse((await answer(DISCOVERY)).body) as {issuer: string}).issuer).toBe(`${URL_OF_CLUSTER}/auth/realms/northgate`);
  const after = await passwords();
  expect(Object.keys(before).filter((name) => before[name] !== after[name]), 'passwords that changed').toEqual([]);
  const kept = await send('GET', `/api/v1/quotes/${quote.id}`, await asAgent());
  expect(kept.status, kept.body).toBe(200);
  expect(JSON.parse(kept.body)).toMatchObject({id: quote.id, businessName: quote.businessName});
});

clusterTest('E06_AC7 another checkout cannot create or delete this cluster', async () => {
  const [id, images] = [await nodeId(), await imagesOf(the().builtImages())];
  expect(images.length).toBeGreaterThan(0);
  const other = await gitCheckout();
  try {
    for (const command of ['create', 'delete'] as const) {
      // Another port too, so that only the name can be the reason.
      const refused = await the().run(command, CREATE_MINUTES / 3, join(other.path, 'deploy/cluster.sh'), ownSlot + 100);
      expect(refused.code, refused.output).not.toBe(0);
      expect(refused.output).toContain(`A cluster named ${NAME} exists and this checkout did not create it. Nothing was changed.`);
      expect(refused.output, 'a command that deletes the data of somebody').not.toMatch(/kind delete|docker (container )?rm\b/);
    }
    expect(existsSync(join(other.path, '.local', `kind-${NAME}.id`))).toBe(false);
  } finally {
    other.delete();
  }
  expect(await nodeId()).toBe(id);
  expect((await imagesOf(images)).sort()).toEqual(images.sort());
  expect((await answer('/api/v1/health')).status).toBe(200);
});

/** kubectl and helm without a cluster: they only read files or the internet. */
const needsNoCluster = ({program, args}: {program: string; args: string[]}): boolean => program === 'kubectl'
  ? args.includes('kustomize') || (args.includes('version') && args.includes('--client'))
  : ['version', 'pull', 'show', 'template', 'registry'].some((word) => args[0] === word);

clusterTest('E06_AC7 create uses only its own access file, which nobody else can read', async () => {
  expect(statSync(ACCESS).mode & 0o777).toBe(0o600);
  const calls = the().calls().filter((call) => ['kubectl', 'helm'].includes(call.program) && !needsNoCluster(call));
  expect(calls.length).toBeGreaterThan(0);
  const pair = (args: string[], name: string, value: string) => args.includes(`${name}=${value}`) || args.some((arg, i) => arg === name && args[i + 1] === value);
  const wrong = calls.filter(({program, args}) => !pair(args, '--kubeconfig', ACCESS)
    || !pair(args, program === 'helm' ? '--kube-context' : '--context', `kind-${NAME}`));
  // Only the first words: a password in an argument is the subject of another test, and must not be shown here.
  expect(wrong.map(({program, args}) => `${program} ${args.slice(0, 2).join(' ')}`)).toEqual([]);
  expect(the().leftHomeAlone(), '~/.kube/config is as before').toBe(true);
});

clusterTest('E06_AC6 no password is in the output of create, in an argument or in a file for Git, and a new cluster has new ones', async () => {
  test.setTimeout((CREATE_MINUTES + DELETE_MINUTES * 2 + 2) * 60_000);
  const before = await passwords();
  // 24 random bytes have 32 letters in Base64 and 48 in hexadecimal.
  expect(Object.entries(before).filter(([, value]) => value.length < 32).map(([name]) => name), 'passwords that are too short').toEqual([]);
  expect(new Set(Object.values(before)).size, 'different passwords').toBe(4);
  const expectHidden = async (all: Record<string, string>) => {
    const places = {'the output': the().output, 'an argument': the().calls().map(({args}) => args.join('\n')).join('\n')};
    const found = Object.entries(places).flatMap(([place, text]) =>
      Object.entries(all).filter(([, value]) => isIn(text, value)).map(([name]) => `${place} has ${name}`));
    expect(found).toEqual([]);
  };
  await expectHidden(before);
  const {code, stdout} = await execute('git', ['-C', ROOT, 'status', '--porcelain', '--untracked-files=all', '--', '.local']);
  expect([code, stdout], 'files of .local that Git would add').toEqual([0, '']);

  const images = the().builtImages();
  expect(await imagesOf(images), 'the images before').not.toEqual([]);
  // As if another commit had built it: it has the label, and this script never named it.
  const older = 'northgate-api:of-an-earlier-commit';
  const container = await docker('create', images.find((image) => image.startsWith('northgate-api:'))!);
  await docker('commit', container, older).finally(() => docker('rm', container));
  try {
    for (const time of ['the cluster', 'nothing']) {
      const deleted = await the().run('delete', DELETE_MINUTES);
      expect(deleted.code, `delete with ${time}: ${deleted.output}`).toBe(0);
      expect(await nodeId()).toBeUndefined();
      expect(await imagesOf([...images, older])).toEqual([]);
    }
  } finally {
    if ((await imagesOf([older])).length > 0) {
      await docker('image', 'rm', '--force', older);
    }
  }
  const again = await the().run('create', CREATE_MINUTES);
  expect(again.code, again.output).toBe(0);
  const after = await passwords();
  expect(Object.keys(before).filter((name) => Object.values(before).includes(after[name])), 'passwords of the cluster before').toEqual([]);
  await expectHidden(after);
});

// The last one, because it leaves no cluster. Docker needs some seconds for a node with an application.
clusterTest('E06_AC8 delete ends when the node is gone after Ctrl-C while Docker removed it, and the next one leaves nothing', async () => {
  test.setTimeout((DELETE_MINUTES * 2 + 1) * 60_000);
  const [id, images] = [await nodeId(), await imagesOf(the().builtImages())];
  expect(id, 'the node').toBeDefined();
  expect(images, 'the images before').not.toEqual([]);
  const stopped = await the().interruptRemoval(id!);
  expect(stopped.code, stopped.output).toBe(130);
  expect(stopped.output.trimEnd().split('\n').at(-1)).toBe(HOW_TO_DELETE);
  expect(await nodeId(), 'Docker ended the removal').toBeUndefined();
  expect(existsSync(ID_FILE), 'the file until a delete has ended').toBe(true);

  const again = await the().run('delete', DELETE_MINUTES);
  expect(again.code, again.output).toBe(0);
  expect(await nodeId()).toBeUndefined();
  expect(await imagesOf(images)).toEqual([]);
  expect(localFiles()).toEqual([]);
});
