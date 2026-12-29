import {cpSync, mkdtempSync, realpathSync, rmSync, writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {expect, test} from '@playwright/test';
import {IMAGES_FILE, imagesFile, madeUp, reference} from './deployed';
import {allows, namespaceLabels, pod, type Place} from './policies';
import {code, containersOf, DEPLOY, fixedPart, NAMESPACE, objectsIn, ofKind, render, valuesIn, workloads, type KubeObject} from './manifests';

// extras/deploy/overlays/prod and extras/deploy/argocd without a cluster. They need only Docker, so they run in every ./verify.sh.
test.describe.configure({timeout: 3 * 60_000});

// One render for all tests of a worker.
let rendered: Promise<KubeObject[]> | undefined;
const production = (): Promise<KubeObject[]> => rendered ??= render('overlays/prod');

const annotation = ({metadata: {annotations = {}}}: KubeObject, name: string): string | undefined => annotations[`argocd.argoproj.io/${name}`];
const groupOf = ({apiVersion}: KubeObject): string => (apiVersion.includes('/') ? apiVersion.split('/')[0] : '');

/** Which image each workload of a list runs. */
const imagesOf = (objects: KubeObject[]): Record<string, string[]> =>
  Object.fromEntries(workloads(objects).map(({name, pod}) => [name, containersOf(pod).map(({image}) => image)]));

test('E09_AC1 production differs from the base only in configuration, replicas, resources and images', async () => {
  expect(fixedPart(await production())).toEqual(fixedPart(await render('base')));
});

test('E09_AC2 the images that run are exactly the ones of the file of deployed/prod', async () => {
  const folder = realpathSync(mkdtempSync(join(tmpdir(), 'northgate-deployed-')));
  try {
    cpSync(DEPLOY, join(folder, 'deploy'), {recursive: true});
    const version = madeUp('a version');
    writeFileSync(join(folder, 'deploy', IMAGES_FILE), imagesFile(version));
    const images = imagesOf(await render('overlays/prod', join(folder, 'deploy')));
    const {db, ...ours} = images;
    expect(ours).toEqual({
      migrations: [reference(version['northgate-api'])], api: [reference(version['northgate-api'])],
      keycloak: [reference(version['northgate-keycloak'])], web: [reference(version['northgate-web'])],
    });
    expect(db).toEqual(imagesOf(await render('base'))['db']);
  } finally {
    rmSync(folder, {recursive: true, force: true});
  }
});

test('E09_AC7 every image of the example in overlays/prod has a tag and a digest', async () => {
  const images = Object.values(imagesOf(await production())).flat();
  expect(images).toHaveLength(5);
  expect(images.filter((image) => !/^[^\s:@]+(:\d+)?[^\s:@]*:[\w.-]+@sha256:[0-9a-f]{64}$/.test(image))).toEqual([]);
});

test('E09_AC2 E09_AC4 each version runs its migrations after the database and the configuration, then changes the API, and then the rest', async () => {
  const objects = await production();
  const [job, ...others] = ofKind(objects, 'Job');
  expect(others).toEqual([]);
  // A normal Job cannot change its image: the second version would fail.
  expect(annotation(job, 'hook')).toBe('Sync');
  expect(annotation(job, 'hook-delete-policy')).toBe('BeforeHookCreation');
  // Argo CD goes on to a wave when the one before is ready. So an API that never is changes nothing of the last one.
  const waves = {
    0: [
      'Namespace/northgate', 'ConfigMap/web', 'Service/db', 'StatefulSet/db',
      ...['deny-all', 'dns', 'gateway', 'db', 'migrations', 'api', 'keycloak', 'web'].map((name) => `NetworkPolicy/${name}`),
    ],
    1: ['Job/migrations'],
    2: ['Deployment/api', 'Service/api'],
    3: [
      'Deployment/keycloak', 'Service/keycloak', 'Deployment/web', 'Service/web', 'Gateway/northgate', 'HTTPRoute/api', 'HTTPRoute/login', 'HTTPRoute/web',
      'SnippetsFilter/api', 'SnippetsFilter/keycloak', 'SnippetsFilter/web', 'SnippetsPolicy/northgate',
    ],
  };
  // Every object, so a new one has to come here too. Kustomize ends the name of a ConfigMap with a hash.
  const nameOf = ({kind, metadata: {name}}: KubeObject) => `${kind}/${kind === 'ConfigMap' ? name.replace(/-[0-9a-z]{10}$/, '') : name}`;
  expect(objects.map(nameOf).sort(), 'each object once').toEqual(Object.values(waves).flat().sort());
  expect(Object.fromEntries(objects.map((object) => [nameOf(object), Number(annotation(object, 'sync-wave') ?? 0)])))
    .toEqual(Object.fromEntries(Object.entries(waves).flatMap(([wave, names]) => names.map((name) => [name, Number(wave)]))));
});

test('E09_AC3 only the migrations accept a database that has more of them than the version', async () => {
  const having = (objects: KubeObject[]) => workloads(objects).flatMap(({name: workload, pod: {containers}}) => containers.flatMap(({env = []}) =>
    env.filter(({name}) => name === 'SPRING_FLYWAY_IGNORE_MIGRATION_PATTERNS').map(({value}) => `${workload}: ${value}`)));
  expect(having(await production())).toEqual(['migrations: *:missing,*:future']);
  // Nobody takes a version back there.
  expect(having(await render('overlays/local'))).toEqual([]);
});

test('E09_AC4 Kubernetes says after 5 minutes that a new API does not get ready, and leaves the others their time for a download', async () => {
  const deadlines = Object.fromEntries(ofKind(await render('base'), 'Deployment').map(({metadata, spec}) => [metadata.name, spec.progressDeadlineSeconds]));
  expect(deadlines).toEqual({api: 300, keycloak: undefined, web: undefined});
});

test('E09_AC5 E09_AC7 Argo CD follows deployed/prod, corrects changes and removes what is not in Git any more', async () => {
  const objects = await objectsIn('argocd/prod.yaml');
  expect(objects.map(({kind, metadata}) => `${kind} ${metadata.name} in ${metadata.namespace}`).sort())
    .toEqual(['AppProject northgate in argocd', 'Application northgate in argocd']);
  const [{spec}] = ofKind(objects, 'Application');
  expect(spec.project).toBe('northgate');
  expect(spec.source).toMatchObject({targetRevision: 'deployed/prod', path: 'deploy/overlays/prod'});
  expect(spec.syncPolicy.automated).toMatchObject({prune: true, selfHeal: true});
  // Without the first, a version that fails has already deleted the configuration of the Nginx that runs.
  expect([...spec.syncPolicy.syncOptions].sort()).toEqual(['PruneLast=true', 'ServerSideApply=true']);
  // The second try takes the newest commit, so a rollback waits for one try at most.
  expect(spec.syncPolicy.retry).toMatchObject({limit: 1, refresh: true, backoff: {duration: '10s'}});
  // The namespace has the passwords and the data.
  const [namespace] = ofKind(await production(), 'Namespace');
  expect(annotation(namespace, 'sync-options')?.split(',')).toContain('Prune=false');
});

test('E09_AC7 the project allows only this repository, the namespace northgate and the kinds that production has', async () => {
  const objects = await objectsIn('argocd/prod.yaml');
  const [{spec}] = ofKind(objects, 'AppProject');
  const [application] = ofKind(objects, 'Application');
  const server = 'https://kubernetes.default.svc';
  expect(application.spec.destination).toEqual({server, namespace: NAMESPACE});
  expect(spec.destinations).toEqual([{server, namespace: NAMESPACE}]);
  // environment.sh writes the same address in both.
  expect(spec.sourceRepos).toEqual([application.spec.source.repoURL]);
  expect(spec.sourceRepos[0]).not.toContain('*');
  expect(spec.clusterResourceWhitelist).toEqual([{group: '', kind: 'Namespace', name: NAMESPACE}]);
  const key = ({group, kind}: {group: string; kind: string}) => `${group}/${kind}`;
  const rendered = (await production()).filter(({kind}) => kind !== 'Namespace').map((object) => key({group: groupOf(object), kind: object.kind}));
  expect(rendered).toContain('apps/Deployment');
  expect((spec.namespaceResourceWhitelist as {group: string; kind: string}[]).map(key).sort()).toEqual([...new Set(rendered)].sort());
});

test('E09_AC7 Argo CD has only its four parts, with digests and limits, and no way in from outside', async () => {
  const values = await valuesIn('argocd/values.yaml');
  expect(values.dex?.enabled).toBe(false);
  expect(values.notifications?.enabled).toBe(false);
  expect(values.applicationSet?.replicas).toBe(0);
  // The chart gives every part but Redis the first one, if a part has no other.
  expect(values.global?.image?.tag).toBe('v3.6.7@sha256:a7a33ec4006a976e962585ba7333777e5c065ba92e7860b4d5f8a91f6e826910');
  // Without it the chart takes Redis from the registry that refused GitHub (E30).
  expect(values.redis?.image?.repository).toBe('docker.io/library/redis');
  expect(values.redis?.image?.tag).toBe('8.6.4-alpine@sha256:2cc044fc5a07c9b701f8f1255a309ae9ad7856e694ac03513bf3648c01e40763');
  const parts = ['controller', 'server', 'repoServer', 'redis'];
  const tags = parts.flatMap((part) => values[part]?.image?.tag ?? []);
  expect(tags.filter((tag: string) => !tag.includes('@sha256:'))).toEqual([]);
  const missing = parts.flatMap((part) => {
    const {requests, limits} = values[part]?.resources ?? {};
    return Object.entries({'a CPU request': requests?.cpu, 'a memory request': requests?.memory, 'a memory limit': limits?.memory})
      .filter(([, value]) => !value).map(([setting]) => `${part}: ${setting}`);
  });
  expect(missing).toEqual([]);
  expect(['ClusterIP', undefined]).toContain(values.server?.service?.type);
  expect([values.server?.ingress?.enabled, values.server?.httproute?.enabled, values.server?.ingressGrpc?.enabled].filter(Boolean)).toEqual([]);
});

test('E09_AC7 every part of Argo CD has both probes, and the one that ends the controller waits long enough for a slow machine', async () => {
  const values = await valuesIn('argocd/values.yaml');
  // The chart has these two off for Redis, and the liveness of the controller. What nobody sets has the value of the chart.
  const controller = {httpPath: '/healthz', initialDelaySeconds: 10, periodSeconds: 30, successThreshold: 1};
  expect({...controller, ...values.controller?.livenessProbe}).toEqual({...controller, enabled: true, timeoutSeconds: 15, failureThreshold: 10});
  const redis = {initialDelaySeconds: 30, periodSeconds: 15, timeoutSeconds: 15, successThreshold: 1, failureThreshold: 5};
  for (const probe of ['livenessProbe', 'readinessProbe']) {
    expect({...redis, ...values.redis?.[probe]}, `Redis: ${probe}`).toEqual({...redis, enabled: true});
  }
  // The others have them from the chart.
  const off = ['controller', 'server', 'repoServer'].flatMap((part) => ['livenessProbe', 'readinessProbe'].filter((probe) => values[part]?.[probe]?.enabled === false));
  expect(off).toEqual([]);
});

test('E09_AC2 E09_AC5 Argo CD asks Git each minute, and never waits longer than 30 s before it corrects a change', async () => {
  const {configs} = await valuesIn('argocd/values.yaml');
  expect(configs?.cm).toMatchObject({'timeout.reconciliation': '60s', 'timeout.reconciliation.jitter': '0s'});
  expect(String(configs?.params?.['controller.self.heal.backoff.cap.seconds'])).toBe('30');
});

test('E09_AC7 the namespace of Argo CD is restricted, and its pods reach only the DNS, each other, Git and Kubernetes', async () => {
  const name = 'argocd';
  const objects = await objectsIn('argocd/namespace.yaml');
  const [namespace, ...others] = ofKind(objects, 'Namespace');
  expect([namespace.metadata.name, others]).toEqual([name, []]);
  expect(namespace.metadata.labels?.['pod-security.kubernetes.io/enforce']).toBe('restricted');
  expect(ofKind(objects, 'NetworkPolicy').map(({metadata}) => metadata.namespace)).toEqual([name]);
  // The chart denies what comes in, also between its own pods, except what each part needs.
  expect((await valuesIn('argocd/values.yaml')).global?.networkPolicy?.defaultDenyIngress).toBe(true);

  const internet: Place = {name: 'the internet', address: '203.0.113.10'};
  const redis = pod('Redis', {'app.kubernetes.io/name': 'argocd-redis'}, name);
  const dns: Place = {name: 'DNS', labels: {'k8s-app': 'kube-dns'}, namespace: namespaceLabels('kube-system')};
  const database = pod('the database', {'app.kubernetes.io/name': 'db'}, NAMESPACE);
  const targets: [Place, number][] = [
    [internet, 443], [internet, 6443], [internet, 80], [internet, 22], [internet, 8080], [redis, 6379], [dns, 53], [dns, 9153], [database, 5432],
  ];
  for (const from of [pod('the repository server', {'app.kubernetes.io/name': 'argocd-repo-server'}, name), pod('a pod without labels', {}, name)]) {
    expect(targets.filter(([to, port]) => allows(objects, from, to, port, 'TCP', name)).map(([to, port]) => `${to.name} ${port}`), from.name)
      .toEqual(['the internet 443', 'the internet 6443', 'the internet 80', 'Redis 6379', 'DNS 53']);
    expect(allows(objects, from, dns, 53, 'UDP', name)).toBe(true);
  }
});

test('E09_AC7 the chart of Argo CD is the one that was tried, by its digest', () => {
  const texts = code();
  for (const text of ['oci://ghcr.io/argoproj/argo-helm/argo-cd', 'sha256:2709b205f2cc5c2e9e013e2c7bb47b6ae295978e4a2bbcd02778862ecbdcaca3']) {
    expect(texts.some((one) => one.includes(text)), text).toBe(true);
  }
});
