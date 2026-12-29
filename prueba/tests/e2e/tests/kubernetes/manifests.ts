import {chmodSync, existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join, relative, resolve} from 'node:path';
import {expect} from '@playwright/test';
import {Checkout, docker, execute} from '../checkout';
import {byName} from '../order';

export const ROOT = resolve(__dirname, '../../../../..');
export const DEPLOY = join(ROOT, 'extras/deploy');
export const NAMESPACE = 'northgate';
/** Where the API reads the keys of the tokens, without the gateway in between. */
export const JWK_SET_URI = 'http://keycloak:8080/auth/realms/northgate/protocol/openid-connect/certs';
/** The chart of the gateway names its two images only by tag, so the tag in the Helm values has the digest. */
export const GATEWAY_TAGS = {
  control: '2.9.2@sha256:f877c4b0d6316a001cf8e204300e56aa1d8b5ff718f118c589e0cd7a551cfd8d',
  nginx: '2.9.2@sha256:e9b59a26f1aabc542ab363f4142911f0a631f20d53fbf385f78fcee636cdb389',
};
export const OWN_IMAGES = ['northgate-api', 'northgate-keycloak', 'northgate-web'];
const KUBECTL = 'registry.k8s.io/kubectl:v1.37.0@sha256:5ed410ebac5dc976cc717098994dcdb29bbbd38f6bd65f582311f5be4ba719cf';

/** A copy of the checkout with a commit, which `cluster.sh` needs for the tag of the images. Without it the script would stop there. */
export async function gitCheckout(): Promise<Checkout> {
  const checkout = new Checkout();
  const git = ['-C', checkout.path, '-c', 'user.name=Test', '-c', 'user.email=test@example.com', '-c', 'commit.gpgsign=false', '-c', 'core.hooksPath=/dev/null'];
  for (const args of [['init', '--quiet'], ['commit', '--quiet', '--allow-empty', '-m', 'Base']]) {
    const {code, output} = await execute('git', [...git, ...args]);
    expect(code, output).toBe(0);
  }
  return checkout;
}

/* Only the fields that the tests read. The rest of an object is unknown, and a test that prints it shows everything. */
export type Labels = Record<string, string>;
export type Metadata = {
  name: string; namespace?: string; uid?: string; labels?: Labels; annotations?: Labels; creationTimestamp?: string; generation?: number;
};
export type KubeObject = {apiVersion: string; kind: string; metadata: Metadata; spec?: any; status?: any; data?: Labels; stringData?: Labels};
export type EnvVar = {name: string; value?: string; valueFrom?: {secretKeyRef?: {name: string; key: string}; configMapKeyRef?: {name: string; key: string}}};
export type Probe = {httpGet?: {path?: string}};
export type Container = {
  name: string; image: string; command?: string[]; args?: string[]; env?: EnvVar[]; envFrom?: {secretRef?: {name: string}; configMapRef?: {name: string}}[];
  resources?: {requests?: Labels; limits?: Labels}; readinessProbe?: Probe; livenessProbe?: Probe; lifecycle?: {preStop?: unknown};
  restartPolicy?: string; volumeMounts?: {name: string; mountPath: string}[];
  securityContext?: {
    readOnlyRootFilesystem?: boolean; allowPrivilegeEscalation?: boolean; privileged?: boolean; runAsNonRoot?: boolean; runAsUser?: number;
    runAsGroup?: number; capabilities?: {add?: string[]; drop?: string[]}; seccompProfile?: {type: string};
  };
};
export type PodSpec = {
  containers: Container[]; initContainers?: Container[]; automountServiceAccountToken?: boolean; enableServiceLinks?: boolean; restartPolicy?: string;
  securityContext?: {runAsNonRoot?: boolean; runAsUser?: number; runAsGroup?: number; seccompProfile?: {type: string}};
  volumes?: {name: string; emptyDir?: object}[];
};
export type Workload = {kind: string; name: string; labels: Labels; spec: any; pod: PodSpec};

/** The objects of a folder of `extras/deploy/`, or of a copy of it, made by the kubectl of a container, so that the machine needs only Docker. */
export function render(
  folder: 'base' | 'overlays/local' | 'overlays/dev' | 'overlays/prod' | 'aks/overlays/prod/page' | 'aks/overlays/prod/backend', deploy = DEPLOY,
): Promise<KubeObject[]> {
  return toObjects(folder, '-k', deploy);
}

/** The objects of one file of `extras/deploy/`. */
export const objectsIn = (file: string): Promise<KubeObject[]> => toObjects(file, '-f', DEPLOY);

async function toObjects(path: string, option: '-k' | '-f', deploy: string): Promise<KubeObject[]> {
  expect(existsSync(join(deploy, path)), `extras/deploy/${path} exists`).toBe(true);
  // `patch --local` with nothing to change is the way of kubectl to write JSON without a cluster.
  // On Linux a container with a network can break a page that another test loads (E05).
  const id = await docker('create', '--network', 'none', KUBECTL, 'patch', '--local', option, `/deploy/${path}`, '--type=merge', '-p', '{}', '-o', 'json');
  try {
    // A mount does not work where the evals run.
    await docker('cp', deploy, `${id}:/deploy`);
    const {code, stdout, output} = await execute('docker', ['start', '--attach', id]);
    expect(code, output).toBe(0);
    // One JSON after another, and each one starts and ends at the beginning of a line.
    const objects = stdout.split(/^(?=\{$)/m).filter((text) => text.trim() !== '').map((text) => JSON.parse(text) as KubeObject);
    expect(objects.length, `objects of extras/deploy/${path}`).toBeGreaterThan(0);
    return objects;
  } finally {
    await docker('rm', '--force', id);
  }
}

/** Helm values. kubectl reads only objects, so they become a field of one. */
export async function valuesIn(file: string): Promise<any> {
  const folder = mkdtempSync(join(tmpdir(), 'northgate-values-'));
  try {
    const lines = readFileSync(join(DEPLOY, file), 'utf8').split('\n').filter((line) => line !== '---').map((line) => (line === '' ? '' : `  ${line}`));
    writeFileSync(join(folder, 'values.yaml'), ['apiVersion: v1', 'kind: Values', 'metadata: {name: values}', 'values:', ...lines].join('\n'), {mode: 0o644});
    chmodSync(folder, 0o755);
    const [object] = await toObjects('values.yaml', '-f', folder);
    return (object as KubeObject & {values: unknown}).values;
  } finally {
    rmSync(folder, {recursive: true, force: true});
  }
}

export const ofKind = (objects: KubeObject[], ...kinds: string[]): KubeObject[] => objects.filter(({kind}) => kinds.includes(kind));

const TEMPLATES: Record<string, (object: KubeObject) => any> = {
  Deployment: ({spec}) => spec.template, StatefulSet: ({spec}) => spec.template, DaemonSet: ({spec}) => spec.template,
  ReplicaSet: ({spec}) => spec.template, Job: ({spec}) => spec.template, CronJob: ({spec}) => spec.jobTemplate.spec.template,
  Pod: (pod) => pod,
};

export function workloads(objects: KubeObject[]): Workload[] {
  return ofKind(objects, ...Object.keys(TEMPLATES)).map((object) => {
    const template = TEMPLATES[object.kind](object);
    return {kind: object.kind, name: object.metadata.name, labels: template.metadata?.labels ?? {}, spec: object.spec, pod: template.spec};
  });
}

export function workload(objects: KubeObject[], kind: string, name: string): Workload {
  const found = workloads(objects).filter((one) => one.kind === kind && one.name === name);
  expect(found.length, `${kind} ${name}`).toBe(1);
  return found[0];
}

/** Every container, also the ones that run before the others. */
export const containersOf = (pod: PodSpec): Container[] => [...(pod.initContainers ?? []), ...pod.containers];

/** A container that keeps running. One that ends has no probes: Kubernetes does not allow them. */
export const keepsRunning = (pod: PodSpec, container: Container, isJob: boolean): boolean =>
  !isJob && (pod.containers.includes(container) || container.restartPolicy === 'Always');

/** The file of the page that says where its login is. It is in the image, from `public/`. */
export const LOGIN_FILE = '/usr/share/nginx/html/login.json';
export type Mount = {name: string; mountPath: string; subPath?: string};
export type Volume = {name: string; configMap?: {name: string; defaultMode?: number}};

const onlyHas = (value: object, ...keys: string[]): boolean => Object.keys(value).every((key) => keys.includes(key));

/**
 * The objects without the login.json of an overlay (E26_AC3): one ConfigMap with only this file, its volume in `web` and its mount over the file of
 * the image. With anything more in one of the three, all of them stay, and a comparison names them.
 */
export function withoutOwnLogin(objects: KubeObject[]): KubeObject[] {
  const copy = structuredClone(objects);
  const [container, ...others] = containersOf(workload(copy, 'Deployment', 'web').pod);
  const {pod: spec} = workload(copy, 'Deployment', 'web');
  const [mounts, volumes] = [(container.volumeMounts ?? []) as Mount[], (spec.volumes ?? []) as Volume[]];
  const mount = mounts.find(({mountPath}) => mountPath === LOGIN_FILE);
  const volume = volumes.find(({name}) => name === mount?.name);
  const map = copy.find(({kind, metadata}) => kind === 'ConfigMap' && metadata.name === volume?.configMap?.name);
  const isOnlyTheFile = others.length === 0 && mount?.subPath !== undefined && volume?.configMap && map
    && onlyHas(mount, 'name', 'mountPath', 'subPath') && onlyHas(volume, 'name', 'configMap') && onlyHas(volume.configMap, 'name')
    && onlyHas(map, 'apiVersion', 'kind', 'metadata', 'data') && onlyHas(map.metadata, 'name', 'namespace', 'labels')
    && onlyHas(map.metadata.labels ?? {}, 'northgate.dev/step') && Object.keys(map.data ?? {}).join() === mount.subPath;
  if (!isOnlyTheFile) {
    return copy;
  }
  container.volumeMounts = mounts.filter((one) => one !== mount);
  spec.volumes = volumes.filter((one) => one !== volume);
  return copy.filter((one) => one !== map);
}

/** What E06_AC2 requires of the containers of a pod and this one does not have. Empty is correct. */
export function missingSettings(name: string, pod: PodSpec, isJob: boolean): string[] {
  return containersOf(pod).flatMap((container) => {
    const {resources, securityContext: own} = container;
    const wanted: Record<string, boolean> = {
      'a CPU request': Boolean(resources?.requests?.['cpu']),
      'a memory request': Boolean(resources?.requests?.['memory']),
      'a memory limit': Boolean(resources?.limits?.['memory']),
      'a read-only root file system': own?.readOnlyRootFilesystem === true,
      'no user root': (own?.runAsNonRoot ?? pod.securityContext?.runAsNonRoot) === true
        && (own?.runAsUser ?? pod.securityContext?.runAsUser) !== 0,
      'no privilege escalation': own?.allowPrivilegeEscalation === false && own.privileged !== true,
      'no capabilities': own?.capabilities?.drop?.includes('ALL') === true && (own.capabilities.add ?? []).length === 0,
      'the seccomp profile RuntimeDefault': (own?.seccompProfile ?? pod.securityContext?.seccompProfile)?.type === 'RuntimeDefault',
    };
    if (keepsRunning(pod, container, isJob)) {
      wanted['a readiness probe'] = container.readinessProbe !== undefined;
      wanted['a liveness probe'] = container.livenessProbe !== undefined;
    }
    return Object.entries(wanted).filter(([, isThere]) => !isThere).map(([setting]) => `${name}/${container.name}: ${setting}`);
  });
}

/** What an overlay must not change (rule 2 of kubernetes.md): everything except configuration, replicas, resources and images. */
export function fixedPart(all: KubeObject[]): Record<string, unknown> {
  // A name that Kustomize makes from the content of a ConfigMap changes with its configuration.
  const withoutSuffix = (text: string, names: string[]): string =>
    names.reduce((result, name) => result.replaceAll(`"${name}"`, `"${name.replace(/-[a-z0-9]{10}$/, '')}"`), text);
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
}

export type ComposeService = {
  image?: string; command?: string[] | null; entrypoint?: string[] | null; environment?: Record<string, string | null>; tmpfs?: string[];
};

/** `compose.yaml` as Docker reads it. The passwords have a value that shows where they go. */
export async function composeServices(): Promise<Record<string, ComposeService>> {
  const secrets = Object.fromEntries(PASSWORDS.map((name) => [name, `password:${name}`]));
  const {code, stdout, output} = await execute('docker', ['compose', '--file', join(ROOT, 'compose.yaml'), 'config', '--format', 'json'], {
    env: {...process.env, NORTHGATE_AGENT_ID: undefined, NORTHGATE_AGENT_NAME: undefined, NORTHGATE_TIME_ZONE: undefined, WEB_PORT: undefined, ...secrets},
  });
  expect(code, output).toBe(0);
  return (JSON.parse(stdout) as {services: Record<string, ComposeService>}).services;
}

/** The variables of `run.sh` with a password. */
export const PASSWORDS = ['DB_PASSWORD', 'DB_APP_PASSWORD', 'AGENT_A_PASSWORD', 'AGENT_B_PASSWORD'];

export function filesOfDeploy(folder = DEPLOY): string[] {
  expect(existsSync(DEPLOY), 'the folder extras/deploy/ exists').toBe(true);
  return readdirSync(folder, {withFileTypes: true, recursive: true})
    .filter((entry) => entry.isFile()).map((entry) => relative(ROOT, join(entry.parentPath, entry.name)));
}

/** The files that are used, without their comments: a version that is only in a text for people changes nothing. */
export const code = (): string[] => filesOfDeploy().filter((file) => !file.endsWith('.md'))
  .map((file) => read(file).split('\n').filter((line) => !/^\s*#/.test(line)).join('\n'));

export const read = (file: string): string => readFileSync(join(ROOT, file), 'utf8');

export type NginxError = {status: number; body: Record<string, unknown>};
const NGINX = 'prueba/src/frontend/nginx/default.conf';

/** Every error that a text with the configuration of Nginx writes itself. */
export function errorsIn(configuration: string): NginxError[] {
  return [...configuration.matchAll(/return (\d{3}) '(\{.*?\})';/gs)]
    .map(([, status, body]) => ({status: Number(status), body: JSON.parse(body) as Record<string, unknown>}));
}

export function errorsOfCompose(): NginxError[] {
  const errors = errorsIn(read(NGINX));
  expect(errors.map(({body}) => body['code'] as string).sort(byName)).toEqual(
    ['MALFORMED_REQUEST', 'METHOD_NOT_ALLOWED', 'NOT_FOUND', 'RATE_LIMITED', 'SERVICE_UNAVAILABLE']);
  return errors;
}

/** The addresses of Keycloak that Nginx opens with Compose. */
export function loginAddresses(): RegExp {
  const found = [...read(NGINX).matchAll(/location ~ "(\^\/auth\/[^"]+)"/g)];
  expect(found.length, 'lists of the login in default.conf').toBe(1);
  return expression(found[0][1]);
}

/** An expression of Nginx or Go in JavaScript, which has no `\z`. */
export const expression = (text: string): RegExp => new RegExp(`^(?:${text.replace(/^\^/, '').replace(/\\z$/, '(?![\\s\\S])')})`);

const PREFIX = '/auth/realms/northgate';
export const LOGIN_OPEN = [
  `${PREFIX}/.well-known/openid-configuration`, `${PREFIX}/protocol/openid-connect/auth`, `${PREFIX}/protocol/openid-connect/token`,
  `${PREFIX}/protocol/openid-connect/certs`, `${PREFIX}/protocol/openid-connect/logout`, `${PREFIX}/protocol/openid-connect/logout/logout-confirm`,
  `${PREFIX}/login-actions/authenticate`, `${PREFIX}/login-actions/restart`, '/auth/resources/x/login/style.css',
];
export const LOGIN_CLOSED = [
  '/auth', '/auth/', '/auth/admin/', '/auth/admin/master/console/', '/auth/metrics', '/auth/health', PREFIX, `${PREFIX}/`, `${PREFIX}/account`,
  '/auth/realms/master/.well-known/openid-configuration', '/auth/realms/master/protocol/openid-connect/token',
  `${PREFIX}/.well-known/openid-configuration/`, `${PREFIX}/.well-known/openid-configurationx`, `${PREFIX}/xwell-known/openid-configuration`,
  `${PREFIX}/protocol/openid-connect/userinfo`, `${PREFIX}/protocol/openid-connect/token/`, `${PREFIX}/protocol/openid-connect/token/introspect`,
  `${PREFIX}/login-actions/required-action`, `${PREFIX}/clients-registrations/default`, '/auth/resources', '/auth/resources/', '/auth/resources/a;b',
];

/** Nginx takes the type of an answer from the end of the address, if nothing else says it. The empty one is an address without an extension. */
export const EXTENSIONS = ['', '.html', '.css', '.js', '.json', '.png', '.svg', '.txt', '.xml'];
/** Every kind of address below /auth/ that is closed, also the open ones with something behind them, and in other ways to write them. */
export const LOGIN_CLOSED_WITH_EXTENSION = [
  '/auth/x', '/auth/admin/x', '/auth/admin/master/console/x', '/auth/realms/master/x', PREFIX, `${PREFIX}/account/x`,
  `${PREFIX}/.well-known/openid-configuration`, `${PREFIX}/protocol/openid-connect/token`, `${PREFIX}/login-actions/authenticate`,
  '/auth/resources/a;b', '/auth/%61dmin/x', '//auth/admin/x', '/auth/resources/%2e%2e/admin/x',
].flatMap((address) => EXTENSIONS.filter((extension) => extension !== '').map((extension) => `${address}${extension}`));

/** The command of extras/deploy/README.md that shows the password of the page of Argo CD, for the environment prod. A person copies it as it is. */
export function passwordCommand(): string {
  const readme = readFileSync(join(DEPLOY, 'README.md'), 'utf8').replace(/\\\n\s*/g, ' ');
  const blocks = [...readme.matchAll(/^```\w*\n([\s\S]*?)^```/gm)].flatMap(([, block]) => block.split('\n'));
  const inText = [...readme.replace(/^```[\s\S]*?^```/gm, '').matchAll(/`([^`\n]+)`/g)].map(([, text]) => text);
  // In a cell of a table, Markdown needs a \ before each |.
  const commands = [...blocks, ...inText.map((text) => text.replaceAll('\\|', '|'))].filter((line) => /^[^#]*\bkubectl\b.*\bargocd-initial-admin-secret\b/.test(line));
  expect(commands, 'one command with argocd-initial-admin-secret in extras/deploy/README.md').toHaveLength(1);
  // Without it the command would ask the cluster that is active on the machine of the person.
  expect(commands[0]).toContain('.local/kind-northgate-prod.kubeconfig');
  return commands[0].trim();
}
