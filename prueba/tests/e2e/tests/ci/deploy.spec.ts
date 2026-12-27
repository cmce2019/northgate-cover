import {createHash} from 'node:crypto';
import {mkdirSync, mkdtempSync, realpathSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {expect, test} from '@playwright/test';
import {parse} from 'yaml';
import {IMAGES_FILE, imagesFile, madeUp} from '../kubernetes/deployed';
import {DEPLOYED, FalseGitHub, forbiddenIn, Repository, type Call, type Deployed, type Outputs, type Tree} from './deploy';
import {readWorkflow, VERIFY} from './workflows';

/*
 * The steps of the job `deploy` as they are in `verify.yaml`, which write the version of production in `deployed/prod`, without GitHub. Each test
 * has a repository of its own. What only GitHub can show: its rights, and that a push with the token of a run starts no other one.
 */
const YAML_OF_IMAGES = `deploy/${IMAGES_FILE}`;
// 20 s on this Mac for some of them, and a slow machine with other work needs more.
test.describe.configure({timeout: 2 * 60_000});

/** What the files of a commit of `main` are. The third one changes only the code, so its folder `deploy/` is the one of the second. */
function files(version: 1 | 2 | 3): Tree {
  const deploy = Math.min(version, 2);
  return {
    '.github/workflows/verify.yaml': {text: 'name: verify\n'},
    'README.md': {text: `Version ${version}\n`},
    'prueba/deploy/not-this-one.yaml': {text: 'kind: Other\n'},
    'deploy/README.md': {text: `Deploy version ${deploy}\n`},
    'deploy/cluster.sh': {text: '#!/bin/bash\n', mode: '100755'},
    'deploy/base/kustomization.yaml': {text: `# Version ${deploy}\n`},
    ...(deploy === 1 ? {'deploy/base/only-in-version-one.yaml': {text: 'kind: Job\n'}} : {'deploy/base/new in two.yaml': {text: 'kind: Service\n'}}),
    'deploy/overlays/prod/kustomization.yaml': {text: 'components: [images]\n'},
    [YAML_OF_IMAGES]: {text: imagesFile(madeUp('example'))},
  };
}

const REGISTRY = 'ghcr.io/some-owner/northgate-cover';
/** What `publish` gives for this commit. Another build gives other digests. */
function outputsOf(commit: string, build = 'first build', registry = REGISTRY): Outputs {
  const output = (name: string) => `${registry}/${name}:release-${commit}@sha256:${createHash('sha256').update(`${name} ${commit} ${build}`).digest('hex')}`;
  return {api: output('api'), web: output('web'), keycloak: output('keycloak')};
}

/** The last call, which moves the branch or makes it. Every other one only prepares it. */
const isLast = ({method, path}: Call) => method === 'PATCH' || `${method} ${path}` === 'POST git/refs';
/** Beside "Roll back". A version whose commit is no longer in `release` would stop the next job again. */
const WAY_OUT = 'version of deployed/prod whose commit is still in release';
const writesOf = ({calls}: Deployed) => calls.filter(({method}) => method !== 'GET').map(({method, path}) => `${method} ${path}`);

/** Every failure says one of two things about the branch. The answer of a last call can get lost, so after one nothing is sure. */
function expectSaysWhatIsSure(result: Deployed): void {
  const sentences = ['did not change deployed/prod', 'may have changed deployed/prod'];
  expect(sentences.filter((one) => result.output.includes(one)), `what the message says about the branch\n${result.output}`)
    .toEqual([sentences[result.calls.some(isLast) ? 1 : 0]]);
}

/** Three tries in all, with 5 s after each one that another follows. */
function expectThreeTries(result: Deployed): void {
  const sent = result.calls.flatMap((call, index) => (isLast(call) ? [index + 1] : []));
  expect(result.code, result.output).not.toBe(0);
  expect(sent, `the last call is sent 3 times\n${result.output}`).toHaveLength(3);
  expect(sent[2], 'nothing comes after the third one').toBe(result.calls.length);
  const between = result.pauses.filter(({calls}) => calls < result.calls.length).map(({calls, time}) => ({calls, time: time.replace(/s$/, '')}));
  expect(between, 'the pauses, each one after how many calls').toEqual(sent.slice(0, 2).map((calls) => ({calls, time: '5'})));
}

/** The file of E09, "What is in deployed/prod". */
function fileOf(commit: string, outputs: Outputs, registry = REGISTRY): unknown {
  const image = (name: keyof Outputs) => ({
    name: `northgate-${name}`, newName: `${registry}/${name}`, newTag: `release-${commit}`, digest: outputs[name].split('@')[1],
  });
  return {apiVersion: 'kustomize.config.k8s.io/v1alpha1', kind: 'Component', images: [image('api'), image('keycloak'), image('web')]};
}

/** `main` with three commits, and `release` that got each one by a merge. */
class World {
  private readonly folder = realpathSync(mkdtempSync(join(tmpdir(), 'northgate-deploy-')));
  readonly repository = new Repository(this.folder);
  readonly releases: [string, string, string];
  private readonly github: FalseGitHub;
  readonly text = readWorkflow(VERIFY);

  constructor() {
    const tools = join(this.folder, 'github');
    mkdirSync(tools);
    this.github = new FalseGitHub(tools, this.repository.bare);
    // `release` begins with a commit of `main`, and then has commits of its own.
    const one = this.repository.commit('One', [], files(1));
    const two = this.repository.commit('Two', [one], files(2));
    const three = this.repository.commit('Three', [two], files(3));
    const second = this.repository.commit('Release two', [one, two], files(2));
    const third = this.repository.commit('Release three', [second, three], files(3));
    this.releases = [one, second, third];
    this.repository.move('refs/heads/main', three);
    this.repository.move('refs/heads/release', third);
    this.repository.move('refs/tags/v1.0.0', one);
    // It only starts with the same name.
    this.repository.move('refs/heads/deployed/prod-of-somebody', one);
  }

  get tip(): string | undefined {
    return this.repository.refs()[DEPLOYED];
  }

  /** The commits of the branch, the last one first. */
  history(): string[] {
    const commits: string[] = [];
    for (let commit = this.tip; commit !== undefined; [commit] = this.repository.parents(commit)) {
      commits.push(commit);
    }
    return commits;
  }

  /** Runs the job, and checks what is never allowed. A write of the test itself is only in `deployed/prod`. */
  async deploy(commit: string, outputs = outputsOf(commit), troubles: Parameters<FalseGitHub['deploy']>[3] = []): Promise<Deployed> {
    const {[DEPLOYED]: before, ...others} = this.repository.refs();
    const result = await this.github.deploy(this.text, commit, outputs, troubles);
    expect(forbiddenIn(result), result.output).toEqual([]);
    if (result.code !== 0) {
      expectSaysWhatIsSure(result);
    }
    const {[DEPLOYED]: _, ...now} = this.repository.refs();
    expect(now, 'main, release and every other branch and tag').toEqual(others);
    if (before !== undefined) {
      // An error is never taken as "there is no branch".
      const first = result.calls.filter(({method, path, body}) => `${method} ${path}` === 'POST git/commits' && [body.parents ?? []].flat().length === 0);
      expect(first, 'commits without a parent, although the branch exists').toEqual([]);
    }
    return result;
  }

  /** The tip is one new commit with exactly this version, after `parent`. */
  expectVersion(commit: string, parent: string | undefined, outputs = outputsOf(commit), registry = REGISTRY): void {
    expect(this.tip, 'the tip of deployed/prod').toBeDefined();
    const [tip, found] = [this.tip!, this.repository.files(this.tip!)];
    expect(this.repository.parents(tip), 'the parents').toEqual(parent === undefined ? [] : [parent]);
    expect(this.repository.message(tip)).toBe(`Deploy ${commit}`);
    this.expectFiles(tip, commit);
    const {images, ...rest} = parse(found[YAML_OF_IMAGES].text) as {images: {name: string}[]};
    expect({...rest, images: images.sort((one, other) => one.name.localeCompare(other.name))}).toEqual(fileOf(commit, outputs, registry));
  }

  /** The folder `deploy/` of the commit and nothing else. The file of the images is compared apart. */
  private expectFiles(tip: string, commit: string): void {
    const only = (tree: Tree) => Object.fromEntries(Object.entries(tree).map(([path, file]) => [path, path === YAML_OF_IMAGES ? {mode: file.mode} : file]));
    const wanted = Object.fromEntries(Object.entries(this.repository.files(commit)).filter(([path]) => path.startsWith('deploy/')));
    expect(only(this.repository.files(tip))).toEqual(only(wanted));
  }

  /** The job for this commit, which has to work. */
  async release(commit: string, outputs = outputsOf(commit)): Promise<string> {
    const before = this.tip;
    const result = await this.deploy(commit, outputs);
    expect(result.code, result.output).toBe(0);
    this.expectVersion(commit, before, outputs);
    return this.tip!;
  }

  /** What "Roll back" of deploy/README.md does. */
  rollBack(version: string): string {
    const commit = this.repository.commitTree(`Roll back to ${version}`, [this.tip!], `${version}^{tree}`);
    this.repository.move(DEPLOYED, commit);
    return commit;
  }

  /** Somebody writes in the branch by hand: this file is another one, or is no longer there. */
  byHand(path: string, text: string | undefined): string {
    const {[path]: _, ...others} = this.repository.files(this.tip!);
    const commit = this.repository.commit('By hand', [this.tip!], text === undefined ? others : {...others, [path]: {text}});
    this.repository.move(DEPLOYED, commit);
    return commit;
  }

  delete(): void {
    this.repository.delete();
  }
}

let world: World;
test.beforeEach(() => {
  world = new World();
});
test.afterEach(() => world.delete());

test('E28_AC1 the first release makes the branch: only the folder deploy/ of its commit, with its three images', async () => {
  const [one] = world.releases;
  await world.release(one);
  expect(world.repository.parents(world.tip!)).toEqual([]);
});

test('E28_AC1 the next release is one commit more, without the files that it no longer has, also when only the code changed', async () => {
  const [one, two, three] = world.releases;
  const first = await world.release(one);
  expect(Object.keys(world.repository.files(first))).toContain('deploy/base/only-in-version-one.yaml');
  const second = await world.release(two);
  expect(Object.keys(world.repository.files(second))).not.toContain('deploy/base/only-in-version-one.yaml');
  expect(await world.release(three)).not.toBe(second);
});

test('E28_AC1 the address of the registry can have a port', async () => {
  const [one, two] = world.releases;
  const registry = '127.0.0.1:5000/some-owner/northgate-cover';
  // The second one also has to read it in the branch.
  for (const commit of [one, two]) {
    const before = world.tip;
    const outputs = outputsOf(commit, 'first build', registry);
    const result = await world.deploy(commit, outputs);
    expect(result.code, result.output).toBe(0);
    world.expectVersion(commit, before, outputs, registry);
  }
});

test('E28_AC1 of two releases the older one ends last, or at the same moment: the later version stays, and the job says so', async () => {
  const [one, two, three] = world.releases;
  const start = await world.release(one);
  const later = await world.release(three);
  const older = await world.deploy(two);
  expect(older.code, older.output).toBe(0);
  expect(older.output + older.summary).toContain(three.slice(0, 7));
  expect(world.tip).toBe(later);

  // The older job has read the branch already when the later one writes.
  world.repository.move(DEPLOYED, start);
  const together = await world.deploy(two, undefined, [{method: 'PATCH', what: 'move', ref: DEPLOYED, commit: [later]}]);
  expect(together.code, together.output).toBe(0);
  expect(world.tip).toBe(later);

  // The other way round both are there, one after the other.
  world.repository.move(DEPLOYED, start);
  const middle = await world.release(two);
  world.repository.move(DEPLOYED, start);
  const last = await world.deploy(three, undefined, [{method: 'PATCH', what: 'move', ref: DEPLOYED, commit: [middle]}]);
  expect(last.code, last.output).toBe(0);
  world.expectVersion(three, middle);
});

test('E28_AC1 the first two releases at the same moment: the branch that the older one made stays in the history', async () => {
  const [one, two] = world.releases;
  const first = await world.release(one);
  world.repository.move(DEPLOYED, undefined);
  const result = await world.deploy(two, undefined, [{method: 'POST', path: '^git/refs$', what: 'move', ref: DEPLOYED, commit: [first]}]);
  expect(result.code, result.output).toBe(0);
  world.expectVersion(two, first);

  // The other way round the older one finds the later version, and leaves it.
  world.repository.move(DEPLOYED, undefined);
  const later = await world.release(two);
  world.repository.move(DEPLOYED, undefined);
  const older = await world.deploy(one, undefined, [{method: 'POST', path: '^git/refs$', what: 'move', ref: DEPLOYED, commit: [later]}]);
  expect(older.code, older.output).toBe(0);
  expect(older.output + older.summary).toContain(two.slice(0, 7));
  expect(world.tip).toBe(later);
});

test('E28_AC1 when somebody else writes while the job works it starts again on top of that, and gives up after the third try', async () => {
  const [one, two] = world.releases;
  const start = await world.release(one);
  const others: string[] = [];
  for (let number = 1; number <= 6; number++) {
    others.push(world.repository.commitTree(`Of somebody else ${number}`, [others.at(-1) ?? start], `${start}^{tree}`));
  }

  const twice = await world.deploy(two, undefined, [{method: 'PATCH', last: 2, what: 'move', ref: DEPLOYED, commit: others}]);
  expect(twice.code, twice.output).toBe(0);
  world.expectVersion(two, others[1]);

  world.repository.move(DEPLOYED, start);
  const always = await world.deploy(two, undefined, [{method: 'PATCH', last: null, what: 'move', ref: DEPLOYED, commit: others}]);
  expectThreeTries(always);
  expect(always.calls.filter(({method}) => method === 'PATCH')).toHaveLength(3);
  expect(world.tip, 'the last commit of somebody else').toBe(others[2]);
});

test('E28_AC1 when GitHub refuses three times to move or to make the branch the job fails and nothing changes', async () => {
  const [one, two] = world.releases;
  test.setTimeout(3 * 60_000);
  const refusals = [
    {status: 403, message: 'Resource not accessible by integration'}, {status: 422, message: 'Repository rule violations found'},
  ];
  for (const refusal of refusals) {
    const first = await world.deploy(one, undefined, [{method: 'POST', path: '^git/refs$', last: null, what: 'refuse', ...refusal}]);
    expectThreeTries(first);
    expect(world.tip).toBeUndefined();
  }
  const start = await world.release(one);
  for (const refusal of refusals) {
    const next = await world.deploy(two, undefined, [{method: 'PATCH', last: null, what: 'refuse', ...refusal}]);
    expectThreeTries(next);
    expect(world.tip).toBe(start);
  }
  // Nothing of those tries stays in the way.
  await world.release(two);
});

test('E28_AC1 after a last call, also a refused one, an error in the next try says that the branch may have changed, and before it that it did not', async () => {
  test.setTimeout(3 * 60_000);
  const [one, two] = world.releases;
  for (const [commit, start] of [[one, undefined], [two, await world.release(one)]] as const) {
    world.repository.move(DEPLOYED, start);
    const {calls} = await world.deploy(commit);
    // Before the last call, and then each call of the second try.
    for (let nth = calls.length - 1; nth < calls.length * 2; nth++) {
      world.repository.move(DEPLOYED, start);
      const failed = await world.deploy(commit, undefined, [
        {nth: calls.length, what: 'refuse', status: 422, message: 'Update is not a fast forward'}, {nth, last: null, what: 'network'},
      ]);
      expect(failed.code, `call ${nth} of the job\n${failed.output}`).not.toBe(0);
      expect(failed.calls.filter(isLast)).toHaveLength(nth < calls.length ? 0 : 1);
      expect(failed.output).toContain(nth < calls.length ? 'did not change deployed/prod' : 'may have changed deployed/prod');
      expect(world.tip).toBe(start);
    }
  }
});

test('E28_AC1 the release after a rollback brings its own version, on top of the rollback', async () => {
  const [one, two, three] = world.releases;
  const first = await world.release(one);
  await world.release(two);
  const back = world.rollBack(first);
  await world.release(three);
  expect(world.repository.parents(world.tip!)).toEqual([back]);
});

test('E28_AC1 after a rollback the run that was taken back brings its version again when a person repeats it', async () => {
  const [one, two] = world.releases;
  const first = await world.release(one);
  await world.release(two);
  const back = world.rollBack(first);
  await world.release(two);
  expect(world.repository.parents(world.tip!)).toEqual([back]);
});

test('E28_AC1 the next release replaces a digest and another file that somebody changed by hand, and the history shows the change', async () => {
  const [one, two] = world.releases;
  await world.release(one);
  const [right, other] = [outputsOf(one).api.split('@')[1], `sha256:${'0'.repeat(64)}`];
  const text = world.repository.files(world.tip!)[YAML_OF_IMAGES].text;
  expect(text).toContain(right);
  world.byHand(YAML_OF_IMAGES, text.replace(right, other));
  const changed = world.byHand('deploy/base/by-hand.yaml', 'kind: Other\n');
  await world.release(two);
  expect(world.history()).toContain(changed);
});

test('E28_AC1 the same run started again leaves its version, and with other digests the new ones', async () => {
  const [one, two] = world.releases;
  await world.release(one);
  const before = await world.release(two);
  const again = await world.deploy(two);
  expect(again.code, again.output).toBe(0);
  expect(world.repository.files(world.tip!)).toEqual(world.repository.files(before));
  expect([before, world.repository.parents(world.tip!)[0]], 'nothing of the history is lost').toContain(before);
  // "Re-run all jobs" builds and publishes again.
  await world.release(two, outputsOf(two, 'second build'));
});

test('E28_AC1 when release was moved to a commit that does not come after the version that runs, the job fails and names both', async () => {
  const [one, two] = world.releases;
  await world.release(one);
  const runs = await world.release(two);
  const moved = world.repository.commit('Moved', [one], files(3));
  const result = await world.deploy(moved);
  expect(result.code, result.output).not.toBe(0);
  const said = result.output + result.summary;
  expect(said).toContain(two.slice(0, 7));
  expect(said).toContain(moved.slice(0, 7));
  expect(said).toMatch(/roll back/i);
  expect(said).toContain(WAY_OUT);
  expect(writesOf(result)).toEqual([]);
  expect(world.tip).toBe(runs);

  // The way out: a version that is still in `release`, and the same job again.
  world.rollBack(world.repository.parents(runs)[0]);
  await world.release(moved);
});

/** What somebody can leave in the file of the images, and the tags that the message then has. */
function filesByHand(one: string, two: string): [name: string, text: string | undefined, tags: string[]][] {
  const [api, keycloak, web] = ['api', 'keycloak', 'web'];
  const file = (...images: [name: string, tag: string][]) => `apiVersion: kustomize.config.k8s.io/v1alpha1\nkind: Component\nimages:\n${images.map(([name, tag]) =>
    `  - name: northgate-${name}\n    newName: ${REGISTRY}/${name}\n    newTag: ${tag}\n    digest: sha256:${'1'.repeat(64)}\n`).join('')}`;
  const all = (tag: string) => file([api, tag], [keycloak, tag], [web, tag]);
  const right = `release-${one}`;
  return [
    ['the tags of two commits', file([api, right], [keycloak, right], [web, `release-${two}`]), [right, `release-${two}`]],
    ['no commit in the tag', all('release-1'), ['release-1']],
    ['the tags of main', all(`main-${one}`), [`main-${one}`]],
    ['an empty file', '', []],
    ['two right tags and latest', file([api, right], [keycloak, right], [web, 'latest']), [right, 'latest']],
    ['only two images', file([api, right], [keycloak, right]), [right]],
    ['four images', file([api, right], [keycloak, right], [web, right], ['other', right]), [right]],
    ['one character more', all(`${right}0`), [`${right}0`]],
    ['one character less', all(right.slice(0, -1)), [right.slice(0, -1)]],
  ];
}

test('E28_AC1 a file of images without a readable commit stops the job before it writes, with the tags and the way out, until somebody rolls back', async () => {
  const [one, two] = world.releases;
  const first = await world.release(one);
  for (const [name, text, tags] of filesByHand(one, two)) {
    const changed = world.byHand(YAML_OF_IMAGES, text);
    // The next release, and the job of the version from before again.
    for (const commit of [two, one]) {
      const result = await world.deploy(commit);
      const said = result.output + result.summary;
      expect.soft(result.code, `${name}\n${result.output}`).not.toBe(0);
      expect.soft(writesOf(result), name).toEqual([]);
      expect.soft(world.tip, name).toBe(changed);
      expect.soft(said, name).toMatch(/roll back/i);
      expect.soft(said, name).toContain(WAY_OUT);
      expect.soft(said, name).toContain('deploy/README.md');
      const words = said.split(/[^\w-]+/);
      expect.soft(tags.filter((tag) => !words.includes(tag)), `${name}: tags that are not in the message\n${said}`).toEqual([]);
      world.repository.move(DEPLOYED, changed);
    }
    world.rollBack(first);
  }
  await world.release(two);
});

test('E28_AC1 without the file of images, or with a commit that GitHub does not have, the job says Not Found and writes nothing', async () => {
  const [one, two] = world.releases;
  const first = await world.release(one);
  const text = world.repository.files(first)[YAML_OF_IMAGES].text;
  for (const [name, changed] of [['no file', undefined], ['a commit that does not exist', text.replaceAll(one, 'a'.repeat(40))]] as const) {
    const tip = world.byHand(YAML_OF_IMAGES, changed);
    const result = await world.deploy(two);
    expect(result.code, `${name}\n${result.output}`).not.toBe(0);
    expect(result.output, name).toContain('Not Found');
    expect(result.output, name).toMatch(/roll back/i);
    expect(result.output, name).toContain(WAY_OUT);
    expect(writesOf(result), name).toEqual([]);
    expect(world.tip, name).toBe(tip);
    world.rollBack(first);
  }
  await world.release(two);
});

for (const [state, isNew] of [['the branch does not exist', true], ['the branch has a version', false]] as const) {
  test(`E28_AC1 an error in any call leaves no part of a version, and the same job again finishes: ${state}`, async () => {
    test.setTimeout(4 * 60_000);
    const [one, two] = world.releases;
    const commit = isNew ? one : two;
    const start = isNew ? undefined : await world.release(one);
    const {calls} = await world.deploy(commit);
    const {length} = calls;
    expect(calls.map(isLast), 'only the last call names the version').toEqual(calls.map((_, index) => index === length - 1));
    world.expectVersion(commit, start);
    const right = world.repository.files(world.tip!);
    expect(length).toBeGreaterThanOrEqual(isNew ? 4 : 5);

    for (let nth = 1; nth <= length; nth++) {
      for (const {name, isLost, says, ...trouble} of [
        // GitHub did this call and nothing after it, as when the job is cancelled at that moment.
        {name: 'nothing works after it', isLost: true, what: 'lost', last: null, says: 'connection reset by peer'},
        // Only this call. An error of the last one is a try, any other one ends the job.
        {name: 'the network', isLost: false, what: 'network', says: 'error connecting to api.github.com'},
        // Its body comes on the standard output, as every answer.
        {name: 'an error of GitHub', isLost: false, what: 'refuse', status: 503, message: 'No server is currently available', says: 'No server is currently available'},
      ] as const) {
        const where = `call ${nth} of ${length}: ${name}`;
        world.repository.move(DEPLOYED, start);
        const failed = await world.deploy(commit, undefined, [{nth, ...trouble}]);
        if (isLost) {
          expect(failed.code, `${where}\n${failed.output}`).not.toBe(0);
        }
        if (nth < length) {
          expect(failed.code, `${where}\n${failed.output}`).not.toBe(0);
          expect(failed.calls, `${where}: nothing comes after it`).toHaveLength(nth);
          expect(failed.output, `${where}: the message of gh`).toContain(says);
        } else if (!isLost) {
          expect(failed.code, `${where}\n${failed.output}`).toBe(0);
        }
        const isWritten = world.tip !== start;
        if (isWritten) {
          world.expectVersion(commit, start);
        }
        if (failed.code !== 0) {
          const again = await world.deploy(commit);
          expect(again.code, `${where}, again\n${again.output}`).toBe(0);
        }
        expect(world.repository.files(world.tip!), where).toEqual(right);
        const history = world.history();
        // Twice only when the version was already there.
        expect(history.length, where).toBeLessThanOrEqual((isNew ? 1 : 2) + (isLost && isWritten ? 1 : 0));
        expect(isNew || history.includes(start!), `${where}: the version from before is in the history`).toBe(true);
      }
    }
  });
}

test('E28_AC1 a job that is stopped with INT or TERM during compare or PATCH fails, calls nothing more, and says what is sure about the branch', async () => {
  const [one, two] = world.releases;
  const start = await world.release(one);
  for (const signal of ['SIGINT', 'SIGTERM'] as const) {
    for (const [method, path, sentence] of [
      ['GET', '^compare/', 'did not change deployed/prod'], ['PATCH', '^git/refs/', 'may have changed deployed/prod'],
    ] as const) {
      const where = `${signal} during ${method} ${path}`;
      world.repository.move(DEPLOYED, start);
      const stopped = await world.deploy(two, undefined, [{method, path, what: 'signal', signal}]);
      expect.soft(stopped.code, `${where}\n${stopped.output}`).not.toBe(0);
      expect.soft(stopped.output, where).toContain(sentence);
      const last = stopped.calls.at(-1)!;
      expect.soft(last.method, `${where}: the last call`).toBe(method);
      expect.soft(last.path, `${where}: the last call`).toMatch(new RegExp(path));
      expect.soft(stopped.calls.filter((call) => call.method === method && new RegExp(path).test(call.path)), where).toHaveLength(1);
      // The same job again finishes, whatever the stopped one left.
      await world.release(two);
    }
  }
});

test('E28_AC1 without the three images of this commit, each one under its own name and with a digest, the job names the wrong one and fails before its first call', async () => {
  const [one, two] = world.releases;
  const start = await world.release(one);
  const right = outputsOf(two);
  const digest = right.web.split('@')[1];
  const wrong: [string, string][] = [
    ['empty, as after a publish that did not end', ''],
    ['no digest', right.web.split('@')[0]],
    ['an empty digest', `${right.web.split('@')[0]}@`],
    ['sha256 without a value', `${right.web.split('@')[0]}@sha256:`],
    ['one character less', right.web.slice(0, -1)],
    ['one character more', `${right.web}0`],
    ['capital letters', right.web.replace(digest, `sha256:${'A'.repeat(64)}`)],
    ['another algorithm', right.web.replace('sha256:', 'sha512:')],
    ['no tag', right.web.replace(`:release-${two}`, '')],
    ['the image of another commit', outputsOf(one).web],
    ['the image of main', right.web.replace('release-', 'main-')],
    ['a second line', `${right.web}\n    more: text`],
    ['a line before it', `more: text\n${right.web}`],
    ['a space before it', ` ${right.web}`],
    ['no name of an image', right.web.slice(right.web.indexOf(':release-'))],
    ['the image of api', right.api],
    ['a name that only ends like it', right.web.replace('/web:', '/other-web:')],
    ['a folder below it', right.web.replace('/web:', '/web/more:')],
  ];
  const cases: [name: string, outputs: Outputs, named: RegExp][] = [
    ...wrong.map(([name, web]): [string, Outputs, RegExp] => [name, {...right, web}, /\bweb\b/i]),
    ['the first one is empty', {...right, api: ''}, /\bapi\b/i],
    ['the last one is empty', {...right, keycloak: ''}, /\bkeycloak\b/i],
    ['api and web exchanged', {...right, api: right.web, web: right.api}, /\b(api|web)\b/i],
    ['all are empty', {api: '', web: '', keycloak: ''}, /\b(api|web|keycloak)\b/i],
  ];
  for (const [name, outputs, named] of cases) {
    const result = await world.deploy(two, outputs);
    expect.soft(result.code, `${name}\n${result.output}`).not.toBe(0);
    expect.soft(result.calls.map(({method, path}) => `${method} ${path}`), name).toEqual([]);
    // The value of an output can have its name too, and does not say which one is wrong.
    const said = Object.values(outputs).reduce((text, value) => text.replaceAll(value, ''), result.output + result.summary);
    expect.soft(said, name).toMatch(named);
    expect.soft(world.tip, name).toBe(start);
    world.repository.move(DEPLOYED, start);
  }
  // The same with the right ones works.
  await world.release(two);
});
