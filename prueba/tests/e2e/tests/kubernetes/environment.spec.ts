import {existsSync, readFileSync, rmSync, writeFileSync} from 'node:fs';
import {join} from 'node:path';
import {expect, test} from '@playwright/test';
import {FalseMachine, NAME, PROGRAMS, type ArgoStatus, type Ended, type Node, type Release, type Steps} from './false-machine';
import {WebServer} from './other-program';

/*
 * deploy/environment.sh with false programs, as cluster.sh in script.spec.ts, and here also with a false server of Git and a false Argo CD.
 * What both scripts share is tested there. Here is what only this one does, and that it uses the shared steps.
 */
test.describe.configure({mode: 'parallel', timeout: 120_000});

const ID = 'a1'.repeat(32);
const PASSWORDS = 'secret/northgate-passwords';
const ADDRESS = 'https://github.example/somebody/something';
/** A repository that only the pods can reach. */
const OF_THE_TESTS = 'http://git-of-the-tests/northgate.git';
const RELEASE = {'refs/heads/deployed/prod': 'c0'.repeat(20), 'refs/heads/main': 'c1'.repeat(20)};
/** The same name in other places, which are not the branch. */
const NOT_A_RELEASE = {'refs/tags/deployed/prod': 'c2'.repeat(20), 'refs/heads/old/deployed/prod': 'c3'.repeat(20), 'refs/heads/main': 'c1'.repeat(20)};

const WORKS: ArgoStatus = {sync: 'Synced', health: 'Healthy', phase: 'Succeeded', message: 'successfully synced'};
const BUSY: ArgoStatus = {sync: 'OutOfSync', health: 'Progressing', phase: 'Running', message: 'waiting for completion of hook batch/Job/migrations'};
const REASON = 'Job has reached the specified backoff limit (reason-of-argo-cd)';
const FAILED: ArgoStatus = {sync: 'OutOfSync', health: 'Healthy', phase: 'Failed', message: `one or more tasks failed: ${REASON} (retried 1 times).`};
const NEVER_READY: ArgoStatus = {...FAILED, sync: 'Synced', health: 'Degraded'};
/** What it says when it has given up, or waits for somebody. The data can be the one of production, so nothing here says how to delete it. */
const LAST = {
  create: 'create did not finish. Correct the reason above and run the same command again: it goes on and keeps the data. If the version is the reason: '
    + '"Roll back" in deploy/README.md. For anything else: "When something goes wrong" there.',
  delete: 'delete did not finish. Correct the reason above and run the same command again.',
};
const SOON: Steps = [{after: 700, status: BUSY}, {after: 1500, status: WORKS}];

let machine: FalseMachine;
test.beforeEach(async () => {
  machine = await FalseMachine.start('environment.sh');
  machine.origin = `${ADDRESS}.git`;
  machine.remote = {refs: RELEASE};
  machine.argocd = {afterCreate: SOON, afterOperation: SOON};
});
test.afterEach(() => machine.delete());

const lastLine = (text: string): string | undefined => text.trimEnd().split('\n').at(-1);
const installAll = () => machine.install(...PROGRAMS, 'git');
type Options = NonNullable<Parameters<FalseMachine['run']>[1]>;
/** With the cluster, the port and the lock of the tests. */
const run = (command: string, more: string[] = [], options: Options = {}, environment = 'prod') =>
  machine.run(command, {args: [environment, '--cluster', NAME, ...more], ...options});

const node = (changed: Partial<Node> = {}): Node => ({id: ID, mark: machine.mark, isRunning: true, isPublished: true, port: machine.port, ...changed});
const release = (name: string, status: string, namespace: string): Release =>
  ({namespace, name: `sh.helm.release.v1.${name}`, labels: {owner: 'helm', status, version: '1'}});

/** Until the first create of the test has ended, so that the state is the one of the script and not one that this file thinks out. */
async function created(argocd: ArgoStatus = WORKS): Promise<void> {
  installAll();
  machine.publish();
  expectWorked(await run('create'));
  const {application, ...cluster} = machine.cluster;
  expect(application, 'the application of Argo CD').toBeDefined();
  machine.cluster = {...cluster, application: {name: application!.name, since: machine.now, status: argocd}};
}

function expectWorked(ended: Ended): void {
  expect(ended.code, ended.output).toBe(0);
  expect(lastLine(ended.stdout)).toBe(`Northgate Cover: http://localhost:${machine.port}`);
  expect(ended.output).not.toContain('did not finish');
}

function expectFailed(ended: Ended, command: keyof typeof LAST): void {
  expect(ended.code, ended.output).not.toBe(0);
  expect(ended.stdout).not.toContain('Northgate Cover:');
  expect(lastLine(ended.errors)).toBe(LAST[command]);
  expect(ended.output).not.toMatch(/(environment|cluster)\.sh delete/);
}

/** Nothing begins: not in Docker, not in a cluster and in no file. */
function expectNothingChanged(ended: Ended & {id: string}, before: Record<string, string>): void {
  expect(ended.code, ended.output).not.toBe(0);
  expect(machine.changes(ended.id)).toEqual([]);
  expect(machine.files()).toEqual(before);
  expect(ended.output).not.toContain('did not finish');
}

test('E09_AC1 create prod makes the cluster, installs the gateway and Argo CD, waits for the version and prints the address', async () => {
  installAll();
  machine.publish();
  const before = readFileSync(join(machine.checkout.path, 'deploy/argocd/prod.yaml'), 'utf8');
  const result = await run('create');
  expectWorked(result);
  const calls = machine.calls(result.id).map(({program, args}) => `${program} ${args.join(' ')}`);
  const at = (what: string, call: RegExp): number => {
    const index = calls.findIndex((line) => call.test(line));
    expect(index, what).toBeGreaterThan(-1);
    return index;
  };
  const order = [
    at('the question for the branch', /^git .*ls-remote/), at('the cluster', /^kind create cluster/), at('the gateway', /^helm .*nginx-gateway-fabric/),
    at('the passwords', /^kubectl .*\bget secrets?[ /]northgate-passwords/), at('Argo CD', /^helm .*argo-helm\/argo-cd/), at('the application', /^kubectl .*\bget app/),
  ];
  expect(order).toEqual([...order].sort((a, b) => a - b));
  expect(machine.cluster.objects[PASSWORDS]).toBeDefined();
  // The images are the ones of the release.
  expect(calls.filter((line) => /^docker (buildx )?build|^kind load/.test(line))).toEqual([]);
  // Argo CD gets the address of this checkout, and no file has it.
  const [text, ...others] = machine.inputs(result.id).filter((input) => /^kind: Application$/m.test(input));
  expect(others).toEqual([]);
  expect(text.match(/https?:\/\/[^\s"',\]}]+/g)?.filter((address) => !address.includes('kubernetes.default')).map((address) => address.replace(/\.git$/, '')))
    .toEqual([ADDRESS, ADDRESS]);
  expect(readFileSync(join(machine.checkout.path, 'deploy/argocd/prod.yaml'), 'utf8')).toBe(before);
  // `stop` of harness.json finds the cluster by this file.
  expect(machine.idFile).toBe(machine.node!.id);
  expect(machine.leftHomeAlone()).toBe(true);
});

const TOKEN = 'token-of-somebody';
for (const [form, origin] of [
  ['git@', 'git@github.example:somebody/something.git'],
  ['ssh:// and a port', 'ssh://git@github.example:22/somebody/something.git'],
  ['a name and a token', `https://somebody:${TOKEN}@github.example/somebody/something.git`],
]) {
  test(`E09_AC1 E09_AC7 create and Argo CD read over https and without a login when origin has ${form}`, async () => {
    installAll();
    machine.publish();
    machine.origin = origin;
    const result = await run('create');
    expectWorked(result);
    const [question, ...others] = machine.calls(result.id).filter(({program}) => program === 'git');
    expect(others).toEqual([]);
    const texts = machine.inputs(result.id).filter((input) => /^kind: Application$/m.test(input)).join('\n');
    const addresses = [...question.args, ...texts.split(/[\s"',[\]{}]+/)].filter((word) => word.includes('github.example'));
    expect(addresses.map((address) => address.replace(/\.git$/, ''))).toEqual([ADDRESS, ADDRESS, ADDRESS]);
    expect(JSON.stringify([machine.calls(), machine.inputs(result.id), result.output])).not.toMatch(new RegExp(`git@|${TOKEN}`));
  });
}

for (const isThere of [false, true]) {
  const where = isThere ? 'with a cluster that works' : 'without a cluster';
  test(`E09_AC1 create says that there is no release yet, or that Git does not answer or needs a login, and changes nothing, ${where}`, async () => {
    if (isThere) {
      await created();
    } else {
      installAll();
    }
    const before = machine.files();
    machine.remote = {refs: NOT_A_RELEASE};
    const none = await run('create');
    expect(none.output).toMatch(/no release/i);
    expectNothingChanged(none, before);

    // Argo CD has no login, so the one of this machine does not count.
    for (const remote of [{refs: RELEASE, isGone: true}, {refs: RELEASE, isPrivate: true}]) {
      machine.remote = remote;
      const gone = await run('create');
      expect(gone.output).toMatch(/\bGit\b.*(answer|reach|login)|(answer|reach|login).*\bGit\b/i);
      expect(gone.output).not.toMatch(/no release/i);
      expectNothingChanged(gone, before);
    }
    expect(machine.node === null).toBe(!isThere);
  });
}

test('E09_AC1 with --repository create asks no server of Git from this machine, and Argo CD gets that address', async () => {
  installAll();
  machine.publish();
  machine.remote = {refs: {}, isGone: true};
  machine.origin = machine.checkout.path;
  const result = await run('create', ['--repository', OF_THE_TESTS]);
  expectWorked(result);
  expect(machine.calls(result.id).filter(({program}) => program === 'git')).toEqual([]);
  const text = machine.inputs(result.id).filter((input) => /^kind: Application$/m.test(input)).join('\n');
  expect(text.split(OF_THE_TESTS)).toHaveLength(3);
});

for (const origin of ['a folder', 'missing']) {
  test(`E09_AC1 create asks for --repository when origin is ${origin}, and changes nothing`, async () => {
    installAll();
    machine.origin = origin === 'missing' ? undefined : machine.checkout.path;
    const before = machine.files();
    const result = await run('create');
    expect(result.output).toContain('--repository');
    expectNothingChanged(result, before);
  });
}

test('E09_AC1 create dev names the file that is missing, and creates nothing', async () => {
  installAll();
  // As soon as there is a branch, only the file is missing.
  machine.remote = {refs: {...RELEASE, 'refs/heads/deployed/dev': 'c4'.repeat(20)}};
  rmSync(join(machine.checkout.path, 'deploy/argocd/dev.yaml'), {force: true});
  const before = machine.files();
  const result = await run('create', [], {}, 'dev');
  expect(result.output).toContain('argocd/dev.yaml');
  expectNothingChanged(result, before);
});

// `values` and `namespace` have a file beside the ones of the environments.
for (const environment of ['staging', 'values', 'namespace', '../argocd/prod', '']) {
  test(`E09_AC1 "${environment}" is not an environment, so create and delete say how to use the script and change nothing`, async () => {
    installAll();
    const before = machine.files();
    for (const command of ['create', 'delete']) {
      const result = await run(command, [], {}, environment);
      expect(result.output).toMatch(/usage/i);
      expectNothingChanged(result, before);
    }
  });
}

const MIB = 1024 ** 2;
for (const [memory, isEnough] of [[3100 * MIB, false], [3200 * MIB - 1, false], [3200 * MIB, true]] as const) {
  test(`E09_AC1 a first create ${isEnough ? 'starts' : 'changes nothing and says so'} with ${memory} bytes of memory in Docker`, async () => {
    installAll();
    machine.publish();
    machine.memory = memory;
    const before = machine.files();
    const result = await run('create');
    if (isEnough) {
      expectWorked(result);
      return;
    }
    expect(result.output).toMatch(/3[,.]?200/);
    expectNothingChanged(result, before);
  });
}

for (const [slot, last, more] of [['37256', '37255', []], ['37456', '37455', ['--cluster', NAME]]] as [string, string, string[]][]) {
  test(`E09_AC1 create prod ${more.join(' ')} refuses HARNESS_SLOT=${slot}, names ${last} and changes nothing`, async () => {
    installAll();
    const before = machine.files();
    const result = await machine.run('create', {args: ['prod', ...more], slot});
    expect(result.output).toMatch(new RegExp(`\\b${last}\\b`));
    expectNothingChanged(result, before);
  });
}

for (const [environment, first] of [['prod', 28280], ['dev', 28180]] as const) {
  test(`E09_AC1 create ${environment} uses only its own cluster, branch, port and files${environment === 'dev' ? ', with only a new file' : ''}`, async () => {
    const other = environment === 'prod' ? 'dev' : 'prod';
    machine.name = `northgate-${environment}`;
    installAll();
    machine.publish();
    if (environment === 'dev') {
      const file = (name: string) => join(machine.checkout.path, 'deploy/argocd', `${name}.yaml`);
      writeFileSync(file('dev'), readFileSync(file('prod'), 'utf8').replaceAll(/\bprod\b/g, 'dev'));
    }
    machine.remote = {refs: {[`refs/heads/deployed/${environment}`]: 'c0'.repeat(20)}};
    expectWorked(await machine.run('create', {args: [environment], slot: String(machine.port - first)}));
    expect(machine.idFile).toBe(machine.node!.id);
    expect(existsSync(machine.local('kubeconfig'))).toBe(true);
    const calls = machine.calls().map(({program, args}) => `${program} ${args.join(' ')}`);
    expect(calls.filter((line) => new RegExp(`northgate-${other}|deployed/${other}|argocd/${other}`).test(line))).toEqual([]);
    expect(machine.inputs('1').join('\n')).toContain(`deployed/${environment}`);
    expect(machine.inputs('1').join('\n')).not.toContain(`deployed/${other}`);

    // Its data ends only with its own delete.
    const deleted = await machine.run('delete', {args: [environment]});
    expect(deleted.code, deleted.output).toBe(0);
    expect(machine.node).toBeNull();
    expect(machine.idFile).toBeUndefined();
  });
}

test('E09_AC1 without kind, kubectl or helm create changes nothing and names them', async () => {
  machine.install('docker', 'git');
  const before = machine.files();
  const result = await run('create');
  for (const program of ['kind', 'kubectl', 'helm']) {
    expect(result.output).toMatch(new RegExp(`(^|[\\s'"\`:,(])${program}([\\s'"\`:,.)]|$)`, 'm'));
  }
  expect(result.output).not.toMatch(/command not found/);
  expectNothingChanged(result, before);
});

for (const command of ['create', 'delete']) {
  test(`E09_AC1 ${command} does not touch a cluster of another checkout`, async () => {
    installAll();
    machine.remember(ID);
    machine.node = node({mark: `/northgate-checkout-${'c'.repeat(40)}`});
    const before = machine.files();
    const result = await run(command);
    expect(result.output).toContain(NAME);
    expectNothingChanged(result, before);
    expect(machine.node!.id).toBe(ID);
  });
}

test('E09_AC1 create names a port that another program has, and creates nothing', async () => {
  installAll();
  const before = machine.files();
  const other = await WebServer.start('127.0.0.1', machine.port);
  try {
    const result = await run('create');
    expect(result.output).toContain(String(machine.port));
    expectNothingChanged(result, before);
  } finally {
    await other.stop();
  }
});

test('E09_AC1 create does not print the address when another program answers 200 at it', async () => {
  await created();
  // The other program had the port when the node started, so Docker does not listen there.
  machine.node = node({id: machine.node!.id, isPublished: false});
  await expect.poll(() => fetch(`http://127.0.0.1:${machine.port}/`).then(() => 'open', () => 'closed')).toBe('closed');
  const other = await WebServer.start('127.0.0.1', machine.port);
  try {
    const result = await run('create');
    expectFailed(result, 'create');
    expect(result.errors).toContain(String(machine.port));
  } finally {
    await other.stop();
  }
});

// Each one is a moment at which create was killed or got Ctrl-C. The one after it has to finish, whatever is there.
for (const [step, at, signal] of [
  ['the cluster is made', /^kind create cluster/, 'SIGKILL'],
  ['the gateway is installed', /^helm .*nginx-gateway-fabric/, 'SIGKILL'],
  ['the passwords are made', /<Secret>/, 'SIGKILL'],
  ['Argo CD is installed', /^helm .*argo-helm\/argo-cd/, 'SIGKILL'],
  ['it waits for Argo CD', /^kubectl .*\b(get|wait)\b.*\bapp/, 'SIGINT'],
] as const) {
  test(`E09_AC8 create finishes after ${signal} while ${step}, and keeps the passwords`, async () => {
    installAll();
    machine.publish();
    const stopped = await machine.interrupt('create', at, signal, 'after', {args: ['prod', '--cluster', NAME]});
    expect(stopped.code, stopped.output).not.toBe(0);
    if (signal === 'SIGINT') {
      expectFailed(stopped, 'create');
    }
    const [passwords, first] = [machine.cluster.objects[PASSWORDS], machine.node!.id];
    // A Helm that was killed leaves its note only if its chart had begun.
    expect(machine.cluster.releases.filter(({labels}) => labels.status === 'pending-install')).toHaveLength(/helm/.test(at.source) ? 1 : 0);
    expectWorked(await run('create'));
    if (step !== 'the cluster is made') {
      expect(machine.node!.id).toBe(first);
    }
    if (passwords !== undefined) {
      expect(machine.cluster.objects[PASSWORDS] === passwords, 'the same passwords').toBe(true);
    }
    expect(machine.cluster.releases.map(({namespace, labels}) => `${namespace} ${labels.status}`)).toEqual(expect.arrayContaining(['argocd deployed']));
    expect(machine.cluster.releases.filter(({labels}) => labels.status.startsWith('pending'))).toEqual([]);
  });
}

test('E09_AC8 a second create keeps the cluster and the passwords, and starts nothing in Argo CD', async () => {
  await created();
  const [passwords, first] = [machine.cluster.objects[PASSWORDS], machine.node!.id];
  const again = await run('create');
  expectWorked(again);
  expect(machine.clusterChanges(again.id)).toEqual([]);
  expect(machine.node!.id).toBe(first);
  expect(machine.cluster.objects[PASSWORDS] === passwords, 'the same passwords').toBe(true);
  expect(machine.operations()).toEqual([]);
});

test('E09_AC8 create deletes what a Helm of Argo CD left unfinished, and nothing else in its namespace', async () => {
  await created();
  const others = [release('argocd.v1', 'deployed', 'argocd'), release('argocd.v2', 'failed', 'argocd'), release('something.v3', 'pending-upgrade', 'another')];
  machine.cluster = {...machine.cluster, releases: [...others, release('argocd.v3', 'pending-upgrade', 'argocd')]};
  expectWorked(await run('create'));
  expect(machine.cluster.releases).toEqual(expect.arrayContaining(others));
  expect(machine.cluster.releases.filter(({name}) => name.endsWith('argocd.v3'))).toEqual([]);
});

for (const [name, status] of [
  ['Failed', FAILED], ['Error', {...FAILED, phase: 'Error'}], ['Failed and an API that never got ready', NEVER_READY],
] as [string, ArgoStatus][]) {
  test(`E09_AC8 create starts one operation when Argo CD gave up with ${name}, and waits for how that one ends`, async () => {
    await created(status);
    // For more than a second Argo CD still shows how the last one ended.
    machine.argocd = {afterOperation: [{after: 1200, status: BUSY}, {after: 2400, status: WORKS}]};
    expectWorked(await run('create'));
    const [operation, ...others] = machine.operations();
    expect(others).toEqual([]);
    // Without a version it takes the tip of the branch. The rest is as in the application that is there, also what our file does not have.
    expect(operation).toEqual({
      sync: {prune: true, syncOptions: ['PruneLast=true', 'ServerSideApply=true']},
      retry: {limit: 1, refresh: true, backoff: {duration: '10s', maxDuration: '59s'}},
    });
  });
}

for (const [name, now, steps] of [
  ['one runs already', BUSY, [{after: 9000, status: WORKS}]],
  // It stays Failed after the rollback of a migration that failed: nothing had to change again.
  ['the application is as in Git, also if the last one failed', {...WORKS, phase: 'Failed', message: REASON}, []],
] as [string, ArgoStatus, Steps][]) {
  test(`E09_AC8 create starts no operation when ${name}`, async () => {
    await created();
    machine.cluster = {...machine.cluster, application: {...machine.cluster.application!, since: machine.now, status: now, steps}};
    expectWorked(await run('create'));
    expect(machine.operations()).toEqual([]);
    // The same script does start one when Argo CD gave up.
    machine.cluster = {...machine.cluster, application: {...machine.cluster.application!, since: machine.now, status: FAILED, steps: []}};
    expectWorked(await run('create'));
    expect(machine.operations()).toHaveLength(1);
  });
}

// The status in the cluster is the one from before the node stopped, or from before another version arrived.
for (const [name, old, steps, isGood] of [
  ['an old "works" when the version of now fails', WORKS, [{after: 1100, status: BUSY}, {after: 2500, status: FAILED}], false],
  ['an old "failed" when Argo CD brings the version of now', FAILED, [{after: 900, status: BUSY}, {after: 4000, status: WORKS}], true],
] as [string, ArgoStatus, Steps, boolean][]) {
  test(`E09_AC8 create does not believe ${name}`, async () => {
    await created(old);
    machine.argocd = {afterRefresh: steps, afterOperation: [{after: 500, status: BUSY}, {after: 1000, status: FAILED}]};
    const result = await run('create');
    if (isGood) {
      expectWorked(result);
    } else {
      expectFailed(result, 'create');
      expect(result.errors).toContain(REASON);
    }
    expect(machine.operations()).toHaveLength(isGood ? 0 : 1);
  });
}

for (const [name, before] of [['its migrations fail again', FAILED], ['its API never gets ready', NEVER_READY]] as const) {
  test(`E09_AC1 E09_AC8 create says at once what Argo CD says when it has given up again because ${name}, and leaves the cluster`, async () => {
    await created(before);
    const first = machine.node!.id;
    machine.argocd = {afterOperation: [{after: 700, status: BUSY}, {after: 1500, status: before}]};
    const result = await run('create');
    expectFailed(result, 'create');
    expect(result.errors).toContain(REASON);
    // This one has no list of what failed.
    expect(result.output).not.toContain('<no value>');
    expect(result.seconds, 'not the 10 minutes').toBeLessThan(40);
    expect(machine.operations()).toHaveLength(1);
    expect(machine.node!.id).toBe(first);
    expect(machine.clusterChanges(result.id)).toEqual([]);
  });
}

test('E09_AC1 the first create ends with what Argo CD says when the version fails, and leaves the cluster', async () => {
  installAll();
  machine.publish();
  const failed: ArgoStatus = {...FAILED, health: 'Missing', condition: 'a condition of Argo CD', resources: [
    {kind: 'ConfigMap', name: 'web-configuration', status: 'Synced', message: 'configmap/web-configuration serverside-applied'},
    {kind: 'Job', name: 'migrations', status: 'Synced', hookPhase: 'Failed', message: 'Job was active longer than specified deadline'},
    {kind: 'Job', name: 'second', status: 'Synced', hookPhase: 'Error', message: 'the hook could not start'},
    {kind: 'Service', name: 'db', status: 'SyncFailed', message: 'field is immutable'},
  ]};
  machine.argocd = {
    afterCreate: [{after: 500, status: {...BUSY, health: 'Missing'}}, {after: 2000, status: failed}],
    afterOperation: [{after: 500, status: BUSY}, {after: 1000, status: failed}],
  };
  const result = await run('create');
  expectFailed(result, 'create');
  expect(result.errors).toContain(REASON);
  expect(result.errors).toContain('a condition of Argo CD');
  // The message of the operation does not name what failed.
  const lines = result.errors.split('\n');
  expect(lines).toContainEqual(expect.stringMatching(/\bJob\b.*\bmigrations\b.*Job was active longer than specified deadline/));
  expect(lines).toContainEqual(expect.stringMatching(/\bJob\b.*\bsecond\b.*the hook could not start/));
  expect(lines).toContainEqual(expect.stringMatching(/\bService\b.*\bdb\b.*field is immutable/));
  expect(result.errors).not.toContain('web-configuration');
  expect(result.seconds, 'not the 10 minutes').toBeLessThan(40);
  expect(machine.node).not.toBeNull();
  expect(machine.idFile).toBe(machine.node!.id);
});

for (const [step, at] of [
  ['kind', /^kind create cluster/], ['Gateway API', /^kubectl .*standard-install/], ['the gateway', /^helm .*nginx-gateway-fabric/],
  ['the passwords', /<Secret>/],
  ['the namespace of Argo CD', /^kubectl .*argocd\/namespace\.yaml/], ['Argo CD', /^helm .*argo-helm\/argo-cd/],
  ['the question for the application', /^kubectl .*\bget app/],
] as const) {
  test(`E09_AC8 a create that fails in the step of ${step} says to run it again, and that finishes`, async () => {
    installAll();
    machine.publish();
    expectFailed(await run('create', [], {fault: {at, does: 'fail', when: 'before'}}), 'create');
    expectWorked(await run('create'));
  });
}

for (const isRunning of [true, false]) {
  test(`E09_AC8 create goes on with a cluster of this checkout that ${isRunning ? 'runs' : 'is stopped'} and has no Argo CD`, async () => {
    installAll();
    machine.publish();
    const first = await machine.run('create', {script: 'cluster.sh', args: [NAME]});
    expect(first.code, first.output).toBe(0);
    const [{id}, passwords] = [machine.node!, machine.cluster.objects[PASSWORDS]];
    machine.node = {...machine.node!, isRunning};
    const result = await run('create');
    expectWorked(result);
    expect(machine.node!.id).toBe(id);
    expect(machine.cluster.objects[PASSWORDS] === passwords, 'the same passwords').toBe(true);
    expect(machine.cluster.application).toBeDefined();
  });
}

test('E09_AC8 delete needs no server of Git, and after a failure the same command finishes', async () => {
  await created();
  machine.remote = {refs: {}, isGone: true};
  const failed = await run('delete', [], {fault: {at: /^kind delete cluster/, does: 'fail', when: 'before'}});
  expectFailed(failed, 'delete');
  const again = await run('delete');
  expect(again.code, again.output).toBe(0);
  expect(machine.node).toBeNull();
  expect([machine.local('id'), machine.local('kubeconfig')].filter((file) => existsSync(file))).toEqual([]);
  // And without a cluster.
  expect((await run('delete')).code).toBe(0);
});

test('E09_AC8 while cluster.sh of this checkout works, create is refused and changes nothing', async () => {
  installAll();
  machine.publish();
  const first = machine.start('create', {script: 'cluster.sh', args: [NAME], fault: {at: /^kind create cluster/, does: 'hold', when: 'before'}});
  await machine.held(first);
  const before = machine.files();
  const refused = await run('create');
  expect(refused.seconds).toBeLessThan(20);
  expectNothingChanged(refused, before);
  expect(first.hasEnded()).toBe(false);
  machine.letGoOn(first);
  expect((await first.ended).code).toBe(0);
});
