import {chmodSync, existsSync, mkdirSync, readdirSync, readFileSync, statSync, symlinkSync, writeFileSync} from 'node:fs';
import {join} from 'node:path';
import {expect, test} from '@playwright/test';
import {type Checkout, type Result} from '../checkout';
import {gitCheckout} from './manifests';

/*
 * deploy/cluster.sh in a copy of the checkout with false programs in the PATH, so nothing here can reach a cluster, Docker or
 * ~/.kube/config of this machine. Each program writes down its call and answers from a small state: which cluster runs.
 */
const NAME = 'northgate';
const NODE = `${NAME}-control-plane`;
const PROGRAMS = ['docker', 'kind', 'kubectl', 'helm'];
const [OURS, OTHER] = ['a1'.repeat(32), 'b2'.repeat(32)];
const IMAGE = 'northgate-api:of-an-earlier-commit';
const TRAP = 'this file is not for cluster.sh\n';

type Call = {program: string; args: string[]; access: string};

const PROGRAM = `
const {appendFileSync, existsSync, readFileSync, writeFileSync} = require('node:fs');
const folder = process.env.FAKE_STATE;
const program = require('node:path').basename(process.argv[1]);
const args = process.argv.slice(2);
appendFileSync(folder + '/calls.txt', JSON.stringify({program, args, access: process.env.KUBECONFIG ?? ''}) + '\\n');
const node = readFileSync(folder + '/node.txt', 'utf8');
const say = (text) => process.stdout.write(text + '\\n');
const has = (...words) => words.every((word) => args.includes(word));
const option = (...names) => {
  for (const [i, arg] of args.entries()) for (const name of names) {
    if (arg === name) return args[i + 1];
    if (arg.startsWith(name + '=')) return arg.slice(name.length + 1);
  }
};
// Docker shows only the images with the label of the cluster, or all of them without a filter.
const filters = args.filter((arg, i) => args[i - 1] === '--filter' || arg.startsWith('--filter='));
const image = filters.every((filter) => /label=/.test(filter) && filter.includes('${NAME}')) ? readFileSync(folder + '/image.txt', 'utf8') : '';
const shown = (format, id) => format === undefined ? id : format.replaceAll('"', '').replace(/^table /, '')
  .replace(/{{\\s*(json )?\\.(Id|ID)\\s*}}/g, id).replace(/{{\\s*\\.Names?\\s*}}/g, '${NODE}').replace(/{{\\s*\\.State\\.(Status|Running)\\s*}}/g, 'running')
  .replace(/{{\\s*\\.State\\s*}}/g, 'running');
if (program === 'kind') {
  if (has('get', 'clusters')) node ? say('${NAME}') : process.stderr.write('No kind clusters found.\\n');
  else if (has('get', 'nodes')) node ? say('${NODE}') : process.stderr.write('No kind nodes found for cluster "${NAME}".\\n');
  else if (has('delete', 'cluster')) writeFileSync(folder + '/node.txt', '');
  else if (has('create', 'cluster')) {
    if (has('-') || has('/dev/stdin')) readFileSync(0);
    writeFileSync(folder + '/id-at-create.txt', existsSync(process.env.FAKE_ID) ? readFileSync(process.env.FAKE_ID, 'utf8') : 'no file');
    if (existsSync(folder + '/kind-fails')) { process.stderr.write('ERROR: failed to create cluster\\n'); process.exit(1); }
    writeFileSync(folder + '/node.txt', '${OURS}');
  } else if (has('version') || has('--version')) say('kind v0.33.0 go1.27.0 linux/arm64');
  else process.exit(1);
} else if (program === 'docker') {
  if (has('inspect') && !has('image')) {
    if (!node) { process.stderr.write('Error: No such object: ${NODE}\\n'); process.exit(1); }
    const format = option('--format', '-f');
    say(format === undefined ? JSON.stringify([{Id: node, Name: '/${NODE}', State: {Running: true, Status: 'running'}}]) : shown(format, node));
  } else if (args[0] === 'ps' || has('container', 'ls') || has('container', 'list')) {
    const quiet = args.some((arg) => arg === '--quiet' || /^-[a-z]*q/.test(arg));
    if (node) say(shown(quiet ? undefined : option('--format'), has('--no-trunc') ? node : node.slice(0, 12)));
  } else if (has('images') || has('image', 'ls') || has('image', 'list')) {
    const [repository, tag] = image.split(':');
    if (image) say(args.some((arg) => arg === '--quiet' || /^-[a-z]*q/.test(arg)) ? 'c3'.repeat(6)
      : (option('--format') ?? '{{.Repository}}:{{.Tag}}').replace(/{{\\s*\\.Repository\\s*}}/g, repository).replace(/{{\\s*\\.Tag\\s*}}/g, tag)
        .replace(/{{\\s*\\.ID\\s*}}/g, 'c3'.repeat(6)));
  } else if (has('rmi') || has('image', 'rm') || has('image', 'prune')) {
    if (args.some((arg) => arg === '${IMAGE}' || arg.includes('c3'.repeat(6))) || (has('prune') && filters.length > 0)) writeFileSync(folder + '/image.txt', '');
  } else if (!(has('info') || has('version') || has('build') || has('tag'))) process.exit(1);
} else process.exit(1);
`;

let checkout: Checkout;
let state: string;
let home: string;

test.beforeEach(async () => {
  checkout = await gitCheckout();
  expect(existsSync(join(checkout.path, 'deploy/cluster.sh')), 'deploy/cluster.sh exists').toBe(true);
  state = join(checkout.tools, '../state');
  home = join(checkout.tools, '../home');
  mkdirSync(state);
  mkdirSync(join(home, '.kube'), {recursive: true});
  writeFileSync(join(home, '.kube/config'), TRAP);
  writeFileSync(join(state, 'calls.txt'), '');
  writeFileSync(join(state, 'image.txt'), '');
  running('');
  // The programs of the system without the four, which a machine can also have there.
  const linked = new Set(PROGRAMS);
  for (const folder of ['/usr/bin', '/bin', '/usr/sbin', '/sbin']) {
    for (const file of existsSync(folder) ? readdirSync(folder) : []) {
      if (!linked.has(file)) {
        linked.add(file);
        symlinkSync(join(folder, file), join(checkout.tools, file));
      }
    }
  }
});

test.afterEach(() => checkout.delete());

function install(...programs: string[]): void {
  for (const program of programs) {
    writeFileSync(join(checkout.tools, program), `#!${process.execPath}\n${PROGRAM}`);
    chmodSync(join(checkout.tools, program), 0o755);
  }
}

/** The ID of the container of the node that Docker shows, or nothing. */
const running = (id: string): void => writeFileSync(join(state, 'node.txt'), id);
const calls = (): Call[] => readFileSync(join(state, 'calls.txt'), 'utf8').split('\n').filter(Boolean).map((line) => JSON.parse(line) as Call);
const local = (file: string): string => join(checkout.path, '.local', `kind-${NAME}.${file}`);

/** What a checkout keeps of the cluster that it created. */
function remember(id: string): void {
  mkdirSync(join(checkout.path, '.local'), {recursive: true});
  writeFileSync(local('id'), id && `${id}\n`);
  writeFileSync(local('kubeconfig'), 'apiVersion: v1\nkind: Config\n', {mode: 0o600});
}

function cluster(...args: string[]): Promise<Result> {
  return checkout.run('deploy/cluster.sh', args, {
    PATH: checkout.tools, HOME: home, KUBECONFIG: undefined, FAKE_STATE: state, FAKE_ID: local('id'), HARNESS_SLOT: '97', DOCKER_HOST: undefined,
  });
}

/** Every file of the copy with its content, and the ones of the home folder. */
function files(): Record<string, string> {
  const found: Record<string, string> = {};
  for (const folder of [checkout.path, home]) {
    for (const entry of readdirSync(folder, {withFileTypes: true, recursive: true})) {
      const path = join(entry.parentPath, entry.name);
      if (entry.isFile() && (folder === home || !/\/\.git\/|\/prueba\/|\/docs\/|\/reference\//.test(path))) {
        found[path] = `${statSync(path).mode} ${readFileSync(path, 'latin1')}`;
      }
    }
  }
  return found;
}

/** A call that only asks. Everything else can change something. */
function onlyAsks({program, args}: Call): boolean {
  const words = args.filter((arg) => !arg.startsWith('-')).join(' ');
  return {
    docker: /^(ps|inspect|info|version|images|(container|image|network|volume) (ls|list|inspect)|container port|port)\b/,
    kind: /^(get (clusters|nodes)|version)\b/,
    kubectl: /^version\b/,
    helm: /^version\b/,
  }[program]!.test(words) || (args.length === 1 && args[0] === '--version');
}
const changes = (): string[] => calls().filter((call) => !onlyAsks(call)).map(({program, args}) => `${program} ${args.join(' ')}`);

for (const missing of [['kind'], ['kubectl'], ['helm'], ['kind', 'kubectl', 'helm']]) {
  test(`E06_AC7 without ${missing.join(', ')} create changes nothing and names what is missing`, async () => {
    install(...PROGRAMS.filter((program) => !missing.includes(program)));
    const before = files();
    const result = await cluster('create', NAME);
    expect(result.code, result.output).not.toBe(0);
    for (const program of missing) {
      // The word, and not only a part of the name of a file such as kind-northgate.
      expect(result.output).toMatch(new RegExp(`(^|[\\s'"\`:,(])${program}([\\s'"\`:,.)]|$)`, 'm'));
    }
    // Not the message of Bash, which names one program after the first steps were done.
    expect(result.output).not.toMatch(/command not found/);
    expect(changes()).toEqual([]);
    expect(files()).toEqual(before);
  });
}

for (const command of ['create', 'delete']) {
  for (const [name, remembered] of [
    ['when this checkout never created one', undefined],
    ['when this checkout created one before, with another ID', OURS],
    ['when a create of this checkout was killed and left an empty file', ''],
  ] as const) {
    test(`E06_AC7 ${command} does not touch a cluster of another checkout, ${name}`, async () => {
      install(...PROGRAMS);
      running(OTHER);
      if (remembered !== undefined) {
        remember(remembered);
      }
      const before = files();
      const result = await cluster(command, NAME);
      expect(result.code, result.output).not.toBe(0);
      expect(result.output).toContain(NAME);
      expect(calls().length, 'it asked which cluster runs').toBeGreaterThan(0);
      expect(changes()).toEqual([]);
      expect(files()).toEqual(before);
    });
  }
}

// Without this one, a script that refuses every cluster would pass the tests above.
test('E06_AC7 delete deletes the cluster that this checkout created, and does not use ~/.kube/config', async () => {
  install(...PROGRAMS);
  running(OURS);
  remember(OURS);
  const result = await cluster('delete', NAME);
  expect(result.code, result.output).toBe(0);
  const deleted = calls().filter(({program, args}) => program === 'kind' && args.includes('delete'));
  expect(deleted.length, changes().join('\n')).toBe(1);
  const {args, access} = deleted[0];
  expect(args.join(' ')).toMatch(new RegExp(`(--name|-n)[ =]${NAME}( |$)`));
  // kind removes the cluster from a file with accesses, which is ~/.kube/config if nobody says another one.
  expect(`${args.join(' ')} KUBECONFIG=${access}`).toContain(local('kubeconfig'));
  expect(existsSync(local('id')), 'the ID of a cluster that is gone').toBe(false);
  expect(readFileSync(join(home, '.kube/config'), 'utf8')).toBe(TRAP);
});

test('E06_AC1 delete exits 0 when there is no cluster', async () => {
  install(...PROGRAMS);
  const result = await cluster('delete', NAME);
  expect(result.code, result.output).toBe(0);
  expect(calls().filter(({program, args}) => program === 'docker' && args.includes('rm') && !args.includes('image'))).toEqual([]);
  expect(readFileSync(join(home, '.kube/config'), 'utf8')).toBe(TRAP);
});

test('E06_AC1 delete of a cluster that is gone needs only Docker, and removes our images and files', async () => {
  install('docker');
  remember(OURS);
  writeFileSync(join(state, 'image.txt'), IMAGE);
  const result = await cluster('delete', NAME);
  expect(result.code, result.output).toBe(0);
  expect(readFileSync(join(state, 'image.txt'), 'utf8'), 'the image with the label of the cluster').toBe('');
  expect(['id', 'kubeconfig'].filter((file) => existsSync(local(file)))).toEqual([]);
});

const idAtCreate = (): string => readFileSync(join(state, 'id-at-create.txt'), 'utf8');

test('E06_AC7 create leaves a trace before kind starts, and the complete ID as soon as it ends', async () => {
  install(...PROGRAMS);
  // kubectl fails here, so this create stops after kind.
  const result = await cluster('create', NAME);
  expect(result.code, result.output).not.toBe(0);
  expect(existsSync(join(state, 'id-at-create.txt')), `kind create cluster: ${result.output}`).toBe(true);
  expect(idAtCreate().trim()).toBe('');
  expect(readFileSync(local('id'), 'utf8').trim()).toBe(OURS);
});

test('E06_AC7 create leaves no trace when kind fails', async () => {
  install(...PROGRAMS);
  writeFileSync(join(state, 'kind-fails'), '');
  const result = await cluster('create', NAME);
  expect(result.code, result.output).not.toBe(0);
  expect(idAtCreate().trim()).toBe('');
  expect(existsSync(local('id'))).toBe(false);
});
