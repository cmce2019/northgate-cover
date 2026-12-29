import {chmodSync, cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {basename, dirname, join, normalize} from 'node:path';
import {expect, test} from '@playwright/test';
import {parse} from 'yaml';
import {docker, execute} from '../checkout';
import {pathProblems, repositoryFiles} from '../extras/places';
import {byName} from '../order';
import {commandBlocks, headings, inlineCode, neverTriedInAzure, part, prose, ranOnAks, relativeTargets, statements} from '../readme/readme';
import {shellErrors, SHELLS} from '../readme/terminal';
import {IMAGES_FILE, imagesFile, madeUp, reference} from './deployed';
import {local} from './false-aks.cjs';
import {FalseMachine, NAME, PROGRAMS, type ArgoStatus, type Aks, type Ended, type Node, type Other, type Sent, type Steps, type World} from './false-machine';
import {
  containersOf, DEPLOY, filesOfDeploy, missingSettings, objectsIn, ofKind, read, render, ROOT, valuesIn, workload, workloads, type Container, type KubeObject, type PodSpec,
} from './manifests';
import {WebServer} from './other-program';
import {allows, namespaceLabels, pod, type Place} from './policies';

/*
 * extras/deploy/aks/: the script, the two halves, the tunnel and the README. No test here needs a cluster, a network or Azure.
 *
 * aks.sh runs with false programs: see false-machine.ts, and false-aks.cjs for its two clusters. What it shares with the other two scripts is
 * tested in script.spec.ts. The tunnel and the Nginx of the page run in containers without a network.
 */
test.describe.configure({mode: 'parallel', timeout: 3 * 60_000});

const CLUSTER = 'northgate-aks-prod';
const FIRST_PORT = 28380;
const BACKEND = 'northgate-prod';
const ADDRESS = 'https://github.example/somebody/something';
/** A repository that only the pods can reach. */
const OF_THE_TESTS = 'http://git-of-the-tests/northgate.git';
const VERSION = 'refs/heads/deployed/prod';
/** The other branches are there too, and create must not take one of them. */
const OTHER_BRANCHES = {'refs/heads/deployed/dev': 'c3'.repeat(20), 'refs/heads/main': 'c1'.repeat(20), 'refs/heads/release': 'c4'.repeat(20)};
const BRANCH = {[VERSION]: 'c0'.repeat(20), ...OTHER_BRANCHES};
const IN_CLUSTER = 'https://kubernetes.default.svc';

/** Invented. */
const IDS = {
  LOGIN_TENANT: '11111111-aaaa-4bbb-8ccc-222222222222', WEB_CLIENT_ID: '33333333-dddd-4eee-9fff-444444444444', API_CLIENT_ID: '55555555-abcd-4abc-8abc-666666666666',
};
type Setting = keyof typeof IDS;
const SETTINGS = Object.keys(IDS) as Setting[];
const linesOf = (values: Partial<Record<Setting, string>>): string => Object.entries(values).map(([name, value]) => `${name}=${value}\n`).join('');

const aksAt = (name: string): Pick<Aks, 'server' | 'ca'> => ({server: `https://${name}.hcp.nowhere.example:443`, ca: Buffer.from(`authority of ${name}`).toString('base64')});
const [AKS, OTHER_AKS] = [aksAt('northgate-first'), aksAt('northgate-second')];
/** As `az aks get-credentials` and `kubelogin` write it. */
const accessOf = ({server, ca}: Pick<Aks, 'server' | 'ca'>): string => `apiVersion: v1
clusters:
- cluster:
    certificate-authority-data: ${ca}
    server: ${server}
  name: northgate
contexts:
- context:
    cluster: northgate
    user: clusterUser_northgate-aks_northgate
  name: northgate
current-context: northgate
kind: Config
preferences: {}
users:
- name: clusterUser_northgate-aks_northgate
  user:
    exec:
      apiVersion: client.authentication.k8s.io/v1beta1
      args: [get-token, --login, azurecli, --server-id, false-server]
      command: kubelogin
      env: null
`;

const WORKS: ArgoStatus = {sync: 'Synced', health: 'Healthy', phase: 'Succeeded', message: 'successfully synced'};
const BUSY: ArgoStatus = {sync: 'OutOfSync', health: 'Progressing', phase: 'Running', message: 'waiting for completion of hook'};
const after = (milliseconds: number, status = WORKS): Steps => [{after: 0, status: BUSY}, {after: milliseconds, status}];

const machines: FalseMachine[] = [];
test.afterEach(async () => {
  const all = machines.splice(0);
  const forbidden = all.flatMap((machine) => machine.forbiddenCalls());
  await Promise.all(all.map((machine) => machine.delete()));
  expect(forbidden, 'only delete deletes a node, and always by its ID').toEqual([]);
});

/** A machine with everything that a person prepares, and no cluster. */
async function prepare(): Promise<FalseMachine> {
  const machine = await FalseMachine.start('aks.sh');
  machine.name = CLUSTER;
  machine.origin = `${ADDRESS}.git`;
  machine.remote = {refs: BRANCH};
  machine.halves = {backend: {afterCreate: after(600)}, page: {afterCreate: after(1200)}};
  // Five hours and some minutes, and not the 24 hours that the script asks for: AKS can give less.
  machine.aks = {...AKS, tokens: [], tokensEnd: new Date(Date.now() + 317 * 60_000).toISOString().replace(/\.\d+Z$/, 'Z')};
  mkdirSync(join(machine.checkout.path, '.local'), {recursive: true});
  writeFileSync(settingsOf(machine), linesOf(IDS), {mode: 0o600});
  writeFileSync(personOf(machine), accessOf(AKS), {mode: 0o600});
  machine.install(...PROGRAMS, 'git');
  machine.publish();
  return machine;
}
async function start(): Promise<FalseMachine> {
  const machine = await prepare();
  machines.push(machine);
  return machine;
}
const settingsOf = ({checkout}: FalseMachine): string => join(checkout.path, '.local/aks.env');
const personOf = ({checkout}: FalseMachine): string => join(checkout.path, '.local/aks.kubeconfig');

type Options = NonNullable<Parameters<FalseMachine['run']>[1]>;
/** The clock of the script is in UTC, so a time that it prints can be compared. */
const withPort = (machine: FalseMachine, args: string[] = [], options: Options = {}): Options => ({args, slot: String(machine.port - FIRST_PORT), ...options, env: {TZ: 'UTC', ...options.env}});
const run = (machine: FalseMachine, command: string, args: string[] = [], options: Options = {}) => machine.run(command, withPort(machine, args, options));

const lastLine = (text: string): string | undefined => text.trimEnd().split('\n').at(-1);

function expectWorked(machine: FalseMachine, ended: Ended): void {
  expect(ended.code, ended.output).toBe(0);
  expect(ended.stdout.split('\n')).toContain(`Northgate Cover: http://localhost:${machine.node!.port}`);
  expect(ended.output).toContain(machine.aks.tokensEnd.slice(11, 16));
  expect(ended.output).not.toContain('did not finish');
}

/** Nothing begins: not in Docker, in none of the two clusters and in no file. */
function expectNothingChanged(machine: FalseMachine, ended: Ended & {id: string}, before: Before): void {
  expect(ended.code, ended.output).not.toBe(0);
  expect(ended.stdout).not.toContain('Northgate Cover:');
  expect(machine.changes(ended.id)).toEqual([]);
  expect(now(machine)).toEqual(before);
}
type Before = {files: Record<string, string>; aks: Aks; local: World; node: Node | null};
const now = (machine: FalseMachine): Before => ({files: machine.files(), aks: machine.aks, local: machine.inLocal, node: machine.node});

const inAks = (machine: FalseMachine): World => machine.aks.world ?? {objects: {}, applications: {}};
const valuesOf = ({data = {}}: Sent): Record<string, string> => Object.fromEntries(Object.entries(data).map(([key, value]) => [key, Buffer.from(value, 'base64').toString('utf8')]));
const TOKEN = /[\w-]{10,}\.[\w-]{20,}\.[\w-]{10,}/g;
/** Every token of an account that a Secret of the local cluster has, by its place. */
const tokensIn = ({objects}: World): string[] => Object.values(objects).filter(({kind}) => kind === 'Secret').flatMap((secret) => Object.values(valuesOf(secret)).flatMap((value) => value.match(TOKEN) ?? []));
const passwordsOf = (world: World): Record<string, string> => valuesOf(world.objects[`${BACKEND}/Secret/northgate-passwords`] ?? {});

/** What a first `create` leaves, once for each worker. */
type Created = {ended: Ended; aks: Aks; inAks: World; inLocal: World; calls: ReturnType<FalseMachine['calls']>; files: Record<string, string>; port: number; node: Node};
let created: Promise<Created> | undefined;
const firstCreate = (): Promise<Created> => created ??= (async () => {
  const machine = await prepare();
  try {
    const before = readFileSync(join(machine.checkout.path, 'extras/deploy/aks/applications.yaml'), 'utf8');
    const ended = await run(machine, 'create');
    expectWorked(machine, ended);
    expect(machine.leftHomeAlone()).toBe(true);
    expect(readFileSync(join(machine.checkout.path, 'extras/deploy/aks/applications.yaml'), 'utf8'), 'the address is in no file of Git').toBe(before);
    return {ended, aks: machine.aks, inAks: inAks(machine), inLocal: machine.inLocal, calls: machine.calls(), files: machine.files(), port: machine.port, node: machine.node!};
  } finally {
    await machine.delete();
  }
})();

test('E34_AC1 E35_AC1 create makes the local cluster northgate-aks-prod at port 28380 plus HARNESS_SLOT, and both halves follow deployed/prod', async () => {
  const {ended, calls, inLocal, port, node} = await firstCreate();
  expect(node.port).toBe(port);
  expect(ended.stdout.split('\n')).toContain(`Northgate Cover: http://localhost:${port}`);
  const creates = calls.filter(({program, args}) => program === 'kind' && args[0] === 'create').map(({args}) => args.join(' '));
  expect(creates).toEqual([expect.stringMatching(new RegExp(`--name[= ]${CLUSTER}( |$)`))]);
  const halves = Object.values(inLocal.applications).map(({spec: {source, destination}}) => ({...source, repoURL: source.repoURL.replace(/\.git$/, ''), ...destination}));
  expect(halves.toSorted((one, other) => one.path.localeCompare(other.path))).toEqual([
    {repoURL: ADDRESS, targetRevision: 'deployed/prod', path: 'deploy/aks/overlays/prod/backend', server: AKS.server, namespace: BACKEND},
    {repoURL: ADDRESS, targetRevision: 'deployed/prod', path: 'deploy/aks/overlays/prod/page', server: IN_CLUSTER, namespace: 'northgate'},
  ]);
});

test('E34_AC1 E34_AC5 E35_AC4 the namespace of the backend is restricted, and AKS gets only that, the two accounts, the passwords and the address', async () => {
  const {inAks: {objects}} = await firstCreate();
  expect(objects[`/Namespace/${BACKEND}`].metadata.labels?.['pod-security.kubernetes.io/enforce']).toBe('restricted');
  // Above all no CustomResourceDefinition, which would replace the one of AKS, and nothing of the page or of Argo CD.
  expect(Object.keys(objects).sort()).toEqual([
    `/Namespace/${BACKEND}`, `${BACKEND}/ConfigMap/northgate-address`,
    ...['Role', 'RoleBinding', 'ServiceAccount'].flatMap((kind) => ['argocd', 'page'].map((name) => `${BACKEND}/${kind}/${name}`)),
    `${BACKEND}/Secret/northgate-passwords`,
  ].sort());
  const {DB_PASSWORD, DB_APP_PASSWORD} = valuesOf(objects[`${BACKEND}/Secret/northgate-passwords`]);
  const are = {long: [DB_PASSWORD, DB_APP_PASSWORD].every((one) => one?.length >= 20), different: DB_PASSWORD !== DB_APP_PASSWORD};
  expect(are).toEqual({long: true, different: true});
});

test('E34_AC2 create gives the API the three values of the login, and the page its login.json', async () => {
  const {inAks: backend, inLocal} = await firstCreate();
  const login = `https://login.microsoftonline.com/${IDS.LOGIN_TENANT}`;
  expect(backend.objects[`${BACKEND}/ConfigMap/northgate-address`].data).toEqual({
    OIDC_ISSUER_URI: `${login}/v2.0`, OIDC_AUDIENCE: IDS.API_CLIENT_ID, OIDC_JWK_SET_URI: `${login}/discovery/v2.0/keys`,
  });
  const text = inLocal.objects['northgate/ConfigMap/northgate-address'].data?.['login.json'];
  expect(JSON.parse(text ?? '')).toEqual({issuer: `${login}/v2.0`, clientId: IDS.WEB_CLIENT_ID, scope: `openid profile offline_access api://${IDS.API_CLIENT_ID}/access`});
  expect(text?.trim()).toBe(loginOfTemplate());
});

/** The text of /login.json that `extras/infra/page/` answers with these settings. */
function loginOfTemplate(): string {
  const [, text] = /return 200 '(\{"issuer".*?\})';/.exec(read('extras/infra/page/default.conf.template'))!;
  return text.replace(/\$\{(\w+)\}/g, (_, name: Setting) => IDS[name]);
}

test('E34_AC5 E35_AC4 Argo CD gets the token of its account, only for the namespace northgate-prod of AKS and for nothing without a namespace', async () => {
  const {inLocal, aks} = await firstCreate();
  const clusters = Object.values(inLocal.objects).filter(({kind, metadata}) => kind === 'Secret' && metadata.labels?.['argocd.argoproj.io/secret-type'] === 'cluster');
  expect(clusters.map(({metadata}) => metadata.namespace)).toEqual(['argocd']);
  const {server, namespaces, clusterResources, config} = valuesOf(clusters[0]);
  expect({server, namespaces, clusterResources}).toEqual({server: AKS.server, namespaces: BACKEND, clusterResources: 'false'});
  const {bearerToken, tlsClientConfig, ...more} = JSON.parse(config) as {bearerToken: string; tlsClientConfig: object};
  expect(more).toEqual({});
  expect({insecure: false, ...tlsClientConfig}).toEqual({insecure: false, caData: AKS.ca});
  expect(bearerToken === aks.tokens.findLast(({account}) => account === 'argocd')?.token, 'the token of the account argocd').toBe(true);
});

test('E34_AC5 E35_AC4 the tunnel and the job of the page find the token of the account page, and the address of AKS, in the file that they read', async () => {
  const objects = await render('aks/overlays/prod/page');
  const {inLocal, aks} = await firstCreate();
  for (const [kind, name] of [['Deployment', 'tunnel'], ['Job', 'backend-ready']]) {
    const {pod: {containers, initContainers = [], volumes = []}} = workload(objects, kind, name);
    for (const {name: container, env, args = [], command = [], volumeMounts = []} of [...initContainers, ...containers]) {
      const option = /--kubeconfig[= ](\S+)/.exec([...command, ...args].join(' '))?.[1];
      const file = option ?? env?.find((one) => one.name === 'KUBECONFIG')?.value ?? '';
      const mount = volumeMounts.find(({mountPath}) => file.startsWith(`${mountPath}/`));
      const {secret} = (volumes.find((one) => one.name === mount?.name) ?? {}) as {secret?: {secretName: string; items?: {key: string; path: string}[]}};
      expect(secret, `${name}/${container}: the Secret with ${file || 'KUBECONFIG'}`).toBeDefined();
      const inside = file.slice(mount!.mountPath.length + 1);
      const found = inLocal.objects[`northgate/Secret/${secret!.secretName}`];
      expect(found, `the Secret ${secret!.secretName} of the local cluster`).toBeDefined();
      const text = valuesOf(found)[secret!.items?.find(({path}) => path === inside)?.key ?? inside];
      const config = parse(text ?? '') as {clusters: {cluster: object}[]; contexts: {context: {namespace?: string}}[]; users: {user: {token: string}}[]};
      expect(config.clusters.map(({cluster}) => cluster)).toEqual([{server: AKS.server, 'certificate-authority-data': AKS.ca}]);
      expect(config.contexts[0].context.namespace ?? /(?:--namespace|-n)[= ](\S+)/.exec([...command, ...args].join(' '))?.[1]).toBe(BACKEND);
      expect(config.users.map(({user}) => user.token === aks.tokens.findLast(({account}) => account === 'page')?.token), 'the token of the account page').toEqual([true]);
    }
  }
});

test('E34_AC5 E35_AC4 create asks for tokens of 24 hours, prints until when AKS says that they are valid, and asks AKS with each one', async () => {
  const {aks, calls, ended} = await firstCreate();
  const durations = aks.tokens.map(({account, namespace, where, duration = ''}) => {
    const hours = [...duration.matchAll(/(\d+)([hms])/g)].reduce((sum, [, amount, unit]) => sum + Number(amount) / {h: 1, m: 60, s: 3600}[unit]!, 0);
    return `${where} ${namespace} ${account} ${hours}`;
  });
  expect(durations.sort()).toEqual([`aks ${BACKEND} argocd 24`, `aks ${BACKEND} page 24`]);
  expect(ended.output).toContain(aks.tokensEnd.slice(11, 16));
  expect(calls.filter(({marks = []}) => marks.includes('@aks') && marks.includes('@token')).length, 'questions with a token').toBeGreaterThanOrEqual(2);
});

/** What nobody may read in an argument, an output or a file: the tokens, the passwords and the three settings, also in Base64. */
function secretsOf(aks: Aks, ids: string[] = Object.values(IDS)): string[] {
  const all = [...aks.tokens.map(({token}) => token), ...Object.values(passwordsOf(aks.world ?? {objects: {}, applications: {}})), ...ids];
  return all.flatMap((secret) => [secret, Buffer.from(secret).toString('base64').replace(/=+$/, '')]);
}
/** Not the secret itself: a failure would show it. */
const placesOf = (secrets: string[], texts: Record<string, string>): string[] => Object.entries(texts).filter(([, text]) => secrets.some((secret) => text.includes(secret))).map(([place]) => place);

test('E34_AC2 E34_AC5 no token, password or setting is in the output or stays in a file of the checkout', async () => {
  const {ended, aks, files} = await firstCreate();
  expect(secretsOf(aks), 'two tokens, two passwords and three settings, each in two forms').toHaveLength(14);
  expect(placesOf(secretsOf(aks), {'the output': ended.output})).toEqual([]);
  // Only the file of the person has the settings.
  expect(placesOf(secretsOf(aks), files).map((file) => file.replace(/^.*\/checkout\//, ''))).toEqual(['.local/aks.env']);
});

test('E34_AC2 E34_AC5 no token, password or setting is an argument of any program', async () => {
  const machine = await start();
  const file = join(machine.checkout.tools, '../arguments.txt');
  const programs = ['awk', 'base64', 'cat', 'curl', 'cut', 'date', 'env', 'grep', 'head', 'jq', 'mktemp', 'openssl', 'perl', 'printf', 'python3', 'ruby', 'sed', 'sh', 'tee', 'tr', 'xargs'];
  for (const program of programs) {
    const real = [`/usr/bin/${program}`, `/bin/${program}`].find((one) => existsSync(one));
    if (real) {
      const place = join(machine.checkout.tools, program);
      rmSync(place, {force: true});
      writeFileSync(place, `#!/bin/bash\nprintf '%s ' ${program} "$@" >>'${file}'\necho >>'${file}'\nexec ${real} "$@"\n`);
      chmodSync(place, 0o755);
    }
  }
  expectWorked(machine, await run(machine, 'create'));
  const texts = {ours: machine.calls().map(({program, args}) => `${program} ${args.join(' ')}`).join('\n'), system: readFileSync(file, 'utf8')};
  expect(texts.ours).toMatch(/^kubectl .*create token/m);
  expect(texts.system).toMatch(/^curl /m);
  expect(secretsOf(machine.aks)).toHaveLength(14);
  expect(placesOf(secretsOf(machine.aks), texts)).toEqual([]);
});

test('E34_AC1 create installs the gateway of common.sh and Argo CD with the chart of environment.sh, and with the values of extras/deploy/aks/ after the ones of extras/deploy/argocd/', async () => {
  const {calls} = await firstCreate();
  // Without the gateway nothing answers at the port. The false one of these tests answers always.
  const common = read('extras/deploy/common.sh');
  const [gateway, ofGateway] = ['CHART', 'CHART_DIGEST'].map((name) => new RegExp(`^${name}=(\\S+)$`, 'm').exec(common)![1]);
  expect(calls.filter(({program, args}) => program === 'helm' && args.includes(`${gateway}@${ofGateway}`))).toHaveLength(1);
  expect(calls.filter(({program, args}) => program === 'kubectl' && args.some((arg) => arg.endsWith('gateway/standard-install.yaml')))).toHaveLength(1);
  const charts = calls.filter(({program, args}) => program === 'helm' && args.some((arg) => arg.includes('argo-helm'))).map(({args}) => args);
  expect(charts).toHaveLength(1);
  const environment = read('extras/deploy/environment.sh');
  const [, chart] = /^ARGOCD_CHART=(\S+)$/m.exec(environment)!;
  const [, digest] = /^ARGOCD_DIGEST=(\S+)$/m.exec(environment)!;
  expect(charts[0]).toContain(`${chart}@${digest}`);
  const values = charts[0].flatMap((arg, i) => (['--values', '-f'].includes(arg) ? [charts[0][i + 1]] : /^(?:--values|-f)=(.*)$/.exec(arg)?.slice(1) ?? [])).flatMap((one) => one.split(','));
  expect(values.map((one) => one.replace(/^.*\/deploy\/(aks\/\.\.\/)?/, ''))).toEqual(['argocd/values.yaml', 'aks/argocd-values.yaml']);
});

test('E34_AC1 E34_AC5 a second create keeps the node, the data and the passwords, and replaces both tokens', async () => {
  const machine = await start();
  expectWorked(machine, await run(machine, 'create'));
  const first = {node: machine.node!, passwords: passwordsOf(inAks(machine)), tokens: machine.aks.tokens.map(({token}) => token)};
  expect(tokensIn(machine.inLocal).every((token) => first.tokens.includes(token))).toBe(true);
  const later = new Date(Date.parse(machine.aks.tokensEnd) + 61 * 60_000).toISOString().replace(/\.\d+Z$/, 'Z');
  machine.aks = {...machine.aks, tokensEnd: later};

  const second = await run(machine, 'create');
  expectWorked(machine, second);
  expect(machine.node).toEqual(first.node);
  expect(machine.clusterChanges(second.id)).toEqual([]);
  expect(JSON.stringify(passwordsOf(inAks(machine))) === JSON.stringify(first.passwords), 'the same passwords').toBe(true);
  const newest = ['argocd', 'page'].map((account) => machine.aks.tokens.findLast((one) => one.account === account && one.run === second.id)?.token);
  expect(newest.every((token) => token !== undefined)).toBe(true);
  const kept = tokensIn(machine.inLocal);
  expect({hasTheNewOnes: newest.every((token) => kept.includes(token!)), hasAnOldOne: kept.some((token) => first.tokens.includes(token))}).toEqual({hasTheNewOnes: true, hasAnOldOne: false});
});

const change = (machine: FalseMachine, values: Partial<Record<Setting, string>>) => writeFileSync(settingsOf(machine), linesOf(values));

test('E34_AC1 E35_AC1 without the access, the settings or the branch create changes nothing and names what is missing, and then it works', async () => {
  const machine = await start();
  const refused = async (reason: RegExp) => {
    const before = now(machine);
    const ended = await run(machine, 'create');
    expect(ended.output).toMatch(reason);
    expect(ended.output).not.toMatch(/command not found|unbound variable|No such file/);
    expectNothingChanged(machine, ended, before);
  };
  rmSync(personOf(machine));
  await refused(/\.local\/aks\.kubeconfig/);
  writeFileSync(personOf(machine), accessOf(AKS), {mode: 0o600});

  rmSync(settingsOf(machine));
  await refused(/\.local\/aks\.env/);
  for (const name of SETTINGS) {
    const {[name]: _, ...others} = IDS;
    change(machine, others);
    await refused(new RegExp(`\\b${name}\\b`));
    change(machine, {...IDS, [name]: ''});
    await refused(new RegExp(`\\b${name}\\b`));
  }
  change(machine, IDS);

  machine.remote = {refs: {...OTHER_BRANCHES, 'refs/tags/deployed/prod': 'c2'.repeat(20)}};
  await refused(/deployed\/prod/);
  machine.remote = {refs: BRANCH, isGone: true};
  await refused(/\bGit\b/);
  machine.remote = {refs: BRANCH};
  expectWorked(machine, await run(machine, 'create'));
});

test('E34_AC1 a setting that is no ID changes nothing, and the message names it without its value', async () => {
  const machine = await start();
  const marker = join(machine.checkout.path, 'ran');
  const id = IDS.WEB_CLIENT_ID;
  for (const [index, value] of ['somebody.onmicrosoft.example', `${id}x`, `x${id}`, id.replaceAll('-', ''), `${id}","scope":"other`, `$(touch ${marker})`, `${id}; touch ${marker}`, id.slice(0, -1)].entries()) {
    const name = SETTINGS[index % SETTINGS.length];
    change(machine, {...IDS, [name]: value});
    const before = now(machine);
    const ended = await run(machine, 'create');
    expect(ended.output, value).toMatch(new RegExp(`\\b${name}\\b`));
    for (const other of SETTINGS.filter((one) => one !== name)) {
      expect(ended.output, `only ${name} is wrong`).not.toMatch(new RegExp(`\\b${other}\\b`));
    }
    expect(ended.output.includes(value), `the value ${value} in the message`).toBe(false);
    expectNothingChanged(machine, ended, before);
    expect(existsSync(marker), 'the file with the settings ran').toBe(false);
  }
});

test('E34_AC1 create reads only the three lines of .local/aks.env and never runs the file', async () => {
  const machine = await start();
  const marker = join(machine.checkout.path, 'ran');
  writeFileSync(settingsOf(machine), `# My settings\ntouch '${marker}'\nPATH=/nowhere\nOTHER="$(touch '${marker}')"\n${linesOf(IDS)}`);
  expectWorked(machine, await run(machine, 'create'));
  expect(existsSync(marker), 'the file with the settings ran').toBe(false);
  expect(inAks(machine).objects[`${BACKEND}/ConfigMap/northgate-address`].data?.OIDC_AUDIENCE).toBe(IDS.API_CLIENT_ID);
});

for (const account of ['argocd', 'page']) {
  test(`E34_AC1 when AKS refuses the token of ${account}, create says so and Argo CD gets nothing, and later it finishes`, async () => {
    const machine = await start();
    machine.aks = {...machine.aks, refuses: [account]};
    const refused = await run(machine, 'create');
    expect(refused.code, refused.output).not.toBe(0);
    expect(refused.stdout).not.toContain('Northgate Cover:');
    expect(refused.output).toMatch(/refuse|accept|Unauthorized/i);
    expect(refused.output).toMatch(/token/i);
    expect(machine.aks.tokens.some((one) => one.account === account), 'it asked for the token').toBe(true);
    expect({tokens: tokensIn(machine.inLocal).length, applications: Object.keys(machine.inLocal.applications)}).toEqual({tokens: 0, applications: []});
    expect(placesOf(secretsOf(machine.aks, []), {'the output': refused.output})).toEqual([]);

    machine.aks = {...machine.aks, refuses: []};
    expectWorked(machine, await run(machine, 'create'));
  });
}

test('E34_AC1 when AKS was created again, create changes nothing and says that delete comes first, and after delete it works', async () => {
  const machine = await start();
  expectWorked(machine, await run(machine, 'create'));
  machine.aks = {...machine.aks, ...OTHER_AKS, world: undefined, tokens: []};
  writeFileSync(personOf(machine), accessOf(OTHER_AKS));
  const before = now(machine);
  const refused = await run(machine, 'create');
  expect(refused.output).toMatch(/aks\.sh delete/);
  expectNothingChanged(machine, refused, before);

  expect((await run(machine, 'delete')).code).toBe(0);
  expectWorked(machine, await run(machine, 'create'));
  expect(Object.values(machine.inLocal.applications).map(({spec}) => spec.destination.server).sort()).toEqual([IN_CLUSTER, OTHER_AKS.server].sort());
});

test('E34_AC1 the rehearsal and AKS never share a cluster: create for the other one changes nothing and says that delete comes first', async () => {
  const machine = await start();
  for (const [first, second] of [[['--rehearsal'], []], [[], ['--rehearsal']]]) {
    expectWorked(machine, await run(machine, 'create', first));
    const before = now(machine);
    const refused = await run(machine, 'create', second);
    expect(refused.output).toMatch(/aks\.sh delete/);
    expectNothingChanged(machine, refused, before);
    expect((await run(machine, 'delete')).code).toBe(0);
  }
});

test('E34_AC1 create does not touch a cluster of another checkout', async () => {
  const machine = await start();
  machine.node = {id: 'a1'.repeat(32), mark: `/northgate-checkout-${'c'.repeat(40)}`, isRunning: true, isPublished: true, port: machine.port};
  for (const command of ['create', 'delete']) {
    const before = now(machine);
    const refused = await run(machine, command);
    expect(refused.output).toContain(CLUSTER);
    expectNothingChanged(machine, refused, before);
  }
  machine.node = null;
  expectWorked(machine, await run(machine, 'create'));
});

// The moments between two steps. A create after them has to finish, whatever is there.
for (const [moment, at, signal] of [
  ['the accounts are made', /^kubectl .*@aks.*<ServiceAccount>/, 'SIGKILL'],
  ['the passwords are made', /^kubectl .*@aks.*<Secret>/, 'SIGKILL'],
  ['it has a token', /^kubectl .*\bcreate token\b/, 'SIGINT'],
  ['a token is in the local cluster', /^kubectl .*@local.*<Secret>/, 'SIGKILL'],
  ['Argo CD is installed', /^helm .*argo-helm\/argo-cd/, 'SIGKILL'],
  ['both halves have begun', /^kubectl .*<Application>/, 'SIGTERM'],
] as const) {
  test(`E34_AC1 create finishes after ${signal} when ${moment}, with one password and one cluster`, async () => {
    const machine = await start();
    const stopped = await machine.interrupt('create', at, signal, 'after', withPort(machine));
    expect(stopped.code, stopped.output).not.toBe(0);
    expect(stopped.stdout).not.toContain('Northgate Cover:');
    const [node, passwords] = [machine.node!, passwordsOf(inAks(machine))];
    const finished = await run(machine, 'create');
    expectWorked(machine, finished);
    expect(machine.node!.id).toBe(node.id);
    expect(machine.changes().filter((call) => call.startsWith('kind create cluster'))).toHaveLength(1);
    expect(Object.keys(passwordsOf(inAks(machine))).sort()).toEqual(['DB_APP_PASSWORD', 'DB_PASSWORD']);
    expect(Object.entries(passwords).every(([name, value]) => passwordsOf(inAks(machine))[name] === value), 'the same passwords').toBe(true);
    expect(machine.cluster.releases.filter(({labels}) => labels.status !== 'deployed')).toEqual([]);
    expect(Object.keys(machine.inLocal.applications)).toHaveLength(2);
    const newest = machine.aks.tokens.filter((one) => one.run === finished.id).map(({token}) => token);
    expect(tokensIn(machine.inLocal).filter((token) => !newest.includes(token)), 'tokens of the create that was stopped').toHaveLength(0);
  });
}

/** Some minutes of the script pass with each question, so 15 of them need few. */
const ANSWER_SECONDS = 20;
const [MINUTES, FAILED] = [60_000, 'Job has reached the specified backoff limit (reason-of-argo-cd)'];

test('E34_AC1 create waits for both halves: it works when the page needs 13 minutes', async () => {
  const machine = await start();
  machine.halves = {backend: {afterCreate: after(6 * MINUTES)}, page: {afterCreate: after(13 * MINUTES)}, answerSeconds: ANSWER_SECONDS};
  const ended = await run(machine, 'create');
  expectWorked(machine, ended);
  expect(ended.seconds).toBeGreaterThanOrEqual(13 * 60);
});

for (const [half, other, status] of [
  ['page', 'backend', {...BUSY, message: `waiting for completion of hook batch/Job/backend-ready (${FAILED})`}],
  ['backend', 'page', {sync: 'OutOfSync', health: 'Healthy', phase: 'Failed', message: `one or more tasks failed: ${FAILED}`}],
] as [string, string, ArgoStatus][]) {
  test(`E34_AC1 create ends after 15 minutes at most for both halves together, with what Argo CD says of the ${half}, and the cluster stays`, async () => {
    const machine = await start();
    machine.halves = {
      ...{backend: {}, page: {}}, [half]: {afterCreate: [{after: 0, status}]}, [other]: {afterCreate: after(9 * MINUTES)}, answerSeconds: ANSWER_SECONDS,
    };
    const ended = await run(machine, 'create');
    expect(ended.code, ended.output).not.toBe(0);
    expect(ended.stdout).not.toContain('Northgate Cover:');
    expect(ended.output).toContain(FAILED);
    // Some questions more than the 15 minutes.
    expect(ended.seconds).toBeLessThan(15 * 60 + 8 * ANSWER_SECONDS);
    expect(machine.node?.isRunning).toBe(true);
    expect(Object.keys(machine.inLocal.applications)).toHaveLength(2);
  });
}

test('E34_AC1 the rehearsal plays the part of AKS in the local cluster, with the same accounts and tokens, and asks nothing of AKS', async () => {
  const machine = await start();
  machine.name = NAME;
  rmSync(personOf(machine));
  machine.remote = {refs: {}, isGone: true};
  const ended = await run(machine, 'create', ['--rehearsal', '--cluster', NAME, '--repository', OF_THE_TESTS]);
  expectWorked(machine, ended);
  expect(machine.calls(ended.id).filter(({program}) => program === 'git'), 'questions to Git').toEqual([]);
  // Rule 10 of kubernetes.md.
  const contexts = machine.calls(ended.id).filter(({program}) => program === 'kubectl').filter(({marks = []}) => !marks.includes('@token')).map(({args}) => /--context[= ](\S+)/.exec(args.join(' '))?.[1]);
  expect([...new Set(contexts)]).toEqual([`kind-${NAME}`]);

  const {objects, applications} = machine.inLocal;
  const {inside} = local(NAME);
  expect(machine.aks.world).toBeUndefined();
  expect(machine.aks.tokens.map(({where, account}) => `${where} ${account}`).sort()).toEqual(['local argocd', 'local page']);
  expect(objects['/CustomResourceDefinition/ciliumnetworkpolicies.cilium.io']).toBeDefined();
  expect(Object.keys(passwordsOf(machine.inLocal)).sort()).toEqual(['DB_APP_PASSWORD', 'DB_PASSWORD']);
  expect(Object.values(applications).map(({spec}) => `${spec.source.repoURL} ${spec.destination.server}`).sort()).toEqual([`${OF_THE_TESTS} ${inside}`, `${OF_THE_TESTS} ${IN_CLUSTER}`].sort());
  const [cluster] = Object.values(objects).filter(({metadata}) => metadata.labels?.['argocd.argoproj.io/secret-type'] === 'cluster');
  expect(valuesOf(cluster).server).toBe(inside);
});

test('E34_AC1 --cluster and --repository without --rehearsal, and words that are no command, say how to use the script and change nothing', async () => {
  const machine = await start();
  const before = now(machine);
  for (const [command, ...args] of [['create', '--cluster', NAME], ['create', '--repository', OF_THE_TESTS], ['create', '--rehearsal', '--cluster'], ['create', 'dev'], ['delete', '--repository', OF_THE_TESTS], ['agents'], ['']]) {
    const refused = await run(machine, command, args);
    expect(refused.output, [command, ...args].join(' ')).toMatch(/usage/i);
    expectNothingChanged(machine, refused, before);
  }
});

test('E34_AC1 --cluster never takes the cluster of an environment', async () => {
  const machine = await start();
  for (const name of ['northgate-dev', 'northgate-prod']) {
    for (const command of ['create', 'delete']) {
      const before = now(machine);
      const refused = await run(machine, command, ['--rehearsal', '--cluster', name]);
      expect(refused.output, command).toContain(name);
      expectNothingChanged(machine, refused, before);
      expect(machine.calls(refused.id), `${command} ${name}: what it asked`).toEqual([]);
    }
  }
});

test('E34_AC1 delete deletes only the local cluster, also without the access to AKS, and says that AKS stays, costs money and how to delete it', async () => {
  const machine = await start();
  expectWorked(machine, await run(machine, 'create'));
  const {aks} = machine;
  rmSync(personOf(machine));
  rmSync(settingsOf(machine));
  const deleted = await run(machine, 'delete');
  expect(deleted.code, deleted.output).toBe(0);
  expect(machine.node).toBeNull();
  expect(machine.localFiles).toEqual([]);
  expect(machine.aks).toEqual(aks);
  expect(machine.calls(deleted.id).filter(({program}) => ['kubectl', 'helm'].includes(program))).toEqual([]);
  expect(deleted.stdout).toMatch(/\bAKS\b/);
  expect(deleted.stdout).toMatch(/\bcosts?\b/i);
  expect(deleted.stdout).toMatch(/extras\/infra\/aks\/README\.md/);
  expect(read('extras/infra/aks/README.md')).toMatch(/^## Delete$/m);
  expect(lastLine(deleted.output)).not.toContain('did not finish');
});

/** The lines in which `create` says until when the access is valid. */
const endsIn = ({stdout}: Ended): string[] => stdout.split('\n').filter((line) => /\breach the backend until\b/.test(line));

test('S50_AC1 create prints the end of the access with its date, in the time zone of the machine', async () => {
  const machine = await start();
  machine.aks = {...machine.aks, tokensEnd: '2026-12-29T20:45:00Z'};
  // By hand: 5 h 30 min more, which is the next day, and 5 h less.
  for (const [zone, end] of [['Asia/Kolkata', '2026-12-30 02:15'], ['America/Bogota', '2026-12-29 15:45']]) {
    const ended = await run(machine, 'create', [], {env: {TZ: zone}});
    expect(ended.code, ended.output).toBe(0);
    expect(endsIn(ended), zone).toEqual([expect.stringMatching(new RegExp(`\\buntil ${end}(?![:\\d])`))]);
  }
});

test('S50_AC2 a second create starts the tunnel again after its new access is in the local cluster, and a first one has no tunnel to start', async () => {
  const machine = await start();
  const first = await run(machine, 'create');
  expectWorked(machine, first);
  expect(machine.restarts()).toEqual([]);
  const second = await run(machine, 'create');
  expectWorked(machine, second);
  // A pod reads the access when it starts, so what counts is the one that is there at that moment.
  expect(machine.restarts()).toEqual([{name: 'tunnel', operations: 0, run: second.id, accessOf: second.id}]);
});

test('S50_AC3 when Argo CD has given up with the backend, create starts one new operation of it and none of the page, and ends with 0 if that works and at once with the reason if not', async () => {
  const failed = (message: string): ArgoStatus => ({sync: 'OutOfSync', health: 'Healthy', phase: 'Failed', message});
  const [first, second] = ['reason-of-the-first-operation', 'reason-of-the-second-operation'];
  const create = async (afterOperation: Steps, page: Steps) => {
    const machine = await start();
    // Some seconds pass with each question. So a create that never ends needs its 15 minutes, and the test does not.
    machine.halves = {backend: {afterCreate: [{after: 0, status: failed(first)}], afterOperation}, page: {afterCreate: page}, answerSeconds: 5};
    const ended = await run(machine, 'create');
    return {machine, ended, operations: machine.operations().map(({application}) => application)};
  };
  // Argo CD needs 20 s for the operation. The page has failed too, and works later by itself.
  const [works, fails] = await Promise.all([
    create(after(20_000), [{after: 0, status: failed('reason-of-the-page')}, {after: 60_000, status: WORKS}]),
    create(after(20_000, failed(second)), after(0)),
  ]);

  expectWorked(works.machine, works.ended);
  expect(works.operations).toEqual(['backend']);

  expect(fails.ended.code, fails.ended.output).not.toBe(0);
  expect(fails.ended.stdout).not.toContain('Northgate Cover:');
  expect(fails.ended.output).toContain(second);
  expect(fails.ended.output, 'the reason from before the new operation').not.toContain(first);
  expect(fails.operations).toEqual(['backend']);
  // Far below the 15 minutes.
  expect(fails.ended.seconds).toBeLessThan(5 * 60);
  expect(fails.machine.node?.isRunning).toBe(true);
});

test('S50_AC4 create prints the address only after the API has answered there through our gateway, and not while it answers 503', async () => {
  const [ours, another] = await Promise.all([start(), start()]);
  const answered: number[] = [];
  ours.status = () => {
    answered.push(answered.length < 5 ? 503 : 200);
    return answered.at(-1)!;
  };
  // The answer is 200, and our gateway did not see the question.
  another.modes = {isLogEmpty: true};
  const [worked, refused] = await Promise.all([run(ours, 'create'), run(another, 'create')]);

  expectWorked(ours, worked);
  expect(answered.slice(0, 6)).toEqual([503, 503, 503, 503, 503, 200]);

  expect(refused.code, refused.output).not.toBe(0);
  expect(refused.stdout).not.toContain('Northgate Cover:');
  expect(refused.output).toContain(`does not answer at http://localhost:${another.port}`);
});

test('S50_AC5 for another backend create says that nothing was changed, and for a stopped cluster that it runs again and nothing else was changed', async () => {
  const machine = await start();
  expectWorked(machine, await run(machine, 'create'));
  machine.aks = {...machine.aks, ...OTHER_AKS, world: undefined, tokens: []};
  writeFileSync(personOf(machine), accessOf(OTHER_AKS));
  const {aks, inLocal, node} = machine;
  const refused = async (says: string, saysNot: string) => {
    const ended = await run(machine, 'create');
    expect(ended.code, ended.output).not.toBe(0);
    expect(ended.stdout).not.toContain('Northgate Cover:');
    expect(ended.output).toContain('delivers to another backend');
    expect(ended.output).toMatch(/aks\.sh delete/);
    expect(ended.output).toContain(says);
    expect(ended.output).not.toContain(saysNot);
    // Neither AKS, with its accounts and tokens, nor what is in the local cluster.
    expect({aks: machine.aks, inLocal: machine.inLocal, node: machine.node}).toEqual({aks, inLocal, node});
    return machine.clusterChanges(ended.id);
  };
  const [NOTHING, NOTHING_ELSE] = ['Nothing was changed.', 'The cluster runs again. Nothing else was changed.'];
  expect(await refused(NOTHING, 'runs again')).toEqual([]);
  // It runs, and create can ask it only after it has written its access file again.
  rmSync(machine.local('kubeconfig'));
  expect(await refused(NOTHING, 'runs again')).toEqual([]);

  machine.node = {...node!, isRunning: false, isPublished: false};
  expect(await refused(NOTHING_ELSE, NOTHING)).toEqual(['docker restart']);
});

// Production is only the half on AKS and its local cluster. What else runs in the same Docker stays as it is.

const MADE_BY_ANOTHER_FOLDER = `/northgate-checkout-${'c'.repeat(40)}`;
/** Another cluster of this Docker with an image, and with the files that its checkout keeps of it. */
function addOther(machine: FalseMachine, name: string, port: number, {isRunning = true, mark = machine.mark} = {}): void {
  const id = Buffer.from(name).toString('hex').padEnd(64, '0').slice(0, 64);
  machine.others = [...machine.others, {name, id, mark, port, isRunning, images: [`${name}-api:0123456`]}];
  if (mark === machine.mark) {
    for (const [file, text] of Object.entries({id: '', log: `the log of ${name}\n`, kubeconfig: accessOf(aksAt(name))})) {
      writeFileSync(join(machine.checkout.path, '.local', `kind-${name}.${file}`), text, {mode: 0o600});
    }
  }
}
const OLD = 'northgate-aks-dev';
/** The other clusters and their files. */
const othersOf = (machine: FalseMachine): {nodes: Other[]; files: Record<string, string>} => ({
  nodes: machine.others,
  files: Object.fromEntries(Object.entries(machine.files()).filter(([file]) => machine.others.some(({name}) => basename(file).startsWith(`kind-${name}.`)))),
});
/** The calls that name another cluster. `northgate-prod` alone is right: it is also the namespace on AKS. */
const callsFor = (machine: FalseMachine, run: string): string[] => machine.calls(run).map(({program, args}) => `${program} ${args.join(' ')}`)
  .filter((call) => machine.others.some(({name, id}) => call.includes(id.slice(0, 12)) || call.includes(`${name}-control-plane`) || call.includes(`kind-${name}`)
    || new RegExp(`(northgate\\.cluster=|--name[= ])${name}( |$)`).test(call)));

for (const [state, production, development] of [
  ['both run', {}, {}],
  ['production is stopped', {isRunning: false}, {}],
  ['development is stopped', {}, {isRunning: false}],
  ['another folder created production', {mark: MADE_BY_ANOTHER_FOLDER}, {}],
] as const) {
  test(`E35_AC1 create, a second create and delete change nothing of the local production and development when ${state}`, async () => {
    const machine = await start();
    addOther(machine, 'northgate-prod', 28280, production);
    addOther(machine, 'northgate-dev', 28180, development);
    const before = othersOf(machine);
    expect(Object.keys(before.files)).toHaveLength('mark' in production ? 3 : 6);
    for (const command of ['create', 'create', 'delete']) {
      const ended = await run(machine, command);
      expect(ended.code, ended.output).toBe(0);
      expect(othersOf(machine), command).toEqual(before);
      expect(callsFor(machine, ended.id), command).toEqual([]);
      // The same command did its own work.
      expect(machine.node?.isRunning ?? false).toBe(command === 'create');
    }
    expect(machine.changes().filter((call) => call.startsWith('kind create cluster'))).toHaveLength(1);
  });
}

test('E35_AC1 create and delete refuse a cluster northgate-aks-prod of another folder, and change nothing of it and of the local production', async () => {
  const machine = await start();
  addOther(machine, 'northgate-prod', 28280);
  machine.node = {id: 'a1'.repeat(32), mark: MADE_BY_ANOTHER_FOLDER, isRunning: true, isPublished: true, port: machine.port};
  const others = othersOf(machine);
  for (const command of ['create', 'delete']) {
    const before = now(machine);
    const refused = await run(machine, command);
    expect(refused.output).toContain('A cluster named northgate-aks-prod exists and this checkout did not create it.');
    expectNothingChanged(machine, refused, before);
    expect(othersOf(machine)).toEqual(others);
  }
});

test('E35_AC1 while the old cluster northgate-aks-dev has the port, create refuses and names the port, and it takes over and deletes nothing', async () => {
  const machine = await start();
  addOther(machine, OLD, machine.port);
  const others = othersOf(machine);
  const old = await WebServer.start('127.0.0.1', machine.port);
  try {
    const before = now(machine);
    const refused = await run(machine, 'create');
    expect(refused.output).toContain(`the port ${machine.port} `);
    expectNothingChanged(machine, refused, before);
    expect(othersOf(machine)).toEqual(others);
    // Nor does delete take it for its own.
    const deleted = await run(machine, 'delete');
    expect(deleted.code, deleted.output).toBe(0);
    expect(deleted.stdout).toContain('Only the local cluster northgate-aks-prod was deleted.');
    expect(othersOf(machine)).toEqual(others);
  } finally {
    await old.stop();
  }
});

test('E35_AC1 create works beside the old cluster when it is stopped and beside northgate-dev on AKS, and only the command of the README deletes the old one', async () => {
  const machine = await start();
  addOther(machine, OLD, machine.port, {isRunning: false});
  const [old] = machine.others;
  // As the script before left it on AKS.
  const left: World['objects'] = {
    '/Namespace/northgate-dev': {apiVersion: 'v1', kind: 'Namespace', metadata: {name: 'northgate-dev'}},
    ...Object.fromEntries((['argocd', 'page'] as const).map((name) => [`northgate-dev/ServiceAccount/${name}`, {apiVersion: 'v1', kind: 'ServiceAccount', metadata: {name, namespace: 'northgate-dev'}}])),
    'northgate-dev/Secret/northgate-passwords': {apiVersion: 'v1', kind: 'Secret', metadata: {name: 'northgate-passwords', namespace: 'northgate-dev'}, data: {DB_PASSWORD: 'b2xk', DB_APP_PASSWORD: 'b2xkIHRvbw=='}},
  };
  machine.aks = {...machine.aks, world: {objects: left, applications: {}}};
  const others = othersOf(machine);
  expectWorked(machine, await run(machine, 'create'));
  expect(othersOf(machine)).toEqual(others);
  expect(inAks(machine).objects).toMatchObject(left);
  // Production has passwords of its own.
  const own = Object.values(passwordsOf(inAks(machine)));
  expect(own).toHaveLength(2);
  expect(own.filter((password) => ['old', 'old too'].includes(password))).toEqual([]);

  // Now the old one is the cluster that the false programs know, and the new one is beside it.
  const {node: created} = machine;
  const files = (name: string) => Object.entries(machine.files()).filter(([file]) => basename(file).startsWith(`kind-${name}.`));
  const ofTheNewOne = files(CLUSTER);
  machine.name = OLD;
  machine.node = {id: old.id, mark: old.mark, isRunning: false, isPublished: false, port: old.port};
  machine.others = [{name: CLUSTER, id: created!.id, mark: created!.mark!, port: created!.port, isRunning: true, images: []}];
  const {aks, others: beside} = machine;
  const deleted = await run(machine, 'delete', ['--rehearsal', '--cluster', OLD]);
  expect(deleted.code, deleted.output).toBe(0);
  expect(machine.node).toBeNull();
  expect(files(OLD)).toEqual([]);
  expect({others: machine.others, aks: machine.aks, files: files(CLUSTER)}).toEqual({others: beside, aks, files: ofTheNewOne});
});

test('E35_AC1 without deployed/prod create says that a green run of release writes it, and it names release also when the version does not come', async () => {
  const machine = await start();
  // The branch of development does not count, and neither does a tag with the right name.
  machine.remote = {refs: {...OTHER_BRANCHES, 'refs/tags/deployed/prod': 'c2'.repeat(20)}};
  const before = now(machine);
  const none = await run(machine, 'create');
  expect(none.errors).toMatch(/has no branch deployed\/prod\b/);
  expect(none.errors).toMatch(/green run of release\b/);
  expect(none.errors).not.toMatch(/\bmain\b/);
  expectNothingChanged(machine, none, before);

  machine.remote = {refs: BRANCH};
  machine.halves = {backend: {afterCreate: [{after: 0, status: BUSY}]}, page: {afterCreate: [{after: 0, status: BUSY}]}, answerSeconds: ANSWER_SECONDS};
  const late = await run(machine, 'create');
  expect(late.code, late.output).not.toBe(0);
  expect(late.stdout).not.toContain('Northgate Cover:');
  expect(late.errors).toMatch(/version of deployed\/prod does not work/);
  expect(late.errors).toMatch(/job deploy of release\b/);
  expect(late.errors).not.toMatch(/\bmain\b/);
});


test('E35_AC7 create refuses an access file for a cluster on this computer before anything changes, also a second time, and with the right file it works', async () => {
  const machine = await start();
  addOther(machine, 'northgate-prod', 28280);
  const {aks} = machine;
  // A cluster answers there and accepts everything, as the local production would.
  const refused = async (server: string) => {
    machine.aks = {...machine.aks, server, ca: AKS.ca};
    writeFileSync(personOf(machine), accessOf({server, ca: AKS.ca}));
    const [before, others] = [now(machine), othersOf(machine)];
    const ended = await run(machine, 'create');
    for (const words of ['.local/aks.kubeconfig', 'on this computer', 'Nothing was changed']) {
      expect(ended.errors, server).toContain(words);
    }
    expectNothingChanged(machine, ended, before);
    expect(othersOf(machine), server).toEqual(others);
  };
  const LOCAL = ['https://127.0.0.1:6443', 'https://localhost:6443', 'https://0.0.0.0:6443', 'https://127.0.0.1', 'https://localhost', 'https://127.0.0.2:41999/'];
  for (const server of LOCAL) {
    await refused(server);
  }
  // Only the host counts: this one has the same words in its name.
  const real = {server: 'https://localhost-127.0.0.1.hcp.nowhere.example:443', ca: AKS.ca};
  machine.aks = {...aks, ...real};
  writeFileSync(personOf(machine), accessOf(real));
  expectWorked(machine, await run(machine, 'create'));
  expect(Object.keys(passwordsOf(inAks(machine)))).toHaveLength(2);
  await refused(LOCAL[0]);
});

test('E35_AC7 with an access file for a cluster on this computer the rehearsal works, and delete deletes only its own local cluster', async () => {
  const machine = await start();
  addOther(machine, 'northgate-prod', 28280);
  const others = othersOf(machine);
  const server = 'https://127.0.0.1:6443';
  machine.aks = {...machine.aks, server};
  writeFileSync(personOf(machine), accessOf({server, ca: AKS.ca}));
  // Without --rehearsal it is refused, so the file is one that counts.
  expect((await run(machine, 'create')).errors).toContain('on this computer');
  const rehearsal = await run(machine, 'create', ['--rehearsal']);
  expectWorked(machine, rehearsal);
  expect(machine.aks.world, 'the cluster of the access file').toBeUndefined();
  const deleted = await run(machine, 'delete');
  expect(deleted.code, deleted.output).toBe(0);
  expect(machine.node).toBeNull();
  expect(machine.aks.world, 'the cluster of the access file').toBeUndefined();
  expect(othersOf(machine)).toEqual(others);
});

// The two halves, as Kustomize makes them.

type Half = 'page' | 'backend';
const HALVES = {page: 'aks/overlays/prod/page', backend: 'aks/overlays/prod/backend'} as const;
const renders = new Map<string, Promise<KubeObject[]>>();
/** One render for all tests of a worker. A failure is the one of the test that asks for it. */
function objectsOf(half: Half | 'overlays/prod'): Promise<KubeObject[]> {
  const folder = half === 'overlays/prod' ? half : HALVES[half];
  const made = renders.get(folder) ?? render(folder);
  renders.set(folder, made);
  return made;
}

const withoutHash = (name: string): string => name.replace(/-[0-9a-z]{10}$/, '');
const nameOf = ({kind, metadata: {name}}: KubeObject): string => `${kind}/${kind === 'ConfigMap' ? withoutHash(name) : name}`;
const annotation = ({metadata: {annotations = {}}}: KubeObject, name: string): string | undefined => annotations[`argocd.argoproj.io/${name}`];
const waveOf = (object: KubeObject): number => Number(annotation(object, 'sync-wave') ?? 0);
const policies = (...names: string[]): string[] => names.map((name) => `NetworkPolicy/${name}`);
const OBJECTS: Record<Half, string[]> = {
  page: [
    'Namespace/northgate', 'Service/api', 'Service/web', 'Deployment/web', 'ConfigMap/web', 'Gateway/northgate', 'HTTPRoute/api', 'HTTPRoute/web', 'SnippetsFilter/api',
    'SnippetsFilter/web', 'SnippetsPolicy/northgate', ...policies('deny-all', 'dns', 'gateway', 'api', 'web'),
    'Deployment/tunnel', 'ConfigMap/tunnel', 'Job/backend-ready', ...policies('backend'),
  ],
  backend: [
    'Service/api', 'Deployment/api', 'Service/db', 'StatefulSet/db', 'Job/migrations', ...policies('deny-all', 'dns', 'api', 'db', 'migrations'),
    'CiliumNetworkPolicy/dns-of-the-machine', ...policies('keys-of-the-login'),
  ],
};

/** What people outside a cluster could reach, each with its reason. A Gateway is one too: only the page has it, in the local cluster. */
function publicEntries(objects: KubeObject[]): string[] {
  const routes = objects.filter((object) => object.kind === 'Ingress' || group(object) === 'gateway.networking.k8s.io').map((object) => `${nameOf(object)} is an entry`);
  const services = ofKind(objects, 'Service').flatMap((object) => {
    const {type = 'ClusterIP', externalIPs = []} = object.spec as {type?: string; externalIPs?: string[]};
    return [...(type === 'ClusterIP' ? [] : [`${nameOf(object)} is of type ${type}`]), ...(externalIPs.length ? [`${nameOf(object)} has externalIPs`] : [])];
  });
  const pods = workloads(objects).flatMap(({kind, name, pod: spec}) => [
    ...((spec as {hostNetwork?: boolean}).hostNetwork ? [`${kind}/${name} has hostNetwork`] : []),
    ...containersOf(spec).flatMap((one) => (one as {ports?: {hostPort?: number}[]}).ports ?? []).flatMap(({hostPort}) => (hostPort ? [`${kind}/${name} has hostPort ${hostPort}`] : [])),
  ]);
  return [...routes, ...services, ...pods].sort(byName);
}

test('E34_AC6 E35_AC2 nothing on AKS can be reached from the internet, and the page has only the entry of its local gateway', async () => {
  expect(publicEntries(await objectsOf('backend'))).toEqual([]);
  // The same question finds the entries of the page, which nobody outside the Mac reaches.
  expect(publicEntries(await objectsOf('page'))).toEqual(['Gateway/northgate is an entry', 'HTTPRoute/api is an entry', 'HTTPRoute/web is an entry']);
});

for (const [half, namespace, count] of [['page', 'northgate', 20], ['backend', BACKEND, 12]] as const) {
  test(`E34_AC6 E35_AC2 the ${half} has exactly its ${count} objects, all in ${namespace}`, async () => {
    const objects = await objectsOf(half);
    expect(OBJECTS[half]).toHaveLength(count);
    expect(objects.map(nameOf).sort(byName)).toEqual(OBJECTS[half].toSorted(byName));
    expect(objects.filter(({kind, metadata}) => kind !== 'Namespace' && metadata.namespace !== namespace).map(nameOf)).toEqual([]);
  });

  test(`E34_AC6 E35_AC2 every container of the ${half} has the settings of E06, and every image has a digest, also one that is a volume`, async () => {
    const all = workloads(await objectsOf(half));
    expect(all.flatMap(({kind, name, pod: spec}) => missingSettings(name, spec, kind === 'Job'))).toEqual([]);
    expect(all.filter(({pod: spec}) => spec.automountServiceAccountToken !== false).map(({name}) => name), 'with a token of its own cluster').toEqual([]);
    expect(all.filter(({pod: spec}) => spec.enableServiceLinks !== false).map(({name}) => name)).toEqual([]);
    const volumes = all.flatMap(({pod: {volumes: found = []}}) => (found as {image?: {reference: string}}[]).flatMap(({image}) => image?.reference ?? []));
    const images = [...all.flatMap(({pod: spec}) => containersOf(spec).map(({image}) => image)), ...volumes];
    expect(images.filter((image) => !/^[^\s@]+@sha256:[0-9a-f]{64}$/.test(image))).toEqual([]);
    expect(volumes).toEqual(half === 'page' ? [expect.stringMatching(/^registry\.k8s\.io\/kubectl[:@]/)] : []);
  });
}

/** The settings of the login, which the API of AKS reads from another place. */
const LOGIN = ['OIDC_ISSUER_URI', 'OIDC_AUDIENCE', 'OIDC_JWK_SET_URI'];
type Volume = {name: string; configMap?: {name: string; items?: {key: string; path: string}[]}; secret?: object; image?: object};
const volumesOf = ({volumes = []}: PodSpec): Volume[] => volumes;

/** An object without what the halves change: the namespace, the three settings of the login, and the configuration of the page. */
function common(object: KubeObject): unknown {
  const copy = JSON.parse(JSON.stringify(object)) as KubeObject;
  delete copy.metadata.namespace;
  for (const {name, pod: spec} of workloads([copy])) {
    if (name === 'api') {
      spec.containers.forEach((one) => { one.env = one.env?.filter((variable) => !LOGIN.includes(variable.name)); });
    }
    if (name === 'web') {
      const added = volumesOf(spec).filter(({configMap}) => configMap?.name === 'northgate-address').map((one) => one.name);
      spec.volumes = volumesOf(spec).filter((one) => !added.includes(one.name)).map((one) => (one.configMap ? {...one, configMap: {...one.configMap, name: withoutHash(one.configMap.name)}} : one));
      spec.containers.forEach((one) => { one.volumeMounts = one.volumeMounts?.filter((mount) => !added.includes(mount.name)); });
    }
  }
  return copy;
}

test('E34_AC6 E35_AC2 what both halves take from extras/deploy/base is as in the local production, except the login and the configuration of the page', async () => {
  const production = new Map((await objectsOf('overlays/prod')).map((object) => [nameOf(object), object]));
  const NEW = ['Deployment/tunnel', 'ConfigMap/tunnel', 'Job/backend-ready', 'NetworkPolicy/backend', 'CiliumNetworkPolicy/dns-of-the-machine', 'NetworkPolicy/keys-of-the-login'];
  for (const half of ['page', 'backend'] as const) {
    const shared = (await objectsOf(half)).filter((object) => !NEW.includes(nameOf(object)) && nameOf(object) !== 'ConfigMap/web');
    expect(shared).toHaveLength(OBJECTS[half].length - (half === 'page' ? 5 : 2));
    expect(shared.map(common)).toEqual(shared.map((object) => common(production.get(nameOf(object))!)));
  }
});

test('E34_AC2 E35_AC2 the API takes the three settings of the login from northgate-address, and no file of extras/deploy/aks/ has an ID or an address of AKS', async () => {
  const [api] = workload(await objectsOf('backend'), 'Deployment', 'api').pod.containers;
  const settings = (api.env ?? []).filter(({name}) => name.startsWith('OIDC_')).map(({name, value, valueFrom}) => ({name, value, from: valueFrom?.configMapKeyRef}));
  expect(settings.toSorted((one, other) => byName(one.name, other.name))).toEqual(LOGIN.toSorted(byName).map((name) => ({name, value: undefined, from: {name: 'northgate-address', key: name}})));

  const files = filesOfDeploy().filter((file) => file.startsWith('extras/deploy/aks/'));
  expect(files).toContain('extras/deploy/aks/aks.sh');
  // The example of a README has only zeros.
  const ids = /\b(?!0{8}-)[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}\b|\.azmk8s\.io|\.onmicrosoft\.com/gi;
  expect(files.flatMap((file) => (read(file).match(ids) ?? []).map(() => file))).toEqual([]);
});

test('E35_AC2 every object of the local production is in one of the halves, except the five of the local login, and the API has 2 instances', async () => {
  const production = (await objectsOf('overlays/prod')).map(nameOf);
  const [page, backend] = [(await objectsOf('page')).map(nameOf), (await objectsOf('backend')).map(nameOf)];
  expect(production.filter((name) => ![...page, ...backend].includes(name) && name !== 'ConfigMap/web').sort(byName))
    .toEqual(['Deployment/keycloak', 'HTTPRoute/login', 'NetworkPolicy/keycloak', 'Service/keycloak', 'SnippetsFilter/keycloak']);
  // By hand, so that a change of both sides is seen too.
  const {spec, pod: {containers: [{resources}]}} = workload(await objectsOf('backend'), 'Deployment', 'api');
  expect({replicas: spec.replicas, ...resources}).toEqual({replicas: 2, requests: {cpu: '200m', memory: '384Mi'}, limits: {memory: '512Mi'}});
  expect(workload(await objectsOf('backend'), 'StatefulSet', 'db').spec.replicas).toBe(1);
});

test('E35_AC2 no half has something of the local login, of development or, in the page, of the database, and the page takes its login only from northgate-address', async () => {
  // The base allows traffic to Keycloak in these policies. There is no such pod, so they open nothing.
  const allowed = {page: ['NetworkPolicy/api', 'NetworkPolicy/gateway'], backend: ['NetworkPolicy/api']};
  // The configuration of Nginx explains itself in comments, which are the same in every environment.
  const withoutComments = (_: string, value: unknown) => (typeof value === 'string' ? value.split('\n').filter((line) => !/^\s*#/.test(line)).join('\n') : value);
  for (const half of ['page', 'backend'] as const) {
    const texts = (await objectsOf(half)).map((object) => ({name: nameOf(object), text: JSON.stringify(object, withoutComments)}));
    const having = (words: RegExp) => texts.filter(({text}) => words.test(text)).map(({name}) => name).sort(byName);
    expect(having(/keycloak/i), half).toEqual(allowed[half]);
    // Not the label northgate.dev/step and the files of /dev.
    expect(having(/(?<![\w./])dev(?![\w./])|\bdevelopment\b|(?:deployed|overlays)\/dev\b/i), half).toEqual([]);
    expect(having(/AGENT_|KC_|\/realms\//), half).toEqual([]);
  }
  const page = await objectsOf('page');
  expect(page.filter((object) => /DB_|postgres/i.test(JSON.stringify(object))).map(nameOf)).toEqual([]);
  const web = workload(page, 'Deployment', 'web').pod;
  expect(volumesOf(web).flatMap(({configMap}) => configMap?.name ?? []).map(withoutHash).sort(byName)).toEqual(['northgate-address', 'web']);
  // Nothing lies over the login.json of the image, which names Keycloak: Nginx answers with the other one.
  expect(web.containers.flatMap(({volumeMounts = []}) => volumeMounts.map(({mountPath}) => mountPath)).filter((path) => path.includes('login'))).toEqual(['/login']);
});

/** `file: text` for each trace of development in these files. */
const tracesOfDevelopment = (texts: Record<string, string>): string[] => Object.entries(texts).flatMap(([file, text]) =>
  [...`${file}\n${text}`.matchAll(/northgate-dev|northgate-aks-dev|deployed\/dev|overlays\/dev|\.\.\/dev\//g)].map(([found]) => `${file}: ${found}`));

test('E35_AC4 no script and no manifest of extras/deploy/aks/ names development, and one that does is found', () => {
  const wrong = {'a.sh': 'branch=deployed/dev\n', 'b.yaml': '# As overlays/dev.\nnamespace: northgate-dev\n', 'c.yaml': '# (../../dev/backend)\n', 'extras/deploy/aks/overlays/dev/d.yaml': '', 'e.sh': 'name=northgate-aks-dev\n'};
  expect(tracesOfDevelopment(wrong)).toEqual(['a.sh: deployed/dev', 'b.yaml: overlays/dev', 'b.yaml: northgate-dev', 'c.yaml: ../dev/', 'extras/deploy/aks/overlays/dev/d.yaml: overlays/dev', 'e.sh: northgate-aks-dev']);
  expect(tracesOfDevelopment({'right.sh': 'exec 2>/dev/null\n# northgate.dev/step\n'})).toEqual([]);
  const files = filesOfDeploy().filter((file) => file.startsWith('extras/deploy/aks/') && file !== 'extras/deploy/aks/README.md');
  expect(files).toEqual(expect.arrayContaining(['extras/deploy/aks/aks.sh', 'extras/deploy/aks/access.yaml', 'extras/deploy/aks/applications.yaml']));
  expect(tracesOfDevelopment(Object.fromEntries(files.map((file) => [file, read(file)])))).toEqual([]);
});

/** The words of a command with the variables of the container in their places, as Kubernetes writes them. */
const wordsOf = ({command = [], args = [], env = []}: Container): string =>
  [...command, ...args].join(' ').replace(/\$\((\w+)\)/g, (all, name: string) => env.find((one) => one.name === name)?.value ?? all);
const secondsOf = (words: string): number => {
  const [, amount, unit] = /--timeout[= ](\d+)(s|m)\b/.exec(words) ?? [];
  return Number(amount) * (unit === 'm' ? 60 : 1);
};

test('E34_AC3 E35_AC3 a new version is in the API, in its migrations and in the job of the page, which waits for exactly this image', async () => {
  expect(existsSync(join(DEPLOY, HALVES.page)), `extras/deploy/${HALVES.page} exists`).toBe(true);
  const folder = realpathSync(mkdtempSync(join(tmpdir(), 'northgate-aks-')));
  try {
    const deploy = join(folder, 'deploy');
    cpSync(DEPLOY, deploy, {recursive: true});
    const version = madeUp('a version of both halves');
    const [api, web] = [reference(version['northgate-api']), reference(version['northgate-web'])];
    writeFileSync(join(deploy, IMAGES_FILE), imagesFile(version));
    const [page, backend] = await Promise.all([render(HALVES.page, deploy), render(HALVES.backend, deploy)]);
    const imagesOf = (objects: KubeObject[], kind: string, name: string) => containersOf(workload(objects, kind, name).pod).map(({image}) => image);
    expect({api: imagesOf(backend, 'Deployment', 'api'), migrations: imagesOf(backend, 'Job', 'migrations'), web: imagesOf(page, 'Deployment', 'web')})
      .toEqual({api: [api], migrations: [api], web: [web]});

    const {pod: spec} = workload(page, 'Job', 'backend-ready');
    const steps = containersOf(spec).map(wordsOf);
    expect(steps).toEqual([
      expect.stringMatching(/\bwait\b.*--for[= ]create\b/), expect.stringMatching(/\bwait\b.*--for[= ]jsonpath=/), expect.stringMatching(/\brollout status\b/),
    ]);
    expect(steps.filter((words) => !/\bdeploy(ment)?s?(\.apps)?[/ ]api\b/.test(words)), 'steps for something else than the API').toEqual([]);
    expect(/--for[= ]jsonpath=["']?\{\.spec\.template\.spec\.containers\[[^\]]+\]\.image\}["']?=["']?([^\s"']+)/.exec(steps[1])?.[1]).toBe(api);
    expect(steps.map(secondsOf), 'the limits of the three steps').toEqual([180, 180, 300]);
  } finally {
    rmSync(folder, {recursive: true, force: true});
  }
});

test('E34_AC3 E35_AC3 the page changes nothing that runs before its job has seen the backend, and the backend changes its API after the migrations', async () => {
  const hooks = {hook: 'Sync', policy: 'BeforeHookCreation', wave: 1};
  const hookOf = (object: KubeObject) => ({hook: annotation(object, 'hook'), policy: annotation(object, 'hook-delete-policy'), wave: waveOf(object)});
  for (const [half, job] of [['page', 'backend-ready'], ['backend', 'migrations']] as const) {
    const objects = await objectsOf(half);
    expect(ofKind(objects, 'Job').map((object) => ({name: object.metadata.name, ...hookOf(object)}))).toEqual([{name: job, ...hooks}]);
    // The policies and a new ConfigMap change nothing that runs: its name has the hash of what is in it.
    const before = objects.filter((object) => waveOf(object) < 1).map(nameOf);
    const harmless = half === 'page' ? ['ConfigMap/tunnel', 'ConfigMap/web', 'Namespace/northgate'] : ['Service/db', 'StatefulSet/db'];
    expect(before.filter((name) => !/^(Cilium)?NetworkPolicy\//.test(name)).sort(byName)).toEqual(harmless);
    expect(ofKind(objects, 'ConfigMap').filter(({metadata: {name}}) => withoutHash(name) === name).map(nameOf), 'without a hash').toEqual([]);
  }
  // A failed try ends the job for good, and the next one is a new job.
  const {spec, pod: {restartPolicy}} = workload(await objectsOf('page'), 'Job', 'backend-ready');
  expect({restartPolicy, backoffLimit: spec.backoffLimit}).toEqual({restartPolicy: 'Never', backoffLimit: 0});
  expect(spec.activeDeadlineSeconds ?? Infinity, 'the three steps together need 11 minutes').toBeGreaterThanOrEqual(660);
  // The page has another configuration only with a version, so a rollback of the branch also takes it back.
  const web = workload(await objectsOf('page'), 'Deployment', 'web');
  const names = ofKind(await objectsOf('page'), 'ConfigMap').map(({metadata}) => metadata.name);
  expect(volumesOf(web.pod).flatMap(({configMap}) => configMap?.name ?? []).filter((name) => names.includes(name))).toHaveLength(1);
});

const group = ({apiVersion}: KubeObject): string => (apiVersion.includes('/') ? apiVersion.split('/')[0] : '');
const kindsOf = (objects: KubeObject[]): string[] => [...new Set(objects.map((object) => `${group(object)}/${object.kind}`))].sort(byName);
const applications = () => objectsIn('aks/applications.yaml');

test('E34_AC3 E35_AC1 both halves follow deployed/prod with the options of the local production, and only the page tries again for ever', async () => {
  const all = ofKind(await applications(), 'Application');
  const [production] = ofKind(await objectsIn('argocd/prod.yaml'), 'Application');
  expect(all.map(({metadata}) => metadata.namespace)).toEqual(['argocd', 'argocd']);
  for (const half of ['page', 'backend'] as const) {
    const found = all.filter(({spec: {source}}) => source.path === `deploy/${HALVES[half]}`);
    expect(found, half).toHaveLength(1);
    const {source, syncPolicy: {retry, ...options}} = found[0].spec;
    expect(source).toEqual({repoURL: production.spec.source.repoURL, targetRevision: 'deployed/prod', path: `deploy/${HALVES[half]}`});
    const {retry: ofProduction, ...optionsOfProduction} = production.spec.syncPolicy;
    expect({...options, syncOptions: options.syncOptions.toSorted(byName)}).toEqual({...optionsOfProduction, syncOptions: optionsOfProduction.syncOptions.toSorted(byName)});
    if (half === 'backend') {
      // Each try runs the migrations.
      expect(retry).toEqual(ofProduction);
    } else {
      expect(retry).toMatchObject({limit: -1, refresh: true});
      expect(['60s', '1m', '1m0s', '30s'], 'the longest pause').toContain(retry.backoff.maxDuration);
    }
  }
});

test('E34_AC5 E35_AC4 each project allows only this repository, its own namespace and exactly the kinds of its half', async () => {
  const objects = await applications();
  expect([ofKind(objects, 'AppProject').length, ofKind(objects, 'Application').length, objects.length]).toEqual([2, 2, 4]);
  const servers: Record<string, string> = {};
  for (const [half, namespace, wide] of [['page', 'northgate', [{group: '', kind: 'Namespace', name: 'northgate'}]], ['backend', BACKEND, []]] as const) {
    const application = ofKind(objects, 'Application').find(({spec: {source}}) => source.path === `deploy/${HALVES[half]}`);
    expect(application, `the application with the path deploy/${HALVES[half]}`).toBeDefined();
    const {spec} = application!;
    const project = ofKind(objects, 'AppProject').find(({metadata}) => metadata.name === spec.project)!;
    expect(project, `the project of the ${half}`).toBeDefined();
    // Argo CD does not compare the name of a cluster here, only its address.
    expect(spec.destination).toEqual({server: spec.destination.server, namespace});
    expect(project.spec.destinations).toEqual([spec.destination]);
    expect(project.spec.sourceRepos).toEqual([spec.source.repoURL]);
    expect(project.spec.clusterResourceWhitelist ?? []).toEqual(wide);
    const allowed = (project.spec.namespaceResourceWhitelist as {group: string; kind: string}[]).map((one) => `${one.group}/${one.kind}`);
    const rendered = (await objectsOf(half)).filter(({kind}) => kind !== 'Namespace');
    expect(allowed.sort(byName)).toEqual(kindsOf(rendered));
    servers[half] = spec.destination.server;
  }
  expect(servers.page).toBe(IN_CLUSTER);
  expect(servers.backend).not.toBe(IN_CLUSTER);
  // aks.sh writes the address in place of a word.
  expect(servers.backend).toMatch(/^[A-Z_]+$/);
});

type RuleOfRole = {apiGroups: string[]; resources: string[]; verbs: string[]; resourceNames?: string[]};
/** `group/resource verb` of each permission. */
const permissions = (rules: RuleOfRole[]): string[] => rules.flatMap(({apiGroups, resources, verbs}) =>
  apiGroups.flatMap((one) => resources.flatMap((resource) => verbs.map((verb) => `${one}/${resource} ${verb}`)))).sort(byName);
const PLURALS: Record<string, string> = {
  Service: 'services', Deployment: 'deployments', StatefulSet: 'statefulsets', Job: 'jobs', NetworkPolicy: 'networkpolicies', CiliumNetworkPolicy: 'ciliumnetworkpolicies',
};

test('E34_AC5 E35_AC4 on AKS Argo CD changes only the kinds of the backend, the page only opens a connection to a pod, and nobody reads a Secret', async () => {
  const objects = await objectsIn('aks/access.yaml');
  expect(objects.map(nameOf).sort(byName)).toEqual([
    `Namespace/${BACKEND}`, ...['Role', 'RoleBinding', 'ServiceAccount'].flatMap((kind) => ['argocd', 'page'].map((name) => `${kind}/${name}`)),
  ].sort(byName));
  expect(objects.filter(({kind, metadata}) => kind !== 'Namespace' && metadata.namespace !== BACKEND).map(nameOf)).toEqual([]);
  expect(objects.find(({kind}) => kind === 'Namespace')!.metadata.labels?.['pod-security.kubernetes.io/enforce']).toBe('restricted');
  const role = (name: string) => permissions((objects.find((object) => nameOf(object) === `Role/${name}`) as KubeObject & {rules: RuleOfRole[]}).rules);

  const reads = (...resources: string[]) => resources.flatMap((resource) => ['get', 'list', 'watch'].map((verb) => `${resource} ${verb}`));
  const changed = kindsOf(await objectsOf('backend')).map((name) => name.split('/')).map(([one, kind]) => `${one}/${PLURALS[kind] ?? `an unknown kind ${kind}`}`);
  const [onlyRead, all] = [['/pods', '/persistentvolumeclaims', 'apps/replicasets'], role('argocd')];
  expect(all).toEqual([...reads(...changed, ...onlyRead), ...changed.flatMap((resource) => ['create', 'update', 'patch', 'delete'].map((verb) => `${resource} ${verb}`))].sort(byName));
  expect(role('page')).toEqual([...reads('/pods', '/services', 'apps/deployments'), '/pods/portforward create'].sort(byName));

  for (const name of ['argocd', 'page']) {
    const {roleRef, subjects} = objects.find((object) => nameOf(object) === `RoleBinding/${name}`) as unknown as {roleRef: object; subjects: object[]};
    expect(roleRef).toEqual({apiGroup: 'rbac.authorization.k8s.io', kind: 'Role', name});
    expect(subjects).toEqual([{kind: 'ServiceAccount', name, namespace: BACKEND}]);
  }
});

test('E34_AC5 Argo CD accepts that it may not list every kind on AKS', async () => {
  const file = 'aks/argocd-values.yaml';
  expect(existsSync(join(DEPLOY, file)), `extras/deploy/${file} exists`).toBe(true);
  const values = await valuesIn(file);
  expect(values.configs?.cm?.['resource.respectRBAC']).toBe('normal');
});

const INTERNET: Place = {name: 'the internet', address: '203.0.113.10'};
const PRIVATE = ['10.0.0.1', '10.224.0.4', '172.16.0.9', '172.31.255.1', '192.168.1.1', '169.254.169.254', '100.64.0.1'].map((address): Place => ({name: address, address}));

test('E34_AC6 E35_AC2 on AKS only the API leaves the namespace, to port 443 of the internet and to no private address, and the names are found', async () => {
  const objects = await objectsOf('backend');
  const places = Object.fromEntries((['api', 'db', 'migrations'] as const).map((name) =>
    [name, pod(name, workloads(objects).find((one) => one.name === name)!.labels, BACKEND)]));
  const reached = (from: Place) => [INTERNET, ...PRIVATE, ...Object.values(places)].flatMap((to) => [80, 443, 5432, 6443, 8080]
    .filter((port) => to !== from && allows(objects, from, to, port, 'TCP', BACKEND)).map((port) => `${to.name} ${port}`));
  expect(reached(places.api)).toEqual(['the internet 443', 'db 5432']);
  expect(reached(places.migrations)).toEqual(['db 5432']);
  expect(reached(places.db)).toEqual([]);
  const [names] = ofKind(objects, 'CiliumNetworkPolicy');
  const port = (protocol: string) => ({port: '53', protocol});
  // The rule that was tried on AKS (E11, "Names").
  expect(names.spec).toEqual({endpointSelector: {}, egress: [{toEntities: ['host'], toPorts: [{ports: [port('UDP'), port('TCP')]}]}]});
});

test('E34_AC6 E35_AC2 in the local cluster only the tunnel and the job of the page reach the API of Kubernetes, and only the gateway reaches the tunnel', async () => {
  const objects = await objectsOf('page');
  const of = (kind: string, name: string) => pod(name, workload(objects, kind, name).labels);
  const [tunnel, job, web] = [of('Deployment', 'tunnel'), of('Job', 'backend-ready'), of('Deployment', 'web')];
  const gateway = pod('gateway', {'gateway.networking.k8s.io/gateway-name': 'northgate'});
  const ports = (from: Place, to: Place) => [22, 80, 443, 5432, 6443, 8080].filter((port) => allows(objects, from, to, port));
  expect({tunnel: ports(tunnel, INTERNET), job: ports(job, INTERNET), web: ports(web, INTERNET), gateway: ports(gateway, INTERNET)})
    .toEqual({tunnel: [443, 6443], job: [443, 6443], web: [], gateway: []});
  // The Service of the API finds the tunnel by its label.
  const [service] = ofKind(objects, 'Service').filter(({metadata}) => metadata.name === 'api');
  expect(workload(objects, 'Deployment', 'tunnel').labels).toMatchObject(service.spec.selector);
  expect({gateway: ports(gateway, tunnel), web: ports(web, tunnel), job: ports(job, tunnel)}).toEqual({gateway: [8080], web: [], job: []});
  const dns: Place = {name: 'DNS', labels: {'k8s-app': 'kube-dns'}, namespace: namespaceLabels('kube-system')};
  expect([tunnel, job].map((from) => allows(objects, from, dns, 53, 'UDP'))).toEqual([true, true]);
  // The service of the gateway finds only the tunnel there, and never the pod of the job.
  expect(workload(objects, 'Job', 'backend-ready').labels).not.toMatchObject(service.spec.selector);
});

// What runs in a container: the Nginx of the page and the tunnel.

const DOCKERFILE = read('prueba/src/frontend/Dockerfile');
const [, NGINX] = /^FROM (\S*nginx\S*)$/m.exec(DOCKERFILE)!;

type Files = Record<string, {text: string; mode?: number}>;
/** The files that a container of this pod gets from the ConfigMaps of the list, or from `others`, by the name of the ConfigMap. */
function mounted(objects: KubeObject[], spec: PodSpec, {volumeMounts = []}: Container, others: Record<string, Record<string, string>> = {}): Files {
  const maps = {...Object.fromEntries(ofKind(objects, 'ConfigMap').map(({metadata, data = {}}) => [metadata.name, data])), ...others};
  return Object.fromEntries((volumeMounts as {name: string; mountPath: string; subPath?: string}[]).flatMap(({name, mountPath, subPath}) => {
    const map = volumesOf(spec).find((one) => one.name === name)?.configMap;
    if (!map) {
      return [];
    }
    const data = maps[map.name];
    expect(data, `the ConfigMap ${map.name}`).toBeDefined();
    const items = map.items ?? Object.keys(data).map((key) => ({key, path: key}));
    return items.filter(({path}) => subPath === undefined || path === subPath).map(({key, path}) => [subPath === undefined ? join(mountPath, path) : mountPath, {text: data[key], mode: 0o644}]);
  }));
}

/** Runs one container of the image of Nginx without a network. Its files are copied: a mount does not work where the evals run. */
async function withContainer(files: Files, {env = [], command = []}: {env?: string[]; command?: string[]}, body: (inside: (...words: string[]) => Promise<string>, id: string) => Promise<void>): Promise<void> {
  const folder = mkdtempSync(join(tmpdir(), 'northgate-aks-'));
  chmodSync(folder, 0o755);
  const id = await docker('create', '--init', '--network', 'none', ...env.flatMap((one) => ['--env', one]), NGINX, ...command);
  try {
    for (const [index, [place, {text, mode}]] of Object.entries(files).entries()) {
      // One tree for each file, so that no folder of the image gets the permissions of ours.
      const tree = join(folder, String(index));
      mkdirSync(dirname(join(tree, place)), {recursive: true, mode: 0o755});
      writeFileSync(join(tree, place), text);
      chmodSync(join(tree, place), mode ?? 0o644);
      await docker('cp', `${tree}/.`, `${id}:/`);
    }
    await docker('start', id);
    await body((...words) => docker('exec', id, ...words), id);
  } finally {
    await docker('rm', '--force', '--volumes', id);
    rmSync(folder, {recursive: true, force: true});
  }
}

const HEADERS = ['content-type', 'cache-control', 'content-security-policy', 'x-content-type-options', 'referrer-policy'];
type Page = {status: number; headers: Record<string, string | undefined>; body: string};

/** The answers of an Nginx with these files, for `METHOD path`. */
async function answers(files: Files, questions: string[]): Promise<Page[]> {
  const found: Page[] = [];
  const others = [...DOCKERFILE.matchAll(/^COPY (nginx\/\S+) (\S+)$/gm)].filter(([, file]) => file !== 'nginx/default.conf');
  const all: Files = {'/etc/nginx/conf.d/default.conf': {text: ''}, ...Object.fromEntries(others.map(([, file, place]) => [place, {text: read(`prueba/src/frontend/${file}`)}])), ...files};
  await withContainer(all, {}, async (inside, id) => {
    await expect.poll(async () => (await docker('inspect', '--format', '{{.State.Running}}', id)) === 'true'
      ? inside('curl', '-s', '-o', '/dev/null', 'http://127.0.0.1:8080/').then(() => 'answers', () => 'starts')
      : execute('docker', ['logs', id]).then(({output}) => `ended: ${output}`), {message: 'Nginx', timeout: 30_000}).toBe('answers');
    for (const [method, path] of questions.map((question) => question.split(' '))) {
      const [head, ...body] = (await inside('curl', '-s', '-i', '--max-time', '10', '-X', method, `http://127.0.0.1:8080${path}`)).split(/\r?\n\r?\n/);
      const [first, ...lines] = head.split(/\r?\n/);
      const headers = Object.fromEntries(lines.map((line) => [line.slice(0, line.indexOf(':')).toLowerCase(), line.slice(line.indexOf(':') + 1).trim()]));
      found.push({status: Number(first.split(' ')[1]), headers: Object.fromEntries(HEADERS.map((name) => [name, headers[name]])), body: body.join('\n\n').trim()});
    }
  });
  return found;
}

test('E34_AC2 the Nginx of the page answers /login.json and every address of the page as the one of extras/infra/page/', async () => {
  const objects = await objectsOf('page');
  const {pod: spec} = workload(objects, 'Deployment', 'web');
  const login = loginOfTemplate();
  const ours = mounted(objects, spec, spec.containers[0], {'northgate-address': {'login.json': login}});
  const template = read('extras/infra/page/default.conf.template').replace(/\$\{(\w+)\}/g, (_, name: string) => ({...IDS, API_HOST: 'backend.example'} as Record<string, string>)[name]);
  const questions = ['GET /login.json', 'GET /login.json?again=1', 'GET /', 'GET /policies', 'GET /policies/1?text=a', 'GET /50x.html'];
  const [found, expected] = await Promise.all([answers(ours, [...questions, 'POST /login.json']), answers({'/etc/nginx/conf.d/default.conf': {text: template}}, [...questions, 'POST /login.json'])]);
  // First what the other one says, by hand.
  expect(expected[0]).toMatchObject({status: 200, headers: {'content-type': 'application/json', 'cache-control': 'no-store'}, body: login});
  expect(expected[2].headers['content-security-policy']).toContain("connect-src 'self' https://login.microsoftonline.com;");
  expect(found.slice(0, -1).map((answer, index) => ({question: questions[index], ...answer}))).toEqual(expected.slice(0, -1).map((answer, index) => ({question: questions[index], ...answer})));
  expect([found.at(-1)!.status, expected.at(-1)!.status]).toEqual([405, 405]);
});

test('E34_AC4 the tunnel has two pods in place of the API, is ready only when the API answers through it, and never by its liveness', async () => {
  const objects = await objectsOf('page');
  const {spec, pod: {containers}} = workload(objects, 'Deployment', 'tunnel');
  expect(spec.replicas).toBe(2);
  expect(String(spec.strategy?.rollingUpdate?.maxUnavailable)).toMatch(/^0%?$/);
  expect(containers).toHaveLength(1);
  // The same Nginx as the page, so there is no new image.
  expect(containers[0].image.split('@')[1]).toBe(NGINX.split('@')[1]);
  expect(containers[0].readinessProbe?.httpGet).toEqual({path: '/api/v1/health/liveness', port: 8080});
  expect(containers[0].livenessProbe?.httpGet, 'a question to the backend').toBeUndefined();
});

/*
 * The real script of the tunnel, with a false kubectl and a false wget. Both do what /control says at this moment. /control/starts gets each start of
 * kubectl: the seconds since the start of the machine, how many questions wget had asked before, and the arguments. The answer of the question N is
 * the line N of /control/answers, or the last one. One that `hangs` needs the time that the script gives it, or never ends.
 */
const FALSE_KUBECTL = `#!/bin/sh
echo "$(cut -d' ' -f1 /proc/uptime) $(wc -l </control/asked) $*" >>/control/starts
case $(cat /control/kubectl) in
  ends) exit 0 ;;
  fails) echo 'Unable to connect to the server: dial tcp: i/o timeout' >&2; exit 1 ;;
esac
while :; do sleep 1; done
`;
const FALSE_WGET = `#!/bin/sh
cut -d' ' -f1 /proc/uptime >>/control/asked
number=$(wc -l </control/asked)
answer=$(sed -n "\${number}p" /control/answers)
[ -n "$answer" ] || answer=$(tail -n 1 /control/answers)
limit=''
while [ $# -gt 0 ]; do
  case $1 in
    -T | -m | --timeout | --max-time) limit=$2; shift ;;
    -T* | -m*) limit=\${1#-?} ;;
    --timeout=* | --max-time=*) limit=\${1#*=} ;;
  esac
  shift
done
case $answer in
  works) exit 0 ;;
  hangs) if [ -n "$limit" ]; then sleep "$limit"; else sleep 1000; fi ;;
esac
exit 1
`;
type Start = {at: number; asked: number; words: string};
type Tunnel = {
  set: (kubectl: 'ends' | 'fails' | 'stays', ...answers: ('works' | 'refuses' | 'hangs')[]) => Promise<void>;
  starts: () => Promise<Start[]>; asked: () => Promise<number[]>; isAlive: () => Promise<boolean>; stopLoop: () => Promise<void>;
};

async function withTunnel(kubectl: 'ends' | 'stays', body: (tunnel: Tunnel) => Promise<void>, ...first: ('works' | 'refuses' | 'hangs')[]): Promise<void> {
  const objects = await objectsOf('page');
  const {pod: spec} = workload(objects, 'Deployment', 'tunnel');
  const [container] = spec.containers;
  const {env = [], command = [], args = [], volumeMounts = [], livenessProbe} = container;
  const placeOf = (kind: 'image' | 'secret') => volumeMounts.find(({name}) => volumesOf(spec).find((one) => one.name === name)?.[kind])?.mountPath;
  const place = placeOf('image');
  expect(place, 'the place of kubectl, an image as a volume').toBeDefined();
  const program = {mode: 0o755};
  const control = {mode: 0o666};
  const files: Files = {
    ...mounted(objects, spec, container),
    [`${place}/bin/kubectl`]: {text: FALSE_KUBECTL, ...program}, '/usr/local/bin/wget': {text: FALSE_WGET, ...program}, '/usr/local/bin/curl': {text: FALSE_WGET, ...program},
    '/control/kubectl': {text: `${kubectl}\n`, ...control}, '/control/answers': {text: `${first.join('\n')}\n`, ...control},
    '/control/starts': {text: '', ...control}, '/control/asked': {text: '', ...control},
    ...(placeOf('secret') ? {[`${placeOf('secret')}/kubeconfig`]: {text: 'kind: Config\n'}} : {}),
  };
  const variables = env.filter(({value}) => value !== undefined).map(({name, value}) => `${name}=${value}`);
  await withContainer(files, {env: variables, command: [...command, ...args]}, async (inside, id) => {
    const lines = async (file: string) => (await inside('cat', `/control/${file}`)).split('\n').filter(Boolean);
    const probe = (livenessProbe as {exec?: {command: string[]}} | undefined)?.exec?.command;
    expect(probe, 'the command of the liveness probe').toBeDefined();
    try {
      await body({
        set: async (mode, ...all) => {
          // The answers count from the first question, and what was asked is past.
          await inside('sh', '-c', 'printf "%s\\n" "$2" >/control/answers; echo "$1" >/control/kubectl', 'sh', mode, all.join('\n'));
        },
        starts: async () => (await lines('starts')).map((line) => {
          const [at, asked, ...words] = line.split(' ');
          return {at: Number(at), asked: Number(asked), words: words.join(' ')};
        }),
        asked: async () => (await lines('asked')).map(Number),
        isAlive: async () => (await execute('docker', ['exec', id, ...probe!])).code === 0,
        // Every program of the script stops, and a long time passes for the files that it wrote.
        stopLoop: async () => {
          await inside('sh', '-c', 'for one in /proc/[0-9]*; do one=${one#/proc/}; [ "$one" = 1 ] || [ "$one" = $$ ] || kill -STOP "$one"; done; find /tmp -type f -exec touch -d "@$(($(date +%s) - 600))" {} +');
        },
      });
    } catch (error) {
      const {output} = await execute('docker', ['logs', '--tail', '20', id]);
      throw new Error(`${(error as Error).message}\nThe tunnel said: ${output}`, {cause: error});
    }
  });
}

/** How many starts in a row came less than 2 s after the one before, the longest row. A machine that is busy for a moment only begins a new row. */
function soonInARow(starts: Start[]): number {
  let [longest, row] = [0, 0];
  starts.slice(1).forEach(({at}, index) => {
    row = at - starts[index].at < 2 ? row + 1 : 0;
    longest = Math.max(longest, row);
  });
  return longest;
}
const WAIT = {timeout: 60_000, intervals: [500]};

test('E34_AC4 the tunnel starts again in less than 2 s, ten times in a row, when it ends and also when it fails for a long time, and then it stays open', async () => {
  await withTunnel('ends', async ({set, starts, asked, isAlive}) => {
    await expect.poll(async () => soonInARow(await starts()), {message: 'starts in a row after an end', ...WAIT}).toBeGreaterThanOrEqual(10);
    const [{words}] = await starts();
    expect(words).toMatch(/\bport-forward\b/);
    expect(words).toMatch(/\b(service|svc|deployment|deploy)\/api\b/);
    // The gateway comes from another pod.
    expect(words).toMatch(/--address[= ](\S*,)?0\.0\.0\.0(,\S*)?( |$)/);
    expect(words).toMatch(/(^| )8080(:8080)?( |$)/);

    await set('fails', 'refuses');
    const before = {starts: (await starts()).length, asked: (await asked()).length};
    // Long enough for the watch to look more than three times.
    await expect.poll(async () => (await asked()).length - before.asked, {message: 'questions while it fails', ...WAIT}).toBeGreaterThanOrEqual(5);
    await expect.poll(async () => soonInARow((await starts()).slice(before.starts)), {message: 'starts in a row while it fails', ...WAIT}).toBeGreaterThanOrEqual(10);
    // The backend is gone, and a new pod would not help.
    expect(await isAlive()).toBe(true);

    await set('stays', 'works');
    // The start of a moment before can still be one that fails.
    const settled = async (): Promise<boolean> => {
      const [first, questions] = [(await starts()).length, (await asked()).length];
      await expect.poll(async () => (await asked()).length - questions, {message: 'questions through the tunnel', ...WAIT}).toBeGreaterThanOrEqual(3);
      return (await starts()).length === first;
    };
    await expect.poll(settled, {message: 'the tunnel stays open', ...WAIT}).toBe(true);
  }, 'works');
});

test('E34_AC4 a tunnel that is open and answers nothing is ended after three failures in a row and not after two, within 30 s, and its liveness sees only a loop that stopped', async () => {
  await withTunnel('stays', async ({starts, asked, isAlive, stopLoop}) => {
    await expect.poll(async () => (await starts()).length, {message: 'starts of kubectl', timeout: 60_000, intervals: [500]}).toBe(2);
    const [[, second], questions] = [await starts(), await asked()];
    // Questions 2 and 3 fail, and 4 works. Then 5, 6 and 7 hang. Nothing is started before the third of them.
    expect(second.asked).toBeGreaterThanOrEqual(7);
    expect(second.at - questions[4], 'seconds from the first question without an answer').toBeLessThan(30);
    await expect.poll(async () => (await asked()).length, WAIT).toBeGreaterThanOrEqual(10);
    expect(await starts()).toHaveLength(2);

    expect(await isAlive()).toBe(true);
    await stopLoop();
    expect(await isAlive()).toBe(false);
  }, 'works', 'refuses', 'refuses', 'works', 'hangs', 'hangs', 'hangs', 'works');
});

// The README. A person pastes its blocks into zsh.

const README = 'extras/deploy/aks/README.md';
function manual(): string {
  expect(existsSync(join(ROOT, README)), `${README} exists`).toBe(true);
  return read(README);
}
const LOCAL_ACCESS = `.local/kind-${CLUSTER}.kubeconfig`;
const PERSONAL_ACCESS = '.local/aks.kubeconfig';

/** What a program got, when a person pastes a block in the root folder of a clone. The program `broken` fails. */
async function paste(block: string, shell: string, broken?: string): Promise<{output: string; calls: string[]; settings: string; hasPageSettings: boolean}> {
  const folder = realpathSync(mkdtempSync(join(tmpdir(), 'northgate-aks-')));
  try {
    const [root, tools, calls] = [join(folder, 'clone'), join(folder, 'tools'), join(folder, 'calls')];
    [root, tools, join(root, '.local'), join(root, 'extras/deploy/aks'), join(root, 'extras/infra/aks'), join(root, 'extras/infra/page')].forEach((one) => mkdirSync(one, {recursive: true}));
    writeFileSync(calls, '');
    const programs = ['kubectl', 'kind', 'docker', 'helm', 'az', 'terraform', 'kubelogin', 'open', 'curl', 'gh'].map((name) => join(tools, name));
    for (const file of [...programs, join(root, 'extras/deploy/aks/aks.sh'), join(root, 'run.sh')]) {
      // In one line for each call, with one space between two arguments.
      writeFileSync(file, `#!/bin/bash\nline="$(basename "$0") $*"\nprintf '%s\\n' "\${line//$'\\n'/ }" >>'${calls}'\nexit ${basename(file) === broken ? 1 : 0}\n`);
      chmodSync(file, 0o755);
    }
    for (const file of ['aks.env', 'aks.kubeconfig']) {
      writeFileSync(join(root, '.local', file), '');
    }
    const pageSettings = join(root, 'extras/infra/page/.env');
    writeFileSync(pageSettings, '');
    const env = {HOME: folder, PATH: `${tools}:/usr/bin:/bin`, LC_ALL: 'C', TERM: 'dumb', GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_NOSYSTEM: '1'};
    expect((await execute('git', ['init', '--quiet', root], {env})).code).toBe(0);
    const zsh = shell.endsWith('zsh');
    // Interactive, because only there zsh takes a # as a word.
    const input = `${zsh ? 'PS1= PS2= RPS1=\nunsetopt prompt_sp prompt_cr\n' : ''}${block}\n`;
    const {output} = await execute(shell, zsh ? ['-f', '-i'] : ['--norc', '--noprofile', '-s'], {cwd: root, env, input});
    const settings = join(root, '.local/aks.env');
    return {output, calls: readFileSync(calls, 'utf8').split('\n').filter(Boolean), settings: existsSync(settings) ? readFileSync(settings, 'utf8') : '', hasPageSettings: existsSync(pageSettings)};
  } finally {
    rmSync(folder, {recursive: true, force: true});
  }
}

test('E34_AC7 E35_AC5 every block of extras/deploy/aks/README.md can be pasted into zsh and into Bash, and each call names its cluster', async () => {
  const blocks = commandBlocks(manual());
  expect(blocks.length).toBeGreaterThan(0);
  const all: string[] = [];
  for (const shell of SHELLS) {
    for (const block of blocks) {
      const {output, calls} = await paste(block.replace(/<[^<>\n]+>/g, 'name'), shell);
      expect(shellErrors(output), `${shell}: ${block}\n${output}`).toEqual([]);
      all.push(...calls);
    }
  }
  const scripts = all.filter((call) => call.startsWith('aks.sh '));
  expect([...new Set(scripts)].sort(byName)).toEqual(['aks.sh create', 'aks.sh create --rehearsal', 'aks.sh delete']);
  // Else it asks the cluster that is active on the machine of the person.
  const asked = all.filter((call) => call.startsWith('kubectl '));
  expect(asked.filter((call) => ![LOCAL_ACCESS, PERSONAL_ACCESS].some((file) => new RegExp(`--kubeconfig[= ](\\S*/)?${file.replaceAll('.', '\\.')}( |$)`).test(call)))).toEqual([]);
  // Another one would show the old database of development, or nothing.
  const namespaces = asked.flatMap((call) => /(?:^| )(?:-n|--namespace)[= ](\S+)/.exec(call)?.[1] ?? []);
  expect([...new Set(namespaces)].filter((name) => ![BACKEND, 'northgate', 'argocd'].includes(name))).toEqual([]);
  // The API reads the login only when it starts.
  expect(asked.filter((call) => call.includes(PERSONAL_ACCESS) && /(-n|--namespace)[= ]northgate-prod\b/.test(call) && /\brollout restart deploy(ment)?[/ ]api\b/.test(call)), 'the command that starts the API again').not.toEqual([]);
});

test('E34_AC7 the README leads through the rehearsal, its end, AKS and the end of everything, and names the cost before AKS', () => {
  const text = manual();
  const commands = commandBlocks(text).flatMap((block) => block.split('\n')).flatMap((line) => /\baks\.sh (create --rehearsal|create|delete)\b/.exec(line)?.[1] ?? []);
  // In this order, with others between them.
  const left = ['create --rehearsal', 'delete', 'create', 'delete'];
  commands.forEach((command) => { if (command === left[0]) left.shift(); });
  expect(left, `what is missing of the four steps in ${commands.join(', ')}`).toEqual([]);
  const lastCreate = [...text.matchAll(/^.*aks\.sh create[ \t]*$/gm)].at(-1)!.index;
  expect(text.slice(0, lastCreate)).toMatch(/\bUSD\b/);
  // The first real login, the settings, the creation and the deletion of AKS, and the place of the evidence.
  for (const place of ['extras/infra/page', '.local/aks.env', ...SETTINGS, 'extras/infra/aks/README.md', '.local/aks.kubeconfig', 'extras/docs/aks']) {
    expect(text).toContain(place);
  }
  expect(text).toMatch(/\bmerge/i);
});

test('E34_AC7 the README says that nobody has tried it on AKS, and names each limit in one statement', () => {
  const text = manual();
  const all = statements(text);
  const says = (...words: RegExp[]): boolean => all.some((one) => words.every((word) => word.test(one)));
  // A date in the place of this sentence comes with E34_AC8 to E34_AC10.
  expect(says(/\b(not|never|nobody|nothing)\b/i, /\b(tried|seen|run)\b/i, /\bAKS\b/), 'not tried on AKS').toBe(true);
  const limits: Record<string, RegExp[]> = {
    'the access ends after 24 hours at most, and create renews it': [/24 hours/, /aks\.sh create|`create`/],
    'it works only while the Mac is awake': [/\b(Mac|computer|machine)\b/, /\b(awake|sleeps?|slept)\b/],
    'the page follows a rollback up to 5 minutes later': [/roll(ed)? ?back/i, /5 minutes/],
    'a version from before this folder changes nothing here': [/roll(ed)? ?back|before|older|earlier/i, /deploy\/aks/, /nothing/i],
    'after the merge of this story, wait for the job deploy': [/wait/i, /job `?deploy/i],
    'another internet address': [/allowed_addresses/],
    'who has the token of Argo CD has the database': [/token/i, /Argo CD/, /database|Secret/],
    'the backend of Container Apps accepts the same tokens': [/Container Apps|container-apps/, /tokens?/i],
    'only invented data': [/invented/i],
    'environment.sh and cluster.sh wait and are refused in the same folder': [/environment\.sh/, /cluster\.sh/, /30 s/],
    'AKS costs money until it is deleted': [/\bcosts?\b/i, /delete/i, /\bAKS\b/],
    'Docker or the Mac starts again': [/Docker/, /(re)?starts?( again|ed)?/i, /`?create`?/],
    'a corrected setting needs create again and a new start of the API': [/setting|aks\.env/i, /create/, /again/i],
  };
  expect(Object.entries(limits).filter(([, words]) => !says(...words)).map(([limit]) => limit), 'limits that no statement names').toEqual([]);
});

test('E35_AC5 the README says what to know before production is on AKS, each in one statement', () => {
  const text = manual();
  const all = statements(text);
  const missing = Object.entries({
    'first delete the old local cluster, and then AKS': [/northgate-aks-dev/, /\bdelete/i, /\bAKS\b/],
    'the last release has this folder in deployed/prod': [/deployed\/prod/, /\brelease\b/, /\bfolder\b|deploy\/aks/],
    'production was not tried on AKS': [/\bproduction\b/i, /\b(not|never|nobody)\b/i, /\b(tried|seen)\b/i, /\bAKS\b/],
    'it starts empty': [/\bempty\b/i],
    'its data ends with AKS': [/\bdata\b/i, /\bAKS\b/, /\bdeleted?\b/i],
    'the local production is another one with its own data': [/\blocal\b/i, /\bproduction\b/i, /\bdata\b/i],
    'a rollback changes both': [/\brollback\b|\broll(s|ed)? back\b/i, /\bboth\b/i, /deployed\/prod|\bproduction\b/i],
    'a rollback needs two releases with this folder': [/\brollback\b|\broll(s|ed)? back\b/i, /\btwo releases\b/i, /deploy\/aks/],
  }).filter(([, words]) => !all.some((one) => words.every((word) => word.test(one)))).map(([what]) => what);
  expect(missing, 'what no statement says').toEqual([]);
  expect(text).not.toMatch(/Production on AKS does not exist/i);
});

test('E35_AC5 the README has the command that deletes the old local cluster only as text, and before create the look at the folder in deployed/prod', () => {
  const text = manual();
  const removal = `extras/deploy/aks/aks.sh delete --rehearsal --cluster ${OLD}`;
  expect(inlineCode(text)).toContain(removal);
  // A person who pastes every block must not delete it by accident.
  expect(commandBlocks(text).filter((block) => block.includes(OLD))).toEqual([]);
  const create = [...text.matchAll(/^.*aks\.sh create[ \t]*$/gm)].at(-1)!.index;
  for (const command of ['git fetch origin', 'git ls-tree --name-only origin/deployed/prod deploy/aks/overlays/']) {
    expect(text.slice(0, create)).toContain(command);
  }
  expect(text.slice(0, create)).toMatch(/deploy\/aks\/overlays\/prod\b/);
});

for (const step of [4, 7]) {
  test(`E35_AC5 step ${step} of the README speaks of a release, which takes two runs of about 75 minutes`, () => {
    const [found] = new RegExp(`^### ${step}\\. [\\s\\S]*?(?=^#{1,3} )`, 'm').exec(manual()) ?? [''];
    const words = prose(found);
    expect(words).toMatch(/\brelease\b/);
    expect(statements(found).filter((one) => /\btwo runs\b/i.test(one) && /\b75 minutes\b/.test(one)), 'the time of a release').not.toEqual([]);
    // The images of a release have another tag.
    expect(words).not.toContain('`main-`');
  });
}

test('E34_AC7 every file and link that the README names is there', async () => {
  const text = manual();
  const targets = relativeTargets(text).map((target) => target.split('#')[0]).filter(Boolean);
  expect(targets.length).toBeGreaterThan(0);
  expect(targets.filter((target) => !existsSync(join(ROOT, dirname(README), target)))).toEqual([]);
  // Also in a command. What a person makes is not there: .local/, .env and extras/docs/aks/ before the first evidence.
  const paths = [...text.matchAll(/(?<![\w/.<-])(?:extras|prueba)\/[\w/-]+(?:\.[\w-]+)*/g)].map(([path]) => normalize(path)).filter((path) => !path.startsWith('extras/docs/aks'));
  expect(paths).toContain('extras/deploy/aks/aks.sh');
  // A path without extras/ has to be one of the branch deployed/prod.
  expect(pathProblems(text, await repositoryFiles())).toEqual([]);
  expect(paths.filter((path) => !path.endsWith('.env') && !existsSync(join(ROOT, path)))).toEqual([]);
  expect(prose(text)).toMatch(/^# /m);
});

test('S50_AC6 the README names in one statement the requests that wait and fail in the first minute after the API was replaced', () => {
  const words = [/\breplaced\b/, /\b10 s\b/, /\b503\b/, /\bminute\b/];
  // Without the minute, another paragraph has the words, and it says something else.
  expect(statements(manual()).filter((one) => words.every((word) => word.test(one)))).not.toEqual([]);
});

test('S50_AC6 step 9 has a block of its own that deletes the image of extras/infra/page/ and then its settings, which stay when Docker fails', async () => {
  const [step] = /^### 9\. [\s\S]*?(?=^#{1,3} )/m.exec(manual())!;
  const blocks = commandBlocks(step).filter((block) => block.includes('extras/infra/page'));
  expect(blocks, 'blocks for extras/infra/page/ in step 9').toHaveLength(1);
  expect(prose(step)).toContain('If nobody needs the page of step 2 any more');
  for (const shell of SHELLS) {
    const [works, fails] = [await paste(blocks[0], shell), await paste(blocks[0], shell, 'docker')];
    const calls = ['docker compose --file extras/infra/page/compose.yaml down --rmi local'];
    expect({calls: works.calls, hasPageSettings: works.hasPageSettings}, shell).toEqual({calls, hasPageSettings: false});
    // Compose needs them for the next try.
    expect({calls: fails.calls, hasPageSettings: fails.hasPageSettings}, shell).toEqual({calls, hasPageSettings: true});
  }
});

/** One step of "What a person does", as statements without marks for bold text. */
function stepOf(number: number): string[] {
  const [step] = new RegExp(`^### ${number}\\. [\\s\\S]*?(?=^#{1,3} )`, 'm').exec(manual()) ?? [];
  expect(step, `step ${number}`).toBeDefined();
  return statements(step!.replaceAll('**', ''));
}

test('S53_AC3 step 2 says that the first login of a new user asks for an authenticator app, and that nobody can skip it', () => {
  const step = stepOf(2);
  expect(step.filter((text) => /\bauthenticator app\b/i.test(text) && /\bskip/i.test(text)).length,
    `statements with "authenticator app" and "skip" in:\n${step.join('\n')}`).toBeGreaterThan(0);
});

test('S53_AC7 the README says that the application ran on AKS on 2026-12-28, and not that it was never tried there', () => {
  const old = '- **The application was not tried on AKS.** It does this by itself.\n\n| | |\n|---|---|\n| Our application on AKS | **Not tried** |';
  expect(neverTriedInAzure(old), 'both old statements').toHaveLength(2);
  expect.soft(neverTriedInAzure(manual()), 'what was true until 2026-12-28').toEqual([]);
  expect(ranOnAks(manual()).length, 'statements about the application on AKS on 2026-12-28').toBeGreaterThan(0);
});

test('S53_AC7 "What was tried" claims neither a rollback nor the end of the 24 hours for 2026-12-28', () => {
  const title = headings(manual()).map(({text}) => text).find((text) => text.startsWith('What was tried'));
  expect(title, 'the heading').toBeDefined();
  const all = statements(part(manual(), title!).replaceAll('**', ''));
  // Not tried, or tried on a later day: that day nobody saw either of them.
  const isOpen = (text: string): boolean => {
    const dates = [...text.matchAll(/\b\d{4}-\d{2}-\d{2}\b/g)].map(([date]) => date);
    return /\bnot (?:been )?(?:tried|seen)\b|\bnobody\b|\bnever\b/i.test(text) || (dates.length > 0 && dates.every((date) => date > '2026-12-28'));
  };
  for (const [what, words] of Object.entries({'the 24 hours': /\b24 hours\b/, 'a rollback': /\broll(?:ed|ing)?[ -]?back\b/i})) {
    expect.soft(all.filter((text) => words.test(text) && isOpen(text)).length, `${what} as not tried in:\n${all.join('\n')}`).toBeGreaterThan(0);
  }
});

test('S53_AC7 step 7 says that a rollback on AKS needs two versions with deploy/aks/', () => {
  const step = stepOf(7);
  expect(step.filter((text) => /\btwo (?:\w+ )?(?:versions|releases)\b/i.test(text) && /\bdeploy\/aks\b/.test(text) && /\broll(?:ed|ing)?[ -]?back\b/i.test(text)).length,
    `statements with "two versions", "deploy/aks" and "roll back" in:\n${step.join('\n')}`).toBeGreaterThan(0);
});
