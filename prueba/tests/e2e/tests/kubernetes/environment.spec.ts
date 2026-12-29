import {execFile} from 'node:child_process';
import {appendFileSync, cpSync, existsSync, mkdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync} from 'node:fs';
import {dirname, join} from 'node:path';
import {expect, test} from '@playwright/test';
import {FalseMachine, kill, NAME, PROGRAMS, REAL_GIT, type ArgoStatus, type Deployment, type Ended, type Node, type Question, type Release, type Steps} from './false-machine';
import {PrivateGit, SilentServer, WebServer} from './other-program';
import {ReservedPort} from '../ports';

/*
 * extras/deploy/environment.sh with false programs, as cluster.sh in script.spec.ts, and here also with a false server of Git and a false Argo CD.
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
/** Seen in a real cluster: everything is as in Git, and a second try of the same operation still runs. */
const STILL_RUNS: ArgoStatus = {...WORKS, phase: 'Running', message: 'one or more objects failed to apply (retried 1 times)'};
const NEVER_READY: ArgoStatus = {...FAILED, sync: 'Synced', health: 'Degraded'};
/** What it says when it has given up, or waits for somebody. The data can be the one of production, so nothing here says how to delete it. */
const LAST = {
  create: 'create did not finish. Correct the reason above and run the same command again: it goes on and keeps the data. If the version is the reason: '
    + '"Roll back" in extras/deploy/README.md. For anything else: "When something goes wrong" there.',
  delete: 'delete did not finish. Correct the reason above and run the same command again.',
};
const WAITS = 'Another create or delete of this checkout is still running. Waiting, at most 30 s.';
const REFUSED = 'Another create or delete of this checkout is still running. Nothing was changed. Try again when it has ended.';
const [KIND_CREATE, DOCKER_RM] = [/^kind create cluster/, /^docker (container )?rm\b/];
const ARGS = ['prod', '--cluster', NAME];
const SOON: Steps = [{after: 700, status: BUSY}, {after: 1500, status: WORKS}];

let machine: FalseMachine;
test.beforeEach(async () => {
  // If the next line fails, its error is the only one: afterEach has nothing to look at, also not the machine of the test before.
  machine = undefined!;
  machine = await FalseMachine.start('environment.sh');
  machine.origin = `${ADDRESS}.git`;
  machine.remote = {refs: RELEASE};
  machine.argocd = {afterCreate: SOON, afterOperation: SOON};
});
test.afterEach(async () => {
  if (!machine) {
    return;
  }
  const forbidden = machine.forbiddenCalls();
  await machine.delete();
  expect(forbidden, 'only delete deletes a node, and always by its ID').toEqual([]);
});

const lastLine = (text: string): string | undefined => text.trimEnd().split('\n').at(-1);
const installAll = () => machine.install(...PROGRAMS, 'git');
type Options = NonNullable<Parameters<FalseMachine['run']>[1]>;
/** With the cluster, the port and the lock of the tests. */
const run = (command: string, more: string[] = [], options: Options = {}, environment = 'prod') =>
  machine.run(command, {args: [environment, ...ARGS.slice(1), ...more], ...options});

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
  const before = readFileSync(join(machine.checkout.path, 'extras/deploy/argocd/prod.yaml'), 'utf8');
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
  expect(readFileSync(join(machine.checkout.path, 'extras/deploy/argocd/prod.yaml'), 'utf8')).toBe(before);
  // `stop` of harness.json finds the cluster by this file.
  expect(machine.idFile).toBeDefined();
  expect(machine.leftHomeAlone()).toBe(true);
});

const TOKEN = 'token-of-somebody';
/** The port of an address with ssh:// is not the one of https. */
const WITH_PORT = 'https://github.example:8443/somebody/something';
for (const [form, origin, address] of [
  ['git@', 'git@github.example:somebody/something.git', ADDRESS],
  ['ssh://', 'ssh://git@github.example/somebody/something.git', ADDRESS],
  ['ssh:// and a port', 'ssh://git@github.example:2222/somebody/something.git', ADDRESS],
  ['https:// and a port', `${WITH_PORT}.git`, WITH_PORT],
  ['a name and a token', `https://somebody:${TOKEN}@github.example/somebody/something.git`, ADDRESS],
  ['a name, a token and a port', `https://somebody:${TOKEN}@github.example:8443/somebody/something.git`, WITH_PORT],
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
    expect(addresses.map((one) => one.replace(/\.git$/, ''))).toEqual([address, address, address]);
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

const HEADER = `[http "https://github.example/"]\n  extraHeader = "Authorization: Basic ${TOKEN}"\n`;
const AS_SSH = '[url "git@github.example:"]\n  insteadOf = https://github.example/\n';
for (const [name, text, place] of [
  ['a token in a header, in the configuration of the person', HEADER, 'home'],
  ['a token in a header, in the file of GIT_CONFIG_GLOBAL', HEADER, 'GIT_CONFIG_GLOBAL'],
  ['a token in a header, in the configuration of the system', HEADER, 'GIT_CONFIG_SYSTEM'],
  ['a token in a header, in the configuration of the checkout', HEADER, 'checkout'],
  ['an insteadOf that makes SSH of the address', AS_SSH, 'home'],
  ['a program in GIT_ASKPASS', `#!/bin/sh\necho ${TOKEN}\n`, 'GIT_ASKPASS'],
] as const) {
  test(`E09_AC1 create asks Git as Argo CD does, without ${name}`, async () => {
    installAll();
    machine.publish();
    // An editor or a job of CI can have set them for this test.
    const env: NodeJS.ProcessEnv = {GIT_CONFIG_GLOBAL: undefined, GIT_CONFIG_SYSTEM: undefined, GIT_CONFIG_NOSYSTEM: undefined, GIT_ASKPASS: undefined, SSH_ASKPASS: undefined};
    if (place === 'checkout') {
      appendFileSync(join(machine.checkout.path, '.git/config'), text);
    } else {
      const file = join(machine.home, place === 'home' ? '.gitconfig' : 'a-file');
      writeFileSync(file, text, {mode: 0o700});
      env[place] = place === 'home' ? undefined : file;
    }
    const before = machine.files();
    // This machine could read it, and Argo CD could not.
    machine.remote = {refs: RELEASE, isPrivate: true};
    const refused = await run('create', [], {env});
    expect(refused.output).toMatch(/\bGit\b.*login/i);
    expect(refused.output).not.toMatch(/no release/i);
    expectNothingChanged(refused, before);

    machine.remote = {refs: RELEASE};
    const result = await run('create', [], {env});
    expectWorked(result);
    expect(JSON.stringify([machine.calls(), machine.inputs(result.id), refused.output, result.output])).not.toContain(TOKEN);
  });
}

/** The variables of git that this machine can have, for example from an editor or a job of CI. */
const NO_GIT_VARIABLES: NodeJS.ProcessEnv = Object.fromEntries(Object.keys(process.env).filter((name) => /^(GIT|SSH_ASKPASS|XDG_CONFIG)/.test(name)).map((name) => [name, undefined]));

/** The one question of a create that gets no answer, with the variables and the folder that git got. It ends before anything else begins. */
async function question(env: NodeJS.ProcessEnv): Promise<Question> {
  installAll();
  machine.remote = {refs: RELEASE, isGone: true};
  const before = machine.files();
  const result = await run('create', [], {env: {...NO_GIT_VARIABLES, ...env}});
  expectNothingChanged(result, before);
  // First what Git says, and then why the same question can work by hand.
  expect(result.errors.trimEnd().replaceAll(`${ADDRESS}.git`, ADDRESS).split('\n').slice(-2)).toEqual([
    expect.stringMatching(/^fatal: unable to access /),
    `Git at ${ADDRESS} did not answer, or it needs a login. Argo CD has no login, proxy or certificate of this machine, so this question does not use your `
      + 'configuration of Git. Nothing was changed.',
  ]);
  const questions = machine.questions(result.id);
  expect(questions).toHaveLength(1);
  return questions[0];
}

/** The real git with a question of the script, only for another address. */
function reallyAsk({args, env, folder}: Omit<Question, 'run'>, address: string): Promise<{code: unknown; stdout: string; stderr: string}> {
  const all = args.map((arg) => arg.startsWith(ADDRESS) ? address : arg);
  expect(all).toContain(address);
  return new Promise((done) => {
    execFile(REAL_GIT!, all, {env, cwd: folder, timeout: 30_000}, (error, stdout, stderr) => done({code: error ? error.code : 0, stdout, stderr}));
  });
}

test('E09_AC1 the question of create to Git gets five variables and the folder /, and nothing else of this machine', async () => {
  const proxy = 'http://127.0.0.1:9';
  const {env, folder} = await question({
    HTTPS_PROXY: proxy, https_proxy: proxy, http_proxy: proxy, ALL_PROXY: proxy, SSL_CERT_FILE: '/dev/null', GIT_SSL_CAINFO: '/dev/null', GIT_SSL_NO_VERIFY: '1', LANG: 'C',
  });
  // macOS adds names with __CF to every program. Only names here, because a wrong command shows the variables of a person.
  const names = Object.keys(env).filter((name) => !name.startsWith('__CF')).sort();
  expect(names).toEqual(['GIT_CONFIG_GLOBAL', 'GIT_CONFIG_NOSYSTEM', 'GIT_TERMINAL_PROMPT', 'HOME', 'PATH']);
  expect(names.map((name) => env[name])).toEqual(['/dev/null', '1', '0', '/dev/null', machine.checkout.tools]);
  expect(folder).toBe('/');
});

const [BRANCH, SHA] = ['refs/heads/deployed/prod', RELEASE['refs/heads/deployed/prod']];
const EXTRA = `X-Extra: ${TOKEN}`;
const EXTRA_HEADER = `[http]\n  extraHeader = "${EXTRA}"\n`;
/** Each one writes its files in the home folder of the test and gives its variables. */
const LOGINS: Record<string, (write: (file: string, text: string) => string) => NodeJS.ProcessEnv> = {
  '~/.netrc': (write) => {
    write('.netrc', `machine 127.0.0.1 login somebody password ${TOKEN}\n`);
    return {};
  },
  GIT_CONFIG_COUNT: () => ({GIT_CONFIG_COUNT: '1', GIT_CONFIG_KEY_0: 'http.extraHeader', GIT_CONFIG_VALUE_0: EXTRA}),
  GIT_CONFIG_PARAMETERS: () => ({GIT_CONFIG_PARAMETERS: `'http.extraHeader=${EXTRA}'`}),
  // The script reads origin there too.
  GIT_DIR: (write) => {
    write('other.git/HEAD', 'ref: refs/heads/main\n');
    write('other.git/objects/none', '');
    write('other.git/refs/none', '');
    return {GIT_DIR: dirname(write('other.git/config', `[core]\n  repositoryformatversion = 0\n  bare = true\n[remote "origin"]\n  url = ${ADDRESS}.git\n${EXTRA_HEADER}`))};
  },
  XDG_CONFIG_HOME: (write) => ({XDG_CONFIG_HOME: dirname(dirname(write('xdg/git/config', EXTRA_HEADER)))}),
  GIT_ASKPASS: (write) => ({GIT_ASKPASS: write('askpass', `#!/bin/sh\necho ${TOKEN}\n`)}),
  SSH_ASKPASS: (write) => ({SSH_ASKPASS: write('askpass', `#!/bin/sh\necho ${TOKEN}\n`)}),
};
for (const [name, prepare] of Object.entries(LOGINS)) {
  test(`E09_AC1 the real Git finds no login of this machine in ${name} when create asks`, async () => {
    const env = prepare((file, text) => {
      const path = join(machine.home, file);
      mkdirSync(dirname(path), {recursive: true});
      writeFileSync(path, text, {mode: 0o700});
      return path;
    });
    const server = await PrivateGit.start(BRANCH, SHA);
    try {
      const address = `${server.address}/somebody/something`;
      // By hand it works, so there is a login to find.
      const byHand = {PATH: process.env.PATH, HOME: machine.home, GIT_CONFIG_NOSYSTEM: '1', GIT_TERMINAL_PROMPT: '0', ...env};
      expect(await reallyAsk({args: ['-c', 'credential.helper=', 'ls-remote', '--exit-code', ADDRESS, BRANCH], env: byHand, folder: '/'}, address))
        .toMatchObject({code: 0, stdout: `${SHA}\t${BRANCH}\n`});
      expect(server.questions).toContain(true);

      server.questions.length = 0;
      const {code, stdout} = await reallyAsk(await question(env), address);
      // 0 is the branch, and 2 is "no release yet".
      expect({code, stdout, questions: server.questions}).toEqual({code: 128, stdout: '', questions: [false]});
    } finally {
      await server.stop();
    }
  });
}

test('E09_AC1 the real Git does not ask the proxy of this machine when create asks', async () => {
  const proxy = await PrivateGit.start(BRANCH, SHA);
  const nobody = await ReservedPort.reserve();
  try {
    // Only the proxy could answer for this port. Not a name that nobody has: a slow DNS would hold the test.
    const address = `http://127.0.0.1:${nobody.port}/somebody/something`;
    const env = {http_proxy: proxy.address};
    await reallyAsk({args: ['-c', 'credential.helper=', 'ls-remote', ADDRESS], env: {PATH: process.env.PATH, HOME: '/dev/null', GIT_CONFIG_NOSYSTEM: '1', GIT_TERMINAL_PROMPT: '0', ...env}, folder: '/'}, address);
    expect(proxy.questions).toEqual([false]);

    proxy.questions.length = 0;
    const {code} = await reallyAsk(await question(env), address);
    expect({code, questions: proxy.questions}).toEqual({code: 128, questions: []});
  } finally {
    await proxy.stop();
    await nobody.release();
  }
});

test('E09_AC1 the real Git ends after some seconds when the server accepts the question of create and never answers', async () => {
  const server = await SilentServer.start();
  try {
    const asked = await question({});
    const start = performance.now();
    const {code, stderr} = await reallyAsk(asked, `${server.address}/somebody/something`);
    expect(server.connections, 'the server got the question').toBeGreaterThan(0);
    // Exit 128 is Git itself. The test ends one that waits for longer than 30 s, and that one has no exit code.
    expect({code, stderr}).toEqual({code: 128, stderr: expect.stringContaining('Operation too slow')});
    expect(performance.now() - start).toBeLessThan(30_000);
  } finally {
    await server.stop();
  }
});

test('E09_AC1 create says for which branch and address it waits before Git answers', async () => {
  installAll();
  machine.publish();
  const waits = machine.start('create', {args: ARGS, fault: {at: /^git .*ls-remote/, does: 'hold', when: 'before'}});
  await machine.held(waits);
  await expect.poll(() => waits.output().replace(`${ADDRESS}.git`, ADDRESS)).toBe(`Branch deployed/prod at ${ADDRESS}...\n`);
  machine.letGoOn(waits);
  expectWorked(await waits.ended);
});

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
  rmSync(join(machine.checkout.path, 'extras/deploy/argocd/dev.yaml'), {force: true});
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
      const file = (name: string) => join(machine.checkout.path, 'extras/deploy/argocd', `${name}.yaml`);
      writeFileSync(file('dev'), readFileSync(file('prod'), 'utf8').replaceAll(/\bprod\b/g, 'dev'));
    }
    machine.remote = {refs: {[`refs/heads/deployed/${environment}`]: 'c0'.repeat(20)}};
    expectWorked(await machine.run('create', {args: [environment], slot: String(machine.port - first)}));
    expect(machine.idFile).toBeDefined();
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

for (const [object, condition] of [
  ['httproute/web', 'Accepted'], ['httproute/api', 'ResolvedRefs'], ['snippetspolicy/northgate', 'Accepted'], ['snippetsfilter/api', 'Accepted'],
] as const) {
  test(`E09_AC1 create ends with an error that names ${object} and what the gateway says when ${condition} is not true, although all else works`, async () => {
    installAll();
    machine.publish();
    const message = 'the false gateway does not take it (reason-of-the-gateway)';
    machine.modes = {refused: {object, condition, message}};
    const refused = await run('create');
    expectFailed(refused, 'create');
    expect(refused.errors).toMatch(new RegExp(object.replace('/', '[/ "]+'), 'i'));
    expect(refused.errors).toContain(message);

    // Nothing else was missing.
    machine.modes = {};
    expectWorked(await run('create'));
  });
}

// Each one is a moment at which create was killed or got Ctrl-C. The one after it has to finish, whatever is there.
for (const [step, at, signal] of [
  ['the gateway is installed', /^helm .*nginx-gateway-fabric/, 'SIGKILL'],
  ['the passwords are made', /<Secret>/, 'SIGKILL'],
  ['Argo CD is installed', /^helm .*argo-helm\/argo-cd/, 'SIGKILL'],
  ['it waits for Argo CD', /^kubectl .*\b(get|wait)\b.*\bapp/, 'SIGINT'],
  ['it waits for Argo CD', /^kubectl .*\b(get|wait)\b.*\bapp/, 'SIGTERM'],
] as const) {
  test(`E09_AC8 create finishes after ${signal} while ${step}, and keeps the node and the passwords`, async () => {
    installAll();
    machine.publish();
    const stopped = await machine.interrupt('create', at, signal, 'after', {args: ARGS});
    expect(stopped.code, stopped.output).not.toBe(0);
    if (signal !== 'SIGKILL') {
      expectFailed(stopped, 'create');
    }
    const [passwords, first] = [machine.cluster.objects[PASSWORDS], machine.node!.id];
    // `stop` of harness.json finds the cluster by this file.
    expect(machine.idFile).toBeDefined();
    // A Helm that was killed leaves its note only if its chart had begun.
    expect(machine.cluster.releases.filter(({labels}) => labels.status === 'pending-install')).toHaveLength(/helm/.test(at.source) ? 1 : 0);
    expectWorked(await run('create'));
    expect(machine.node!.id).toBe(first);
    expect(machine.changes().filter((call) => KIND_CREATE.test(call))).toHaveLength(1);
    if (passwords !== undefined) {
      expect(machine.cluster.objects[PASSWORDS] === passwords, 'the same passwords').toBe(true);
    }
    expect(machine.cluster.releases.map(({namespace, labels}) => `${namespace} ${labels.status}`)).toEqual(expect.arrayContaining(['argocd deployed']));
    expect(machine.cluster.releases.filter(({labels}) => labels.status.startsWith('pending'))).toEqual([]);
  });
}

// Bash 3.2, the one of a Mac, runs a trap inside the redirection of the function that runs. So a `kube wait … >/dev/null 2>&1` loses the last
// line. A newer Bash does not, and then this test cannot fail for that reason.
test('E09_AC8 create says how to go on after Ctrl-C while it waits for the node', async () => {
  installAll();
  machine.publish();
  const stopped = await machine.interrupt('create', /^kubectl .*\bwait .*--for=condition=Ready .*\bnode\//, 'SIGINT', 'before', {args: ARGS});
  expectFailed(stopped, 'create');
  expect(stopped.code, stopped.output).toBe(130);
  const first = machine.node!.id;
  const again = await run('create');
  expectWorked(again);
  expect(machine.node!.id).toBe(first);
  expect(machine.clusterChanges(again.id)).toEqual([]);
});

/** The second command at once after a signal that came while a program works, and before that program ends. */
async function stopAndRun(command: keyof typeof LAST, at: RegExp, signal: NodeJS.Signals, second: string, when: 'before' | 'after'): Promise<Ended & {id: string}> {
  const first = machine.start(command, {args: ARGS, fault: {at, does: 'hold', when}});
  await machine.held(first);
  kill(first, signal);
  const next = machine.start(second, {args: ARGS});
  await expect.poll(() => next.output().includes(WAITS) || next.hasEnded(), {message: 'the second command waits', timeout: 30_000, intervals: [50]}).toBe(true);
  machine.letGoOn(first);
  const stopped = await first.ended;
  if (signal === 'SIGKILL') {
    expect(stopped.code, stopped.output).not.toBe(0);
  } else {
    expectFailed(stopped, command);
  }
  const result = {id: next.id, ...await next.ended};
  expect(result.output.split(WAITS), result.output).toHaveLength(2);
  return result;
}

for (const signal of ['SIGINT', 'SIGKILL'] as const) {
  for (const second of ['create', 'delete']) {
    test(`E09_AC8 kind ends its work after ${signal}, and ${second} at once waits for it and ${second === 'create' ? 'goes on with that node' : 'deletes that node'}`, async () => {
      installAll();
      machine.publish();
      // Docker makes the node after the signal.
      machine.modes = {appearsAfter: 0};
      const result = await stopAndRun('create', KIND_CREATE, signal, second, 'after');
      expect(machine.changes().filter((call) => KIND_CREATE.test(call)), 'only the first one made a node').toHaveLength(1);
      if (second === 'create') {
        expectWorked(result);
        expect(machine.node!.mark).toBe(machine.mark);
        expect(machine.clusterChanges(result.id)).toEqual([]);
      } else {
        expect(result.code, result.output).toBe(0);
        machine.pass(10);
        expectNothingLeft();
      }
    });
  }
}

for (const [program, at, signal] of [
  ['docker restart', /^docker (container )?restart\b/, 'SIGKILL'], ['kind export kubeconfig', /^kind export kubeconfig/, 'SIGINT'],
] as const) {
  test(`E09_AC8 ${program} ends its work after ${signal}, and create at once waits for it and keeps the node and the passwords`, async () => {
    await created();
    const [first, passwords] = [machine.node!.id, machine.cluster.objects[PASSWORDS]];
    machine.node = {...machine.node!, isRunning: false, isPublished: false};
    rmSync(join(machine.checkout.path, '.local'), {recursive: true});
    const result = await stopAndRun('create', at, signal, 'create', 'before');
    expectWorked(result);
    // The first command started the node, although it was stopped.
    expect(machine.clusterChanges(result.id)).toEqual([]);
    expect(machine.node.id).toBe(first);
    expect(machine.cluster.objects[PASSWORDS] === passwords, 'the same passwords').toBe(true);
  });
}

test('E09_AC8 a node that never gets ready stays, create says each time what to do without a command that deletes, and delete and then create work', async () => {
  installAll();
  machine.publish();
  machine.modes = {isHalfMade: true};
  expectFailed(await run('create'), 'create');
  const left = machine.node!.id;
  expectFailed(await run('create'), 'create');
  expect(machine.node!.id).toBe(left);
  machine.modes = {};
  const deleted = await run('delete');
  expect(deleted.code, deleted.output).toBe(0);
  expectNothingLeft();
  expectWorked(await run('create'));
});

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
    // Every Deployment is as it should be.
    expect(machine.restarts()).toEqual([]);
    // Without a version it takes the tip of the branch. The rest is as in the application that is there, also what our file does not have.
    expect(operation).toEqual({
      sync: {prune: true, syncOptions: ['PruneLast=true', 'ServerSideApply=true']},
      retry: {limit: 1, refresh: true, backoff: {duration: '10s', maxDuration: '59s'}},
    });
  });
}

const EXCEEDED: Deployment['reason'] = 'ProgressDeadlineExceeded';
/** One that is not ready yet, and has time left: nobody starts it again. */
const STILL_STARTS: Deployment = {name: 'keycloak', reason: 'ReplicaSetUpdated', isAvailable: false};
// As in Argo CD, an operation fails at once while a Deployment still has this reason, also when what was wrong is corrected.
for (const names of [['api'], ['api', 'web']]) {
  test(`E09_AC8 create starts ${names.join(' and ')} again, which needed too long, and no other Deployment, just before the new operation, and works`, async () => {
    await created(NEVER_READY);
    machine.deployments = [
      ...['api', 'web'].map((name): Deployment => ({name, reason: names.includes(name) ? EXCEEDED : 'NewReplicaSetAvailable'})), STILL_STARTS,
    ];
    expectWorked(await run('create'));
    expect(machine.restarts().sort((a, b) => a.name.localeCompare(b.name))).toEqual(names.map((name) => ({name, operations: 0})));
    expect(machine.operations()).toHaveLength(1);
  });
}

test('E09_AC8 create finishes after Ctrl-C between the new start of the API and the new operation', async () => {
  await created(NEVER_READY);
  machine.deployments = [{name: 'api', reason: EXCEEDED}, STILL_STARTS];
  expectFailed(await machine.interrupt('create', /^kubectl .*\brollout restart\b/, 'SIGINT', 'after', {args: ARGS}), 'create');
  expect(machine.operations()).toEqual([]);
  expectWorked(await run('create'));
  expect(machine.restarts()).toEqual([{name: 'api', operations: 0}]);
  expect(machine.operations()).toHaveLength(1);
});

test('E09_AC8 a warning of kubectl in its error output is no state, so create starts the operation and works as without it', async () => {
  await created(FAILED);
  // With the time of SLOW, a script that takes the warning for the state ends after its 10 minutes, and not after the ones of the test.
  machine.argocd = {...SLOW, afterOperation: SOON, warning: 'Warning: the false kubectl warns (a|warning|Failed|Unknown|Missing)'};
  const result = await run('create');
  expectWorked(result);
  expect(result.seconds).toBeLessThan(120);
  expect(machine.operations()).toEqual([{
    sync: {prune: true, syncOptions: ['PruneLast=true', 'ServerSideApply=true']},
    retry: {limit: 1, refresh: true, backoff: {duration: '10s', maxDuration: '59s'}},
  }]);
});

for (const [name, now, steps] of [
  ['one runs already', BUSY, [{after: 9000, status: WORKS}]],
  // It stays Failed after the rollback of a migration that failed: nothing had to change again.
  ['the application is as in Git, also if the last one failed', {...WORKS, phase: 'Failed', message: REASON}, []],
] as [string, ArgoStatus, Steps][]) {
  test(`E09_AC8 create starts no operation when ${name}`, async () => {
    await created();
    machine.cluster = {...machine.cluster, application: {...machine.cluster.application!, since: machine.now, status: now, steps}};
    // Argo CD can still try, although the API already needed too long.
    machine.deployments = [{name: 'api', reason: EXCEEDED}, STILL_STARTS];
    expectWorked(await run('create'));
    expect(machine.operations()).toEqual([]);
    expect(machine.restarts()).toEqual([]);
    // The same script does start one when Argo CD gave up.
    machine.deployments = [];
    machine.cluster = {...machine.cluster, application: {...machine.cluster.application!, since: machine.now, status: FAILED, steps: []}};
    expectWorked(await run('create'));
    expect(machine.operations()).toHaveLength(1);
  });
}

for (const [name, last] of [['works', WORKS], ['ends as Failed', {...WORKS, phase: 'Failed', message: REASON}]] as [string, ArgoStatus][]) {
  test(`E09_AC8 create waits for an operation that still runs when all is Synced and Healthy, starts no other one, and exits 0 when it ${name}`, async () => {
    await created();
    const {application, ...cluster} = machine.cluster;
    const since = machine.now;
    machine.cluster = {...cluster, application: {name: application!.name, since, status: STILL_RUNS, steps: [{after: 40_000, status: last}]}};
    expectWorked(await run('create'));
    expect(machine.now - since, 'milliseconds until create ended, and the operation needs 40 s').toBeGreaterThanOrEqual(40_000);
    expect(machine.operations()).toEqual([]);
  });
}

// The status in the cluster is the one from before the node stopped, or from before another version arrived.
for (const [name, old, steps, isGood] of [
  ['an old "works" when the version of now fails', WORKS, [{after: 900, status: BUSY}, {after: 2500, status: FAILED}], false],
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
    const isApi = before === NEVER_READY;
    machine.deployments = isApi ? [{name: 'api', reason: EXCEEDED, isHopeless: true}] : [];
    const result = await run('create');
    expectFailed(result, 'create');
    expect(result.errors).toContain(REASON);
    // This one has no list of what failed.
    expect(result.output).not.toContain('<no value>');
    expect(result.seconds, 'not the 10 minutes').toBeLessThan(40);
    expect(machine.operations()).toHaveLength(1);
    expect(machine.restarts(), 'only before the one operation').toEqual(isApi ? [{name: 'api', operations: 0}] : []);
    expect(machine.node!.id).toBe(first);
    expect(machine.clusterChanges(result.id)).toEqual([]);
  });
}

test('E09_AC1 the first create starts one new operation when the version fails, ends with what Argo CD says when that one fails too, and leaves the cluster', async () => {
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
  expect(machine.operations()).toHaveLength(1);
  expect(result.seconds, 'not the 10 minutes').toBeLessThan(40);
  expect(machine.node).not.toBeNull();
  expect(machine.idFile).toBeDefined();
});

for (const [step, at] of [
  ['kind', /^kind create cluster/], ['Gateway API', /^kubectl .*standard-install/], ['the gateway', /^helm .*nginx-gateway-fabric/],
  ['the passwords', /<Secret>/],
  ['the namespace of Argo CD', /^kubectl .*argocd\/namespace\.yaml/], ['Argo CD', /^helm .*argo-helm\/argo-cd/],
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
  const failed = await run('delete', [], {fault: {at: DOCKER_RM, does: 'fail', when: 'before'}});
  expectFailed(failed, 'delete');
  const again = await run('delete');
  expect(again.code, again.output).toBe(0);
  expectNothingLeft();
  // And without a cluster.
  expect((await run('delete')).code).toBe(0);
});

/** Docker shows no container of the test, and the checkout has no file of the cluster. */
function expectNothingLeft(): void {
  expect(machine.node).toBeNull();
  expect(machine.localFiles).toEqual([]);
}

for (const second of ['create', 'delete']) {
  test(`E09_AC8 ${second} at once after a delete that was killed waits until Docker has removed the node, and finishes the first time`, async () => {
    await created();
    const {id} = machine.node!;
    machine.modes = {removal: {running: 4, removing: 2, dead: 2}};
    await machine.interrupt('delete', DOCKER_RM, 'SIGKILL', 'after', {args: ARGS});
    expect(machine.node, 'Docker still shows the node').not.toBeNull();
    const result = await run(second);
    expect(result.output).toContain(WAITS);
    if (second === 'delete') {
      expect(result.code, result.output).toBe(0);
      expectNothingLeft();
      return;
    }
    expectWorked(result);
    expect(machine.clusterChanges(result.id)).toEqual(['kind create']);
    expect(machine.node!.id).not.toBe(id);
    expect(machine.idFile).toBeDefined();
  });
}

test('E09_AC8 when Docker does not end a removal, create is refused at once, delete tries for 60 s, and both work when it has ended', async () => {
  await created();
  machine.node = {...machine.node!, removal: {running: 0, removing: 9999, dead: 0, start: machine.now}};
  const before = machine.files();
  const refused = await run('create');
  expectNothingChanged(refused, before);
  expect(refused.errors).toContain(`Docker is still removing the old cluster ${NAME}. Nothing was changed. Run the same command again.`);
  expect(refused.output).not.toMatch(/(environment|cluster)\.sh delete/);
  expect(refused.seconds).toBeLessThan(20);

  const failed = await run('delete');
  expectFailed(failed, 'delete');
  expect(failed.errors).toContain(`Docker still shows the container ${NAME}-control-plane`);
  expect(failed.seconds).toBeGreaterThanOrEqual(59);
  expect(failed.seconds).toBeLessThan(75);
  machine.node = null;
  machine.cluster = {objects: {}, releases: []};
  const again = await run('delete');
  expect(again.code, again.output).toBe(0);
  expectNothingLeft();
  expectWorked(await run('create'));
});

test('E09_AC8 a cluster keeps its data after a create on another Docker that was killed', async () => {
  await created();
  // A cluster that is stopped does not have the port, which would stop the second one.
  machine.node = {...machine.node!, isRunning: false, isPublished: false};
  const [{id}, passwords] = [machine.node, machine.cluster.objects[PASSWORDS]];
  await machine.useDocker('second');
  machine.argocd = {afterCreate: SOON};
  machine.remote = {refs: RELEASE};
  await machine.interrupt('create', KIND_CREATE, 'SIGKILL', 'after', {args: ARGS});
  expect(machine.node, 'kind worked on the second Docker').not.toBeNull();

  await machine.useDocker('state');
  const result = await run('create');
  expectWorked(result);
  expect(machine.clusterChanges(result.id)).toEqual(['docker restart']);
  expect(machine.node!.id).toBe(id);
  expect(machine.cluster.objects[PASSWORDS] === passwords, 'the same passwords').toBe(true);
  expect(machine.idFile).toBeDefined();
});

test('E09_AC8 create and delete stay with the Docker of their start when another context becomes the active one', async () => {
  installAll();
  machine.publish();
  for (const command of ['create', 'delete']) {
    machine.modes = {contexts: ['unix:///first/docker.sock', 'unix:///later/docker.sock']};
    const result = await run(command, [], {env: {DOCKER_HOST: undefined}});
    expect(result.code, result.output).toBe(0);
    const hosts = machine.calls(result.id).filter(({program, args}) => ['docker', 'kind'].includes(program) && args[0] !== 'context').map(({host}) => host);
    expect(new Set(hosts), command).toEqual(new Set(['unix:///first/docker.sock']));
  }
  expectNothingLeft();
});

// An editor writes in the same file, and Bash reads a file while it runs.
for (const [command, at] of [['create', /^helm .*argo-helm\/argo-cd/], ['delete', DOCKER_RM]] as const) {
  test(`E09_AC8 ${command} ends as before when environment.sh is written again in its place, and runs nothing of the new text`, async () => {
    await created();
    const file = join(machine.checkout.path, 'extras/deploy/environment.sh');
    const {ino, size} = statSync(file);
    const first = machine.start(command, {args: ARGS, fault: {at, does: 'hold', when: 'before'}});
    await machine.held(first);
    // Short lines, and more of them than the old text had: wherever Bash goes on, it finds one.
    writeFileSync(file, 'echo new-text\n'.repeat(size / 5));
    expect(statSync(file).ino, 'the same file').toBe(ino);
    machine.letGoOn(first);
    const result = await first.ended;
    expect(result.output).not.toContain('new-text');
    if (command === 'create') {
      expectWorked(result);
    } else {
      expect(result.code, result.output).toBe(0);
      expectNothingLeft();
    }
  });
}

/** Argo CD brings the version, and each question for it needs 5 s of the clock, so 10 minutes are about 100 questions. */
const SLOW = {answerSeconds: 5};
const MINUTE = 60_000;

test('E09_AC1 create works when Argo CD needs almost 10 minutes', async () => {
  installAll();
  machine.publish();
  machine.argocd = {...SLOW, afterCreate: [{after: 1000, status: {...BUSY, health: 'Missing'}}, {after: 9.3 * MINUTE, status: WORKS}]};
  const result = await run('create');
  expectWorked(result);
  expect(result.seconds).toBeGreaterThan(9.3 * 60);
  expect(machine.operations()).toEqual([]);
});

function expectStillTrying(ended: Ended, message = BUSY.message): void {
  expectFailed(ended, 'create');
  expect(ended.errors).toMatch(/still trying/i);
  expect(ended.errors).toContain(message);
  expect(ended.seconds).toBeGreaterThanOrEqual(598);
  expect(ended.seconds).toBeLessThan(670);
}

test('E09_AC1 E09_AC8 create ends after 10 minutes, says that Argo CD is still trying and leaves the cluster, and the next one goes on waiting', async () => {
  installAll();
  machine.publish();
  machine.argocd = {...SLOW, afterCreate: [{after: 1000, status: BUSY}]};
  expectStillTrying(await run('create'));
  const [first, {application, ...cluster}] = [machine.node!.id, machine.cluster];
  machine.cluster = {...cluster, application: {name: application!.name, since: machine.now, status: BUSY, steps: [{after: 30_000, status: WORKS}]}};
  expectWorked(await run('create'));
  expect(machine.node!.id).toBe(first);
  expect(machine.operations()).toEqual([]);
});

const ASKS_FOR_APPLICATION = /^kubectl .*\bget app/;
test('E09_AC8 create goes on when the cluster does not answer the question for the application a few times', async () => {
  installAll();
  machine.publish();
  const result = await run('create', [], {fault: {at: ASKS_FOR_APPLICATION, does: 'fail', when: 'before', times: 3}});
  expectWorked(result);
  const asked = machine.calls(result.id).filter(({program, args}) => ASKS_FOR_APPLICATION.test(`${program} ${args.join(' ')}`));
  expect(asked.length, 'three failed, and at least one worked').toBeGreaterThan(3);
});

test('E09_AC8 create ends after 10 minutes with what kubectl says when the cluster never answers the question for the application, and the next one finishes', async () => {
  installAll();
  machine.publish();
  expectStillTrying(await run('create', [], {fault: {at: ASKS_FOR_APPLICATION, does: 'fail', when: 'before', seconds: SLOW.answerSeconds}}), 'the false kubectl failed');
  expectWorked(await run('create'));
});

test('E09_AC8 create ends after 10 minutes when all is Synced and Healthy and the operation never ends', async () => {
  await created();
  const {application, ...cluster} = machine.cluster;
  machine.cluster = {...cluster, application: {name: application!.name, since: machine.now, status: STILL_RUNS}};
  machine.argocd = SLOW;
  expectStillTrying(await run('create'), STILL_RUNS.message);
  expect(machine.operations()).toEqual([]);
});

test('E09_AC1 the 10 minutes do not begin again when Argo CD has looked at Git, or when create starts an operation', async () => {
  await created();
  machine.argocd = {
    ...SLOW, refreshSeconds: 120, afterRefresh: [{after: 0, status: BUSY}, {after: 5 * MINUTE, status: FAILED}],
    afterOperation: [{after: 1000, status: BUSY}, {after: 8 * MINUTE, status: WORKS}],
  };
  expectStillTrying(await run('create'));
  expect(machine.operations()).toHaveLength(1);
});

test('E09_AC1 E09_AC8 create ends after 10 minutes when Argo CD never looks at Git, and does not believe its old status', async () => {
  await created();
  machine.argocd = {...SLOW, refreshSeconds: 9999};
  const result = await run('create');
  expectFailed(result, 'create');
  expect(result.errors).toContain('Argo CD');
  expect(result.seconds).toBeGreaterThanOrEqual(598);
  expect(result.seconds).toBeLessThan(670);
  expect(machine.operations()).toEqual([]);
});

test('E09_AC8 while cluster.sh of this checkout works, create and delete are refused after 30 s and change nothing, also when extras/deploy/ is a new folder', async () => {
  installAll();
  machine.publish();
  const first = machine.start('create', {script: 'cluster.sh', args: [NAME], fault: {at: KIND_CREATE, does: 'hold', when: 'before'}});
  await machine.held(first);
  // As after Git changed the branch. Only the folder of the checkout is always the same.
  const deploy = join(machine.checkout.path, 'extras/deploy');
  renameSync(deploy, `${deploy}-old`);
  cpSync(`${deploy}-old`, deploy, {recursive: true});
  rmSync(`${deploy}-old`, {recursive: true});
  const before = machine.files();
  for (const refused of await Promise.all(['create', 'delete'].map((command) => run(command)))) {
    expect(lastLine(refused.errors)).toBe(REFUSED);
    expect(refused.seconds).toBeGreaterThanOrEqual(29);
    expect(refused.seconds).toBeLessThan(50);
    expectNothingChanged(refused, before);
  }
  expect(first.hasEnded()).toBe(false);
  machine.letGoOn(first);
  expect((await first.ended).code).toBe(0);
});
