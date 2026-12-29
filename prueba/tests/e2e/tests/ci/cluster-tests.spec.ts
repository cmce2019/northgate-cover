import {appendFileSync, existsSync, readdirSync, readFileSync, rmSync, symlinkSync, writeFileSync} from 'node:fs';
import {join} from 'node:path';
import {expect, test} from '@playwright/test';
import {Checkout, execute, type Result} from '../checkout';

/*
 * `verify.sh cluster`, which runs the tests with a cluster in a job of its own (E28). As in `verify.spec.ts`, in a copy of the checkout where
 * Maven, npm, npx and run.sh only write down their call. Which tests its options select, the real Playwright says with `--list`.
 */
const E2E = join(__dirname, '../..');
/** What `clusterTest` puts into the name of a test that it skips. */
const SKIPPED = ' (needs NORTHGATE_CLUSTER=1)';
const LIMIT = 3 * 60_000;

type Call = {tool: string; args: string[]; cluster: string; url: string};
let checkout: Checkout;
let calls: string;

test.beforeEach(() => {
  checkout = new Checkout();
  calls = join(checkout.path, 'calls.txt');
  ['npm', 'npx', 'docker'].forEach((name) => answer(name));
  checkout.writeScript(join(checkout.path, 'prueba/src/backend/mvnw'), record('mvnw'));
  checkout.writeScript(join(checkout.path, 'run.sh'), record('run.sh'));
});

test.afterEach(() => checkout.delete());

/** One line for each call, with its arguments apart. */
const record = (tool: string) => `{ printf '%s' '${tool}'; printf '\\037%s' "$NORTHGATE_CLUSTER" "$BASE_URL" "$@"; echo; } >>"${calls}"`;

/** The tool works, except for the calls whose arguments are like this pattern of Bash. */
function answer(tool: string, fails = ''): void {
  checkout.replaceTool(tool, `${record(tool)}\n[[ -z '${fails}' || "$*" != ${fails || "''"} ]]`);
}

async function verify(args: string[], cluster?: string): Promise<{result: Result; called: Call[]}> {
  rmSync(calls, {force: true});
  // DOCKER_HOST is set, so verify.sh has no reason to ask Docker for it.
  const env = {PATH: `${checkout.tools}:${process.env.PATH}`, NORTHGATE_CLUSTER: cluster, NORTHGATE_IMAGES: undefined, DOCKER_HOST: 'unix:///nowhere'};
  const result = await checkout.run('verify.sh', args, env);
  const lines = existsSync(calls) ? readFileSync(calls, 'utf8').split('\n').filter((line) => line !== '') : [];
  return {result, called: lines.map((line) => {
    const [tool, isCluster, url, ...rest] = line.split('\x1f');
    return {tool, args: rest, cluster: isCluster, url};
  })};
}

/**
 * Every base image, by its complete name. `downloads.spec.ts` has the same names written by hand, and says that none is missing (E31).
 *
 * @param more a file with more of them. Only `verify.sh cluster` needs the one of the node
 */
function baseImages(...more: string[]): string[] {
  const source = join(checkout.path, 'prueba/src');
  const files = [...more, 'compose.yaml', 'extras/infra/Dockerfile', ...readdirSync(source).map((name) => join('prueba/src', name, 'Dockerfile'))];
  const texts = files.map((name) => join(checkout.path, name)).filter((file) => existsSync(file)).map((file) => readFileSync(file, 'utf8'));
  return [...new Set(texts.flatMap((text) => text.match(/(?<=^(?:FROM|\s*image:)\s.*?)[^\s=]+@sha256:[0-9a-f]{64}/gm) ?? []))];
}

const NODE = 'extras/deploy/overlays/local/kind.yaml';
const testsOf = (called: Call[]) => called.filter(({tool, args}) => tool === 'npx' && args.slice(0, 2).join(' ') === 'playwright test');

test('E28_AC3 verify.sh cluster only installs and calls Playwright once, for the tests with the tag, and starts no copy of the application', async () => {
  // Whatever a person has set before.
  for (const before of [undefined, '0']) {
    const {result, called} = await verify(['cluster'], before);
    expect(result.code, result.output).toBe(0);
    const tests = testsOf(called);
    expect(tests).toEqual([{tool: 'npx', args: expect.any(Array), cluster: '1', url: ''}]);
    const images = baseImages(NODE);
    expect(images).toContainEqual(expect.stringMatching(/^postgres:/));
    expect(images).toContainEqual(expect.stringMatching(/^kindest\/node:/));
    const names = called.map(({tool, args}) => [tool, ...args].join(' '));
    // All of them are here. First of all it asks for each one, in any order, and for nothing else of Docker.
    expect(names.slice(0, images.length).sort()).toEqual(images.map((image) => `docker image inspect ${image}`).sort());
    expect(names.slice(images.length, -1)).toEqual(['npm ci', 'npx playwright install chromium']);
    expect(called.at(-1)).toEqual(tests[0]);
  }
});

test('E28_AC3 verify.sh cluster fails when the installation, the browser or a test fails', async () => {
  for (const [tool, call] of [['npm', 'ci*'], ['npx', '*playwright?install*'], ['npx', 'playwright?test*']]) {
    answer(tool, call);
    const {result, called} = await verify(['cluster']);
    expect(result.code, `${tool} ${call}\n${result.output}`).not.toBe(0);
    expect(called.some((one) => one.tool === tool), result.output).toBe(true);
    answer(tool);
  }
  expect((await verify(['cluster'])).result.code).toBe(0);
});

test('E28_AC3 E31_AC3 verify.sh cluster ends before its installation when a base image cannot be downloaded in three tries', async () => {
  checkout.replaceTool('sleep', 'exit 0');
  // Neither here nor in the registry.
  answer('docker', '*@sha256:*');
  const {result, called} = await verify(['cluster']);
  expect(result.code, result.output).toBe(1);
  const [asked, ...tries] = called.map(({tool, args}) => ({tool, call: args[0], image: args.at(-1)}));
  expect(baseImages(NODE)).toContain(asked.image);
  expect(tries, 'three tries for the first one, and nothing after them').toEqual(Array(3).fill({tool: 'docker', call: 'pull', image: asked.image}));
  expect(result.output).toContain(asked.image);
  // With the images everything runs.
  answer('docker');
  expect((await verify(['cluster'])).result.code).toBe(0);
});

test('E28_AC3 the usage names cluster, and it is the only argument', async () => {
  for (const args of [['something'], ['cluster', 'backend'], ['cluster', '--list']]) {
    const {result, called} = await verify(args);
    expect(result.code, result.output).toBe(2);
    expect(result.output).toMatch(/usage.*\bcluster\b/i);
    expect(called).toEqual([]);
  }
});

test('E28_AC3 verify.sh without an argument runs all tests once with its copy, also with NORTHGATE_CLUSTER=1', async () => {
  for (const cluster of [undefined, '1']) {
    const {result, called} = await verify([], cluster);
    expect(result.code, result.output).toBe(0);
    expect(testsOf(called)).toEqual([{tool: 'npx', args: ['playwright', 'test'], cluster: cluster ?? '', url: expect.stringMatching(/^http:\/\/localhost:\d+$/)}]);
    expect(called.filter(({tool}) => tool === 'mvnw')).toHaveLength(2);
    // The node of a cluster is not for this run.
    expect(called.filter(({tool, args}) => tool === 'docker' && args[1] === 'inspect').map(({args}) => args.at(-1)).sort()).toEqual(baseImages().sort());
    // Before, the start, and after.
    expect(called.filter(({tool}) => tool === 'run.sh')).toHaveLength(3);
  }
});

type Listed = {name: string; project: string};
type Suite = {file: string; specs?: {title: string; tests: {projectName: string}[]}[]; suites?: Suite[]};

/** Every test that Playwright would run or skip with these options, in the checkout of this folder. */
async function listed(folder: string, options: string[], env: Record<string, string> = {}): Promise<Listed[]> {
  // The settings of this run are not for the other one.
  const others = Object.fromEntries(Object.entries(process.env).filter(([name]) => !/^(TEST_|PW|PLAYWRIGHT_|HARNESS_|BASE_URL$|NORTHGATE_)/.test(name)));
  const {code, stdout, output} = await execute(process.execPath, [join(E2E, 'node_modules/@playwright/test/cli.js'), 'test', ...options, '--list', '--reporter=json'],
    {cwd: folder, env: {...others, ...env}});
  expect(code, output).toBe(0);
  const read = ({file, specs = [], suites = []}: Suite): Listed[] => [
    ...specs.flatMap(({title, tests}) => tests.map(({projectName}) => ({name: `${file}: ${title}`, project: projectName}))),
    ...suites.flatMap(read),
  ];
  return (JSON.parse(stdout) as {suites: Suite[]}).suites.flatMap(read);
}

const sorted = (tests: Listed[]) => tests.map(({name}) => name.replace(SKIPPED, '')).sort();

/** A test that needs a cluster and that no job runs, or one that two jobs run. */
async function selectionProblems(folder: string, options: string[]): Promise<string[]> {
  const [all, chosen, running] = await Promise.all([
    // Some tests of the pages read the address when their file is loaded. The ones with a cluster have to do without it.
    listed(folder, [], {BASE_URL: 'http://localhost:1'}), listed(folder, options), listed(folder, options, {NORTHGATE_CLUSTER: '1'}),
  ]);
  const needed = sorted(all.filter(({name}) => name.endsWith(SKIPPED)));
  const [found, runs] = [sorted(chosen), sorted(running)];
  const twice = (names: string[]) => names.filter((name, index) => names.indexOf(name) !== index);
  return [
    ...(needed.length === 0 ? ['no test needs a cluster'] : []),
    ...needed.filter((name) => !found.includes(name)).map((name) => `no job runs ${name}`),
    ...needed.filter((name) => found.includes(name) && !runs.includes(name)).map((name) => `with the variable it is not selected: ${name}`),
    ...[...new Set([...found, ...runs])].filter((name) => !needed.includes(name)).map((name) => `verify runs it too: ${name}`),
    ...running.filter(({name}) => name.endsWith(SKIPPED)).map(({name}) => `it is skipped with the variable too: ${name}`),
    ...[...twice(needed), ...twice(runs)].map((name) => `it is there twice: ${name}`),
  ];
}

/** The options of the only call of Playwright that `verify.sh cluster` makes. */
async function optionsOfVerify(): Promise<string[]> {
  const {result, called} = await verify(['cluster']);
  expect(testsOf(called), result.output).toHaveLength(1);
  return testsOf(called)[0].args.slice(2);
}

test('E28_AC3 the options of verify.sh cluster select exactly the tests that verify skips, each one once', async () => {
  test.setTimeout(LIMIT);
  expect(await selectionProblems(E2E, await optionsOfVerify())).toEqual([]);
});

test('E28_AC3 a test without the tag, one in a file that is not in CLUSTERS, and one that runs in both jobs are found', async () => {
  test.setTimeout(LIMIT);
  const options = await optionsOfVerify();
  const e2e = join(checkout.path, 'prueba/tests/e2e');
  symlinkSync(join(E2E, 'node_modules'), join(e2e, 'node_modules'));
  const cluster = join(e2e, 'tests/kubernetes/cluster.spec.ts');
  appendFileSync(cluster, `
if (!HAS_CLUSTER) test.skip('without the tag${SKIPPED}', () => undefined);
test('with the tag and without a condition', {tag: '@cluster'}, () => undefined);
`);
  writeFileSync(join(e2e, 'tests/kubernetes/another-cluster.spec.ts'), `import {test} from '@playwright/test';
const [title, details] = ['in another file', {tag: '@cluster'}];
if (process.env.NORTHGATE_CLUSTER === '1') test(title, details, () => undefined);
else test.skip(title + '${SKIPPED}', details, () => undefined);
`);
  expect((await selectionProblems(e2e, options)).sort()).toEqual([
    'no job runs kubernetes/another-cluster.spec.ts: in another file',
    'no job runs kubernetes/cluster.spec.ts: without the tag',
    'verify runs it too: kubernetes/cluster.spec.ts: with the tag and without a condition',
  ]);
});
