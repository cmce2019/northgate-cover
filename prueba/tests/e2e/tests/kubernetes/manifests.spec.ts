import {expect, test} from '@playwright/test';
import {expectProblem, type Answer} from '../errors/problem';
import {configurationOfCompose, configurationOfGateway, withNginx} from './nginx';
import {allows, namespaceLabels, pod, type Place} from './policies';
import {
  code, composeServices, containersOf, errorsIn, errorsOfCompose, expression, EXTENSIONS, filesOfDeploy, GATEWAY_TAGS, JWK_SET_URI, loginAddresses,
  LOGIN_CLOSED, LOGIN_CLOSED_WITH_EXTENSION, LOGIN_OPEN, missingSettings, NAMESPACE, ofKind, OWN_IMAGES, read, render, workload, workloads, type Container, type KubeObject,
} from './manifests';

// deploy/ without a cluster. They need only Docker, so they run in every ./verify.sh.
test.describe.configure({timeout: 3 * 60_000});

/** The port in them is only known when the cluster is created. */
const ADDRESSES = ['KC_HOSTNAME', 'NORTHGATE_URL', 'OIDC_ISSUER_URI'];
const COMPOSE_NAMES = {db: 'StatefulSet', migrations: 'Job', api: 'Deployment', keycloak: 'Deployment', web: 'Deployment'} as const;
type Name = keyof typeof COMPOSE_NAMES;
const NAMES = Object.keys(COMPOSE_NAMES) as Name[];

// One render for all tests of a worker. A failure is the one of the test that asks for it.
const renders = new Map<string, Promise<KubeObject[]>>();
function objects(folder: Parameters<typeof render>[0] = 'overlays/local'): Promise<KubeObject[]> {
  const made = renders.get(folder) ?? render(folder);
  renders.set(folder, made);
  return made;
}
const named = async (name: Name) => workload(await objects(), COMPOSE_NAMES[name], name);

/** The container with the program of the workload: it has the name or the image of the workload, or is the only one. */
async function container(name: Name): Promise<Container> {
  const {pod: {containers}} = await named(name);
  const found = containers.length === 1 ? containers : containers.filter((one) => one.name === name);
  expect(found.length, `the container of ${name}`).toBe(1);
  return found[0];
}

/** The variable comes from the ConfigMap that `create` makes, and has no value here. */
function expectFromConfigMap({env = [], envFrom = []}: Container, variable: string): void {
  const set = env.find((entry) => entry.name === variable);
  expect(set?.value, `${variable} in the manifests`).toBeUndefined();
  const fromAll = set === undefined && envFrom.some(({configMapRef}) => configMapRef !== undefined);
  expect(set?.valueFrom?.configMapKeyRef !== undefined || fromAll, `${variable} comes from a ConfigMap`).toBe(true);
}

test('E06_AC2 the namespace enforces the Pod Security Standard restricted, and every workload is in it', async () => {
  const [namespace, ...others] = ofKind(await objects(), 'Namespace');
  expect([namespace?.metadata.name, others]).toEqual([NAMESPACE, []]);
  expect(namespace.metadata.labels?.['pod-security.kubernetes.io/enforce']).toBe('restricted');
  const all = await objects();
  expect(workloads(all).map(({kind, name}) => `${kind} ${name}`).sort())
    .toEqual(NAMES.map((name) => `${COMPOSE_NAMES[name]} ${name}`).sort());
  const elsewhere = ofKind(all, ...Object.values(COMPOSE_NAMES), 'Service', 'NetworkPolicy', 'Gateway', 'HTTPRoute')
    .filter(({metadata}) => metadata.namespace !== NAMESPACE).map(({kind, metadata}) => `${kind} ${metadata.name}`);
  expect(elsewhere, 'objects outside the namespace').toEqual([]);
});

test('E06_AC2 every container has requests, a memory limit, a read-only root and the settings of restricted, and probes if it keeps running', async () => {
  const all = workloads(await objects());
  expect(all.length).toBeGreaterThan(0);
  expect(all.flatMap(({kind, name, pod: spec}) => missingSettings(name, spec, kind === 'Job'))).toEqual([]);
  // None of ours talks to Kubernetes.
  expect(all.filter(({pod: spec}) => spec.automountServiceAccountToken !== false).map(({name}) => name), 'with a token of Kubernetes').toEqual([]);
});

test('E06_AC2 the liveness of the API does not look at the database, and its readiness does', async () => {
  const api = await container('api');
  expect(api.livenessProbe?.httpGet?.path).toBe('/api/v1/health/liveness');
  expect(api.readinessProbe?.httpGet?.path).toBe('/api/v1/health/readiness');
});

test('E06_AC2 a change of the API stops no pod before another one is ready, and lets the gateway stop sending first', async () => {
  const {spec} = await named('api');
  expect(spec.replicas).toBe(2);
  expect(String(spec.strategy?.rollingUpdate?.maxUnavailable)).toMatch(/^0%?$/);
  expect((await container('api')).lifecycle?.preStop).toEqual({sleep: {seconds: 5}});
});

test('E06_AC2 the overlay changes only configuration, replicas, resources and images', async () => {
  // A name that Kustomize makes from the content of a ConfigMap changes with its configuration.
  const withoutSuffix = (text: string, names: string[]): string =>
    names.reduce((result, name) => result.replaceAll(`"${name}"`, `"${name.replace(/-[a-z0-9]{10}$/, '')}"`), text);
  const fixed = (all: KubeObject[]): Record<string, unknown> => {
    const maps = ofKind(all, 'ConfigMap').map(({metadata}) => metadata.name);
    const rest = all.filter(({kind}) => kind !== 'ConfigMap')
      .map((object) => JSON.parse(withoutSuffix(JSON.stringify(object), maps)) as KubeObject);
    for (const {spec, pod: {containers, initContainers = []}} of workloads(rest)) {
      delete spec.replicas;
      for (const one of [...containers, ...initContainers] as Partial<Container>[]) {
        delete one.resources;
        delete one.image;
        delete one.env;
      }
    }
    return Object.fromEntries(rest.map((object) => [`${object.kind} ${object.metadata.name}`, object]));
  };
  expect(fixed(await objects())).toEqual(fixed(await objects('base')));
});

test('E06_AC1 each workload has the program, the variables and the writable folders of compose.yaml', async () => {
  const compose = await composeServices();
  for (const name of NAMES) {
    const {command, entrypoint, environment, tmpfs = []} = compose[name];
    const one = await container(name);
    const line = [...(one.command ?? []), ...(one.args ?? [])];
    if (entrypoint) {
      expect(line, `the command of ${name}`).toEqual(entrypoint);
    } else if (command) {
      // With or without the program that the image starts first.
      expect(line.slice(-command.length), `the command of ${name}`).toEqual(command);
    }
    const {pod: {volumes = []}} = await named(name);
    const writable = (one.volumeMounts ?? []).filter((mount) => volumes.some((volume) => volume.name === mount.name && volume.emptyDir))
      .map(({mountPath}) => mountPath);
    expect(writable, `the emptyDir folders of ${name}`).toEqual(expect.arrayContaining(tmpfs.map((folder) => folder.split(':')[0])));
    for (const [variable, value] of Object.entries(environment ?? {})) {
      const set = one.env?.find((entry) => entry.name === variable);
      if (value === null) {
        continue; // Only passed on if somebody sets it.
      }
      if (value.startsWith('password:')) {
        expect(set?.valueFrom?.secretKeyRef?.key, `${name}: the Secret of ${variable}`).toMatch(/\w/);
      } else if (ADDRESSES.includes(variable)) {
        expectFromConfigMap(one, variable);
      } else {
        expect(set?.value, `${name}: ${variable}`).toBe(value);
      }
    }
  }
});

test('E06_AC1 the API has the two addresses with which it checks the tokens, and no agent of its own', async () => {
  const api = await container('api');
  expectFromConfigMap(api, 'OIDC_ISSUER_URI');
  expect(api.env?.find(({name}) => name === 'OIDC_JWK_SET_URI')?.value).toBe(JWK_SET_URI);
  expect(api.env?.map(({name}) => name).filter((name) => name.startsWith('NORTHGATE_AGENT_')), 'variables that nothing reads').toEqual([]);
});

// The Service called db would give the API DB_PORT=tcp://..., which it reads as the port of the database.
test('E06_AC1 no workload gets the variables that Kubernetes makes for each service', async () => {
  const all = workloads(await objects());
  expect(all.length).toBeGreaterThan(0);
  expect(all.filter(({pod: spec}) => spec.enableServiceLinks !== false).map(({name}) => name)).toEqual([]);
});

test('E06_AC6 the API has the password of its own user, and never the one of the owner of the tables', async () => {
  const keyOf = async (name: Name, variable: string) => (await container(name)).env?.find((one) => one.name === variable)?.valueFrom?.secretKeyRef;
  const [owner, user] = [await keyOf('migrations', 'DB_PASSWORD'), await keyOf('migrations', 'DB_APP_PASSWORD')];
  expect(owner).toBeDefined();
  expect(user).toBeDefined();
  expect(user).not.toEqual(owner);
  expect(await keyOf('db', 'POSTGRES_PASSWORD')).toEqual(owner);
  expect(await keyOf('api', 'DB_PASSWORD')).toEqual(user);
  const api = await container('api');
  expect((api.env ?? []).map(({valueFrom}) => valueFrom?.secretKeyRef).filter((key) => key?.key === owner!.key)).toEqual([]);
  expect((api.envFrom ?? []).filter(({secretRef}) => secretRef), 'every key of a Secret').toEqual([]);
});

test('E06_AC6 no Secret and no value of a password is in deploy/', async () => {
  const all = [...await objects(), ...await objects('base')];
  expect(ofKind(all, 'Secret').map(({metadata}) => metadata.name)).toEqual([]);
  const literal = workloads(all).flatMap(({name, pod: spec}) => containersOf(spec).flatMap(({env = []}) =>
    env.filter((one) => /password|secret|token/i.test(one.name) && one.value !== undefined).map((one) => `${name}: ${one.name}`)));
  expect(literal, 'variables with a password in the manifests').toEqual([]);
  // Also in a file that no kustomization.yaml names yet. The script makes its Secret from random values.
  const files = filesOfDeploy().filter((file) => /\.(ya?ml|json|env)$/.test(file));
  expect(files.length).toBeGreaterThan(0);
  expect(files.filter((file) => /^\s*-?\s*["']?kind["']?:\s*["']?Secret\b|secretGenerator/m.test(read(file)))).toEqual([]);
});

test('E06_AC1 every image has a digest except our own three, and nothing is latest', async () => {
  const images = [...await objects(), ...await objects('base')].flatMap((object) =>
    workloads([object]).flatMap(({pod: spec}) => containersOf(spec).map(({image}) => image)));
  // In base the image can have no tag yet, or the one that the script replaces.
  const isOwn = (image: string) => OWN_IMAGES.includes(image.replace(/:local$/, ''));
  const inFiles = filesOfDeploy().flatMap((file) =>
    [...read(file).matchAll(/^[ \t-]*["']?image["']?:[ \t]*["']?([^\s"'#{]+)/gm)].map(([, image]) => image));
  expect([...images, ...inFiles].filter((image) => !isOwn(image) && !/@sha256:[0-9a-f]{64}$/.test(image))).toEqual([]);
  const local = workloads(await objects()).flatMap(({pod: spec}) => containersOf(spec).map(({image}) => image)).filter(isOwn);
  expect([...new Set(local)].sort()).toEqual(OWN_IMAGES.map((image) => `${image}:local`));
  expect((await container('db')).image).toBe((await composeServices())['db'].image);
  expect(filesOfDeploy().filter((file) => /:latest\b/.test(read(file)))).toEqual([]);
});

test('E06_AC1 the versions are the ones that were tried, and the images of the gateway have their digest', () => {
  const texts = code();
  for (const version of [
    'kindest/node:v1.37.0@sha256:a1ed56cfb0e7b93589bdf97c8cd566405a265939e3620fc4f5de89adff580ae5',
    'oci://ghcr.io/nginx/charts/nginx-gateway-fabric',
    'sha256:d3d065faf571ca34f410de7857969ecbdfa0c129f0704dd99b2fd5b24747fcd3',
    'gateway.networking.k8s.io/bundle-version: v1.7.0',
    ...Object.values(GATEWAY_TAGS),
  ]) {
    expect(texts.some((text) => text.includes(version)), version).toBe(true);
  }
  // The version without its digest, in the values or in an option of Helm.
  expect(texts.flatMap((text) => text.match(/\btag["']?[:=]\s*["']?2\.9\.2(?!@sha256:).*/g) ?? [])).toEqual([]);
});

test('E06_AC1 the script works with any Docker, and names no socket and no context', () => {
  expect(filesOfDeploy()).toContain('deploy/cluster.sh');
  const code = read('deploy/cluster.sh').split('\n').filter((line) => !/^\s*#/.test(line)).join('\n');
  expect(code).not.toMatch(/docker\.sock|colima|desktop-linux|docker\s+context\s+use|docker\s+(--context|-c)\b|DOCKER_CONTEXT=/i);
});

test('E06_AC1 E06_AC8 the node has its port only at 127.0.0.1, and the marks of its checkout and of its try', () => {
  const file = 'deploy/overlays/local/kind.yaml';
  const lines = read(file).split('\n').filter((line) => line.trim() !== '' && !/^\s*#/.test(line));
  const depth = (line: string): number => line.search(/\S/);
  /** The entries of a list, as text: nothing here reads YAML. */
  const entries = (list: string): string[][] => {
    const start = lines.findIndex((line) => line.trim() === `${list}:`);
    expect(start, `${list} in ${file}`).toBeGreaterThan(-1);
    const rest = lines.slice(start + 1);
    const end = rest.findIndex((line) => depth(line) < depth(lines[start]) || (depth(line) === depth(lines[start]) && !line.trim().startsWith('- ')));
    return rest.slice(0, end === -1 ? undefined : end).join('\n').split(/^ *- /m).slice(1)
      .map((entry) => entry.replaceAll(/["']/g, '').split('\n').map((line) => line.trim()).filter(Boolean).sort());
  };
  expect(lines.filter((line) => /\brole:/.test(line)), 'nodes').toHaveLength(1);
  expect(entries('extraPortMappings')).toEqual([['containerPort: 30080', 'hostPort: HOST_PORT', 'listenAddress: 127.0.0.1']]);
  expect(entries('extraMounts')).toEqual([
    ['containerPath: /northgate-checkout-CHECKOUT', 'hostPath: /dev/null', 'readOnly: true'],
    ['containerPath: /northgate-try-TRY', 'hostPath: /dev/null', 'readOnly: true'],
  ]);
});

test('E06_AC3 the policies deny everything in and out except the allowed traffic', async () => {
  const all = await objects();
  const ours = await Promise.all(NAMES.map(async (name) => pod(name, (await named(name)).labels)));
  const unlabelled = pod('a pod without labels', {});
  const internet: Place = {name: 'the internet', address: '203.0.113.10'};
  const elsewhere = pod('a pod of another namespace', {app: 'other'}, 'default');
  const ports: Record<Name, number> = {db: 5432, api: 8080, keycloak: 8080, web: 8080, migrations: 8080};

  const open: string[] = [];
  for (const from of [...ours, unlabelled, elsewhere, internet]) {
    for (const to of [...ours, unlabelled, elsewhere, internet]) {
      if (from !== to && [from, to].some((place) => ours.includes(place) || place === unlabelled)) {
        const port = ports[to.name as Name] ?? 443;
        open.push(...(allows(all, from, to, port) ? [`${from.name} to ${to.name}`] : []));
      }
    }
  }
  expect(open.sort()).toEqual(['api to db', 'api to keycloak', 'migrations to db']);
  // Only its port, and nothing between two pods of the same kind.
  for (const [from, to, port] of [['api', 'db', 22], ['api', 'keycloak', 9000], ['migrations', 'db', 8080], ['db', 'db', 5432], ['api', 'api', 8080]] as const) {
    expect(allows(all, ours[NAMES.indexOf(from)], ours[NAMES.indexOf(to)], port), `${from} to ${to}, port ${port}`).toBe(false);
  }

  const dns: Place = {name: 'DNS', labels: {'k8s-app': 'kube-dns'}, namespace: namespaceLabels('kube-system')};
  for (const from of [...ours, unlabelled]) {
    for (const protocol of ['UDP', 'TCP']) {
      expect(allows(all, from, dns, 53, protocol), `${from.name} to the DNS, ${protocol}`).toBe(true);
    }
  }
});

test('E06_AC1 traffic comes in only through Gateway API', async () => {
  const all = await objects();
  expect(ofKind(all, 'Gateway').length, 'gateways').toBe(1);
  expect(ofKind(all, 'HTTPRoute').length, 'routes').toBeGreaterThan(0);
  expect(ofKind(all, 'Ingress', 'IngressClass').map(({metadata}) => metadata.name)).toEqual([]);
  expect(ofKind(all, 'Service').filter(({spec}) => !['ClusterIP', undefined].includes(spec.type)).map(({metadata}) => metadata.name)).toEqual([]);
  const hostPorts = workloads(all).flatMap(({name, pod: spec}) =>
    containersOf(spec).filter((one: any) => (one.ports ?? []).some((port: any) => port.hostPort)).map(() => name));
  expect(hostPorts, 'ports of the node').toEqual([]);
});

test('E06_AC4 the route of the login has exactly the addresses of nginx/default.conf', async () => {
  const toKeycloak = ofKind(await objects(), 'HTTPRoute').flatMap(({spec}) => spec.rules as any[])
    .filter((rule) => (rule.backendRefs ?? []).some((backend: {name: string}) => backend.name === 'keycloak'));
  const matches = toKeycloak.flatMap((rule) => (rule.matches ?? []) as {path?: {type?: string; value: string}}[]);
  expect(matches.length, 'matches of the login').toBeGreaterThan(0);
  expect(matches.filter(({path}) => path?.type !== 'RegularExpression')).toEqual([]);
  // The gateway adds the ^ itself, and refuses an expression that starts with it or has one of these characters.
  expect(matches.map(({path}) => path!.value).filter((value) => !/^\/[^\s{};]*$/.test(value))).toEqual([]);
  const lists = matches.map(({path}) => expression(path!.value));
  const compose = loginAddresses();
  for (const address of [...LOGIN_OPEN, ...LOGIN_CLOSED, `${LOGIN_OPEN[0]}\n`]) {
    expect({address, open: lists.some((list) => list.test(address))}).toEqual({address, open: compose.test(address)});
  }
  expect(LOGIN_OPEN.filter((address) => !compose.test(address)), 'open with Compose').toEqual([]);
  expect(LOGIN_CLOSED.filter((address) => compose.test(address)), 'closed with Compose').toEqual([]);
  // The same words in both, whatever each engine needs around them.
  const words = (text: string) => text.match(/[a-z][a-z-]+/gi)?.sort();
  expect(words(matches.map(({path}) => path!.value).join(' '))).toEqual(words(compose.source));
});

test('E06_AC4 the errors of the gateway have the texts of nginx/default.conf', async () => {
  const snippets = ofKind(await objects(), 'SnippetsPolicy', 'SnippetsFilter')
    .flatMap(({spec}) => (spec.snippets as {value: string}[]).map(({value}) => value));
  const unique = [...new Set(snippets.flatMap(errorsIn).map((error) => JSON.stringify(error)))].map((text) => JSON.parse(text) as unknown);
  const expected = errorsOfCompose();
  expect(unique).toHaveLength(expected.length);
  expect(unique).toEqual(expect.arrayContaining(expected));
});

/** Everything of an answer except its ID, which is another one each time. */
const withoutId = ({status, headers, body}: Answer) =>
  ({status, type: headers['content-type'], body: body.replaceAll(headers['x-correlation-id'], 'the ID')});
const LIMITED = 600;

for (const {name, configuration} of [
  // The first one proves that the test asks for what Compose really answers.
  {name: 'Compose', configuration: async () => configurationOfCompose()},
  {name: 'the gateway', configuration: async () => configurationOfGateway(await objects())},
]) {
  test(`E06_AC4 every error that Nginx writes itself has its type at ${name}, whatever the address ends with`, async () => {
    await withNginx(await configuration(), async (ask) => {
      const expectErrors = async (paths: string[], status: number, code: string) => {
        const answers = await ask(...paths);
        const expected = errorsOfCompose().find((error) => error.body['code'] === code)!;
        // All at once, so that a failure names each address that is wrong.
        const found = paths.map((path, index) => {
          const answer = withoutId(answers[index]);
          return {path, ...answer, body: answer.body.startsWith('{') ? JSON.parse(answer.body) as unknown : answer.body};
        });
        expect(found).toEqual(paths.map((path) =>
          ({path, status, type: 'application/problem+json', body: {...expected.body, correlationId: 'the ID'}})));
        answers.forEach((answer) => expectProblem(answer, status, code));
      };
      await expectErrors(['/api', ...LOGIN_CLOSED, ...LOGIN_CLOSED_WITH_EXTENSION], 404, 'NOT_FOUND');
      // Nobody is behind this Nginx. Fewer than the 100 of the limit.
      const open = EXTENSIONS.flatMap((extension) => [`/api/v1/x${extension}`, `/auth/resources/x/x${extension}`]);
      await expectErrors(open, 503, 'SERVICE_UNAVAILABLE');

      for (const folder of ['/api/v1', '/auth/resources/x']) {
        const answers = await ask(...Array.from({length: LIMITED}, (_, index) => `${folder}/x${EXTENSIONS[index % EXTENSIONS.length]}`));
        const limited = answers.map((answer, index) => ({answer, extension: EXTENSIONS[index % EXTENSIONS.length]})).filter(({answer}) => answer.status === 429);
        expect(new Set(limited.map(({extension}) => extension)), `endings over the limit in ${folder}`).toEqual(new Set(EXTENSIONS));
        limited.forEach(({answer, extension}) => {
          expect(answer.headers['content-type'], `429 of ${folder}/x${extension}`).toBe('application/problem+json');
          expectProblem(answer, 429, 'RATE_LIMITED');
        });
      }
    });
  });
}
