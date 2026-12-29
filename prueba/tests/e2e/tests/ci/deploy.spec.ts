import {createHash} from 'node:crypto';
import {mkdirSync, mkdtempSync, realpathSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {expect, test} from '@playwright/test';
import {parse} from 'yaml';
import {imagesFile, type Image} from '../kubernetes/deployed';
import {
  ENVIRONMENTS, FalseGitHub, forbiddenIn, inCommit, otherThan, Repository, type Call, type Deployed, type Environment, type Outputs, type Tree,
} from './deploy';
import {readWorkflow, VERIFY} from './workflows';

/*
 * The steps of the job `deploy` as they are in `verify.yaml`, which write the version of `main` in `deployed/dev` and the one of `release` in
 * `deployed/prod`, without GitHub. Each test has a repository of its own, where the other environment has a version too. What only GitHub can show:
 * its rights, and that a push with the token of a run starts no other one.
 */
// 20 s on this Mac for some of them, and a slow machine with other work needs more.
test.describe.configure({timeout: 2 * 60_000});

/** The file of images in `main`: an example that does not exist. */
function example(environment: Environment): string {
  const image = (part: string): Image => (
    {newName: `ghcr.io/owner/repository/${part}`, newTag: `${ENVIRONMENTS[environment].source}-${'0'.repeat(40)}`, digest: `sha256:${'0'.repeat(64)}`});
  return imagesFile({'northgate-api': image('api'), 'northgate-keycloak': image('keycloak'), 'northgate-web': image('web')});
}

/** What the files of a commit of `main` are. The third one changes only the code, so its folder `extras/deploy/` is the one of the second. */
function files(version: 1 | 2 | 3): Tree {
  const deploy = Math.min(version, 2);
  return {
    '.github/workflows/verify.yaml': {text: 'name: verify\n'},
    'README.md': {text: `Version ${version}\n`},
    'prueba/deploy/not-this-one.yaml': {text: 'kind: Other\n'},
    'extras/docs/not-this-one.md': {text: 'Text\n'},
    'extras/infra/not-this-one.tf': {text: '# None\n'},
    'extras/deploy/README.md': {text: `Deploy version ${deploy}\n`},
    'extras/deploy/cluster.sh': {text: '#!/bin/bash\n', mode: '100755'},
    'extras/deploy/base/kustomization.yaml': {text: `# Version ${deploy}\n`},
    ...(deploy === 1 ? {'extras/deploy/base/only-in-version-one.yaml': {text: 'kind: Job\n'}} : {'extras/deploy/base/new in two.yaml': {text: 'kind: Service\n'}}),
    'extras/deploy/overlays/dev/kustomization.yaml': {text: 'components: [images] # dev\n'},
    'extras/deploy/overlays/prod/kustomization.yaml': {text: 'components: [images] # prod\n'},
    [inCommit(ENVIRONMENTS.dev.images)]: {text: example('dev')},
    [inCommit(ENVIRONMENTS.prod.images)]: {text: example('prod')},
  };
}

/** What a branch `deployed/*` gets of these files: the folder `extras/deploy/`, as `deploy/`. */
const folderOf = (tree: Tree): Tree => Object.fromEntries(Object.entries(tree).filter(([path]) => path.startsWith('extras/deploy/'))
  .map(([path, file]) => [path.replace('extras/', ''), file]));

const REGISTRY = 'ghcr.io/some-owner/northgate-cover';
/** What `publish` gives for this commit of `main` or `release`. Another build gives other digests. */
function publishedFrom(source: string, commit: string, build = 'first build', registry = REGISTRY): Outputs {
  const output = (name: string) =>
    `${registry}/${name}:${source}-${commit}@sha256:${createHash('sha256').update(`${name} ${source} ${commit} ${build}`).digest('hex')}`;
  return {api: output('api'), web: output('web'), keycloak: output('keycloak')};
}

/** The last call, which moves the branch or makes it. Every other one only prepares it. */
const isLast = ({method, path}: Call) => method === 'PATCH' || `${method} ${path}` === 'POST git/refs';
const writesOf = ({calls}: Deployed) => calls.filter(({method}) => method !== 'GET').map(({method, path}) => `${method} ${path}`);

/** Every failure says one of two things about the branch. The answer of a last call can get lost, so after one nothing is sure. */
function expectSaysWhatIsSure(result: Deployed): void {
  const sentences = ['did not change', 'may have changed'].map((what) => `${what} ${ENVIRONMENTS[result.environment].branch}`);
  expect(sentences.filter((one) => result.output.includes(one)), `what the message says about the branch\n${result.output}`)
    .toEqual([sentences[result.calls.some(isLast) ? 1 : 0]]);
}

/** Each sentence with "Roll back" names both branches of this run. A version whose commit is no longer in the second one would stop the next job again. */
function expectWayOut(said: string, name = ''): void {
  const {branch, source} = ENVIRONMENTS[world.environment];
  const sentences = said.split(/[.?!:]\s|\n/).filter((sentence) => /roll back/i.test(sentence));
  expect.soft(sentences, `${name}: a sentence with "Roll back"\n${said}`).not.toEqual([]);
  for (const sentence of sentences) {
    expect.soft(sentence, name).toContain(`version of ${branch} whose commit is still in ${source}`);
  }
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
function fileOf(source: string, commit: string, outputs: Outputs, registry = REGISTRY): unknown {
  const image = (name: keyof Outputs) => ({
    name: `northgate-${name}`, newName: `${registry}/${name}`, newTag: `${source}-${commit}`, digest: outputs[name].split('@')[1],
  });
  return {apiVersion: 'kustomize.config.k8s.io/v1alpha1', kind: 'Component', images: [image('api'), image('keycloak'), image('web')]};
}

/** `main` with three commits, and `release` that got each one by a merge. A version of this environment is a commit of its branch. */
class World {
  private readonly folder = realpathSync(mkdtempSync(join(tmpdir(), 'northgate-deploy-')));
  readonly repository = new Repository(this.folder);
  readonly releases: [string, string, string];
  private readonly github: FalseGitHub;
  readonly text = readWorkflow(VERIFY);
  /** `main` or `release`, the one of this environment and the one of the other. */
  readonly source: string;
  readonly otherSource: string;
  readonly ref: string;
  /** The file of images of this environment. */
  readonly images: string;

  constructor(readonly environment: Environment) {
    const [own, other] = [ENVIRONMENTS[environment], ENVIRONMENTS[otherThan(environment)]];
    [this.source, this.otherSource, this.images, this.ref] = [own.source, other.source, own.images, `refs/heads/${own.branch}`];
    const tools = join(this.folder, 'github');
    mkdirSync(tools);
    this.github = new FalseGitHub(tools, this.repository.bare);
    // `release` begins with a commit of `main`, and then has commits of its own.
    const one = this.repository.commit('One', [], files(1));
    const two = this.repository.commit('Two', [one], files(2));
    const three = this.repository.commit('Three', [two], files(3));
    const second = this.repository.commit('Release two', [one, two], files(2));
    const third = this.repository.commit('Release three', [second, three], files(3));
    this.releases = environment === 'dev' ? [one, two, three] : [one, second, third];
    this.repository.move('refs/heads/main', three);
    this.repository.move('refs/heads/release', third);
    this.repository.move('refs/tags/v1.0.0', one);
    // It only starts with the same name.
    this.repository.move(`${this.ref}-of-somebody`, one);
    // The other environment has a version, which is never the one before a version of this one.
    const {[other.images]: _, ...deploy} = folderOf(files(1));
    const ofOther = this.repository.commit(`Deploy ${one}`, [], {...deploy, [other.images]: {text: deploy[own.images].text.replaceAll(own.source, other.source)}});
    this.repository.move(`refs/heads/${other.branch}`, ofOther);
  }

  get tip(): string | undefined {
    return this.repository.refs()[this.ref];
  }

  /** The commits of the branch, the last one first. */
  history(): string[] {
    const commits: string[] = [];
    for (let commit = this.tip; commit !== undefined; [commit] = this.repository.parents(commit)) {
      commits.push(commit);
    }
    return commits;
  }

  /** Runs the job, and checks what is never allowed. A write of the test itself is only in the branch of this environment. */
  async deploy(commit: string, outputs = outputsOf(commit), troubles: Parameters<FalseGitHub['deploy']>[3] = []): Promise<Deployed> {
    const {[this.ref]: before, ...others} = this.repository.refs();
    const result = await this.github.deploy(this.text, commit, outputs, troubles, this.environment);
    expect(forbiddenIn(result), result.output).toEqual([]);
    if (result.code !== 0) {
      expectSaysWhatIsSure(result);
    }
    const {[this.ref]: _, ...now} = this.repository.refs();
    expect(now, 'main, release, the branch of the other environment and every other branch and tag').toEqual(others);
    if (before !== undefined) {
      // An error is never taken as "there is no branch".
      const first = result.calls.filter(({method, path, body}) => `${method} ${path}` === 'POST git/commits' && [body.parents ?? []].flat().length === 0);
      expect(first, 'commits without a parent, although the branch exists').toEqual([]);
    }
    return result;
  }

  /** The job of a run with another `ref`, once with the images of each environment. */
  async deployAs(run: {ref: string; ref_name: string}, commit: string): Promise<Deployed[]> {
    const results: Deployed[] = [];
    for (const source of [this.source, this.otherSource]) {
      results.push(await this.github.deploy(this.text, commit, publishedFrom(source, commit), [], this.environment, run));
    }
    return results;
  }

  /** The job of an environment with a `gh` of its own, so two can work at once in the same repository. */
  beside(environment: Environment, commit: string): Promise<Deployed> {
    const tools = join(this.folder, `github-${environment}`);
    mkdirSync(tools);
    const outputs = publishedFrom(ENVIRONMENTS[environment].source, commit);
    return new FalseGitHub(tools, this.repository.bare).deploy(this.text, commit, outputs, [], environment);
  }

  /** The tip is one new commit with exactly this version, after `parent`. */
  expectVersion(commit: string, parent: string | undefined, outputs = outputsOf(commit), registry = REGISTRY): void {
    expect(this.tip, `the tip of ${this.ref}`).toBeDefined();
    const [tip, found] = [this.tip!, this.repository.files(this.tip!)];
    expect(this.repository.parents(tip), 'the parents').toEqual(parent === undefined ? [] : [parent]);
    expect(this.repository.message(tip)).toBe(`Deploy ${commit}`);
    this.expectFiles(tip, commit);
    const {images, ...rest} = parse(found[this.images].text) as {images: {name: string}[]};
    expect({...rest, images: images.sort((one, other) => one.name.localeCompare(other.name))}).toEqual(fileOf(this.source, commit, outputs, registry));
  }

  /** The folder `extras/deploy/` of the commit as `deploy/`, and nothing else. The file of the images is compared apart. */
  private expectFiles(tip: string, commit: string): void {
    const only = (tree: Tree) => Object.fromEntries(Object.entries(tree).map(([path, file]) => [path, path === this.images ? {mode: file.mode} : file]));
    const wanted = folderOf(this.repository.files(commit));
    expect(Object.keys(wanted), 'files of extras/deploy/ in the commit').toContain(this.images);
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

  /** What "Roll back" of extras/deploy/README.md does. */
  rollBack(version: string): string {
    const commit = this.repository.commitTree(`Roll back to ${version}`, [this.tip!], `${version}^{tree}`);
    this.repository.move(this.ref, commit);
    return commit;
  }

  /** Somebody writes in the branch by hand: this file is another one, or is no longer there. */
  byHand(path: string, text: string | undefined): string {
    const {[path]: _, ...others} = this.repository.files(this.tip!);
    const commit = this.repository.commit('By hand', [this.tip!], text === undefined ? others : {...others, [path]: {text}});
    this.repository.move(this.ref, commit);
    return commit;
  }

  delete(): void {
    this.repository.delete();
  }
}

let world: World;
test.afterEach(() => world.delete());

const outputsOf = (commit: string, build?: string, registry?: string): Outputs => publishedFrom(world.source, commit, build, registry);

/** The same rules hold for both branches. In these tests a release is a commit of `main` for development, and of `release` for production. */
function forBoth(title: string, body: () => Promise<void>): void {
  for (const [environment, criterion] of [['prod', 'E28_AC1'], ['dev', 'E22_AC2']] as const) {
    test(`${criterion} ${environment}: ${title}`, async () => {
      world = new World(environment);
      await body();
    });
  }
}

forBoth('the first release makes the branch: only the folder extras/deploy/ of its commit, with its three images', async () => {
  const [one] = world.releases;
  await world.release(one);
  expect(world.repository.parents(world.tip!)).toEqual([]);
});

forBoth('the next release is one commit more, without the files that it no longer has, also when only the code changed', async () => {
  const [one, two, three] = world.releases;
  const first = await world.release(one);
  expect(Object.keys(world.repository.files(first))).toContain('deploy/base/only-in-version-one.yaml');
  const second = await world.release(two);
  expect(Object.keys(world.repository.files(second))).not.toContain('deploy/base/only-in-version-one.yaml');
  expect(await world.release(three)).not.toBe(second);
});

forBoth('the address of the registry can have a port', async () => {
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

forBoth('of two releases the older one ends last, or at the same moment: the later version stays, and the job says so', async () => {
  const [one, two, three] = world.releases;
  const start = await world.release(one);
  const later = await world.release(three);
  const older = await world.deploy(two);
  expect(older.code, older.output).toBe(0);
  expect(older.output + older.summary).toContain(three.slice(0, 7));
  expect(world.tip).toBe(later);

  // The older job has read the branch already when the later one writes.
  world.repository.move(world.ref, start);
  const together = await world.deploy(two, undefined, [{method: 'PATCH', what: 'move', ref: world.ref, commit: [later]}]);
  expect(together.code, together.output).toBe(0);
  expect(world.tip).toBe(later);

  // The other way round both are there, one after the other.
  world.repository.move(world.ref, start);
  const middle = await world.release(two);
  world.repository.move(world.ref, start);
  const last = await world.deploy(three, undefined, [{method: 'PATCH', what: 'move', ref: world.ref, commit: [middle]}]);
  expect(last.code, last.output).toBe(0);
  world.expectVersion(three, middle);
});

forBoth('the first two releases at the same moment: the branch that the older one made stays in the history', async () => {
  const [one, two] = world.releases;
  const first = await world.release(one);
  world.repository.move(world.ref, undefined);
  const result = await world.deploy(two, undefined, [{method: 'POST', path: '^git/refs$', what: 'move', ref: world.ref, commit: [first]}]);
  expect(result.code, result.output).toBe(0);
  world.expectVersion(two, first);

  // The other way round the older one finds the later version, and leaves it.
  world.repository.move(world.ref, undefined);
  const later = await world.release(two);
  world.repository.move(world.ref, undefined);
  const older = await world.deploy(one, undefined, [{method: 'POST', path: '^git/refs$', what: 'move', ref: world.ref, commit: [later]}]);
  expect(older.code, older.output).toBe(0);
  expect(older.output + older.summary).toContain(two.slice(0, 7));
  expect(world.tip).toBe(later);
});

forBoth('when somebody else writes while the job works it starts again on top of that, and gives up after the third try', async () => {
  const [one, two] = world.releases;
  const start = await world.release(one);
  const others: string[] = [];
  for (let number = 1; number <= 6; number++) {
    others.push(world.repository.commitTree(`Of somebody else ${number}`, [others.at(-1) ?? start], `${start}^{tree}`));
  }

  const twice = await world.deploy(two, undefined, [{method: 'PATCH', last: 2, what: 'move', ref: world.ref, commit: others}]);
  expect(twice.code, twice.output).toBe(0);
  world.expectVersion(two, others[1]);

  world.repository.move(world.ref, start);
  const always = await world.deploy(two, undefined, [{method: 'PATCH', last: null, what: 'move', ref: world.ref, commit: others}]);
  expectThreeTries(always);
  expect(always.calls.filter(({method}) => method === 'PATCH')).toHaveLength(3);
  expect(world.tip, 'the last commit of somebody else').toBe(others[2]);
});

forBoth('when GitHub refuses three times to move or to make the branch the job fails and nothing changes', async () => {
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

for (const [state, isNew] of [['the branch does not exist', true], ['the branch has a version', false]] as const) {
  forBoth(`after a last call, also a refused one, an error in the next try says that the branch may have changed, and before it that it did not: ${state}`, async () => {
    test.setTimeout(3 * 60_000);
    const [one, two] = world.releases;
    const [commit, start] = isNew ? [one, undefined] : [two, await world.release(one)];
    const {calls} = await world.deploy(commit);
    // Before the last call, and then each call of the second try.
    for (let nth = calls.length - 1; nth < calls.length * 2; nth++) {
      world.repository.move(world.ref, start);
      const failed = await world.deploy(commit, undefined, [
        {nth: calls.length, what: 'refuse', status: 422, message: 'Update is not a fast forward'}, {nth, last: null, what: 'network'},
      ]);
      expect(failed.code, `call ${nth} of the job\n${failed.output}`).not.toBe(0);
      expect(failed.calls.filter(isLast)).toHaveLength(nth < calls.length ? 0 : 1);
      expect(failed.output).toContain(`${nth < calls.length ? 'did not change' : 'may have changed'} ${ENVIRONMENTS[world.environment].branch}`);
      expect(world.tip).toBe(start);
    }
  });
}

forBoth('the release after a rollback brings its own version, on top of the rollback', async () => {
  const [one, two, three] = world.releases;
  const first = await world.release(one);
  await world.release(two);
  const back = world.rollBack(first);
  await world.release(three);
  expect(world.repository.parents(world.tip!)).toEqual([back]);
});

forBoth('after a rollback the run that was taken back brings its version again when a person repeats it', async () => {
  const [one, two] = world.releases;
  const first = await world.release(one);
  await world.release(two);
  const back = world.rollBack(first);
  await world.release(two);
  expect(world.repository.parents(world.tip!)).toEqual([back]);
});

forBoth('the next release replaces a digest and another file that somebody changed by hand, and the history shows the change', async () => {
  const [one, two] = world.releases;
  await world.release(one);
  const [right, other] = [outputsOf(one).api.split('@')[1], `sha256:${'0'.repeat(64)}`];
  const text = world.repository.files(world.tip!)[world.images].text;
  expect(text).toContain(right);
  world.byHand(world.images, text.replace(right, other));
  const changed = world.byHand('deploy/base/by-hand.yaml', 'kind: Other\n');
  await world.release(two);
  expect(world.history()).toContain(changed);
});

forBoth('the same run started again leaves its version, and with other digests the new ones', async () => {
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

forBoth('when release was moved to a commit that does not come after the version that runs, the job fails and names both', async () => {
  const [one, two] = world.releases;
  await world.release(one);
  const runs = await world.release(two);
  const moved = world.repository.commit('Moved', [one], files(3));
  const result = await world.deploy(moved);
  expect(result.code, result.output).not.toBe(0);
  const said = result.output + result.summary;
  expect(said).toContain(two.slice(0, 7));
  expect(said).toContain(moved.slice(0, 7));
  expectWayOut(said);
  // The branch that was moved is the one of this run.
  const moves = said.split(/[.?!:]\s|\n/).filter((sentence) => /\bmoved\b/.test(sentence));
  expect(moves.join('\n'), said).toMatch(new RegExp(`\\b${world.source}\\b`));
  expect(moves.join('\n'), said).not.toMatch(new RegExp(`\\b${world.otherSource}\\b`));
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
  const right = `${world.source}-${one}`;
  return [
    ['the tags of two commits', file([api, right], [keycloak, right], [web, `${world.source}-${two}`]), [right, `${world.source}-${two}`]],
    ['no commit in the tag', all(`${world.source}-1`), [`${world.source}-1`]],
    ['the tags of the other environment', all(`${world.otherSource}-${one}`), [`${world.otherSource}-${one}`]],
    ['an empty file', '', []],
    ['two right tags and latest', file([api, right], [keycloak, right], [web, 'latest']), [right, 'latest']],
    ['only two images', file([api, right], [keycloak, right]), [right]],
    ['four images', file([api, right], [keycloak, right], [web, right], ['other', right]), [right]],
    ['one character more', all(`${right}0`), [`${right}0`]],
    ['one character less', all(right.slice(0, -1)), [right.slice(0, -1)]],
  ];
}

forBoth('a file of images without a readable commit stops the job before it writes, with the tags and the way out, until somebody rolls back', async () => {
  const [one, two] = world.releases;
  const first = await world.release(one);
  for (const [name, text, tags] of filesByHand(one, two)) {
    const changed = world.byHand(world.images, text);
    // The next release, and the job of the version from before again.
    for (const commit of [two, one]) {
      const result = await world.deploy(commit);
      const said = result.output + result.summary;
      expect.soft(result.code, `${name}\n${result.output}`).not.toBe(0);
      expect.soft(writesOf(result), name).toEqual([]);
      expect.soft(world.tip, name).toBe(changed);
      expectWayOut(said, name);
      expect.soft(said, name).toContain('extras/deploy/README.md');
      const words = said.split(/[^\w-]+/);
      expect.soft(tags.filter((tag) => !words.includes(tag)), `${name}: tags that are not in the message\n${said}`).toEqual([]);
      world.repository.move(world.ref, changed);
    }
    world.rollBack(first);
  }
  await world.release(two);
});

forBoth('without the file of images, or with a commit that GitHub does not have, the job says Not Found and writes nothing', async () => {
  const [one, two] = world.releases;
  const first = await world.release(one);
  const text = world.repository.files(first)[world.images].text;
  for (const [name, changed] of [['no file', undefined], ['a commit that does not exist', text.replaceAll(one, 'a'.repeat(40))]] as const) {
    const tip = world.byHand(world.images, changed);
    const result = await world.deploy(two);
    expect(result.code, `${name}\n${result.output}`).not.toBe(0);
    expect(result.output, name).toContain('Not Found');
    expectWayOut(result.output, name);
    expect(writesOf(result), name).toEqual([]);
    expect(world.tip, name).toBe(tip);
    world.rollBack(first);
  }
  await world.release(two);
});

/** What goes wrong in one call. `says` is the message of gh. */
const ERRORS = [
  // GitHub did this call and nothing after it, as when the job is cancelled at that moment.
  {name: 'nothing works after it', isLost: true, what: 'lost', last: null, says: 'connection reset by peer'},
  // Only this call. An error of the last one is a try, any other one ends the job.
  {name: 'the network', isLost: false, what: 'network', says: 'error connecting to api.github.com'},
  // Its body comes on the standard output, as every answer.
  {name: 'an error of GitHub', isLost: false, what: 'refuse', status: 503, message: 'No server is currently available', says: 'No server is currently available'},
] as const;

const STATES = [['the branch does not exist', true], ['the branch has a version', false]] as const;
// Each error has a test of its own, because all of them in one run the job too often for its time on a busy machine.
for (const [[state, isNew], {name, isLost, says, ...trouble}] of STATES.flatMap((one) => ERRORS.map((error) => [one, error] as const))) {
  forBoth(`an error in any call leaves no part of a version, and the same job again finishes: ${state}, ${name}`, async () => {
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
      const where = `call ${nth} of ${length}: ${name}`;
      world.repository.move(world.ref, start);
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
  });
}

forBoth('a job that is stopped with INT or TERM during compare or PATCH fails, calls nothing more, and says what is sure about the branch', async () => {
  const [one, two] = world.releases;
  const start = await world.release(one);
  const {branch} = ENVIRONMENTS[world.environment];
  for (const signal of ['SIGINT', 'SIGTERM'] as const) {
    for (const [method, path, sentence] of [
      ['GET', '^compare/', `did not change ${branch}`], ['PATCH', '^git/refs/', `may have changed ${branch}`],
    ] as const) {
      const where = `${signal} during ${method} ${path}`;
      world.repository.move(world.ref, start);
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

forBoth('without the three images of this commit, each one under its own name and with a digest, the job names the wrong one and fails before its first call', async () => {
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
    ['no tag', right.web.replace(`:${world.source}-${two}`, '')],
    ['the image of another commit', outputsOf(one).web],
    ['the image of the other environment', right.web.replace(`:${world.source}-`, `:${world.otherSource}-`)],
    ['a second line', `${right.web}\n    more: text`],
    ['a line before it', `more: text\n${right.web}`],
    ['a space before it', ` ${right.web}`],
    ['no name of an image', right.web.slice(right.web.indexOf(`:${world.source}-`))],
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
    world.repository.move(world.ref, start);
  }
  // The same with the right ones works.
  await world.release(two);
});

forBoth('a commit of the other environment in this branch by mistake has the example here: the next run says so and writes nothing, until somebody rolls back', async () => {
  const [one, two] = world.releases;
  const first = await world.release(one);
  // Its folder deploy/ is complete, so the file of images is there, but nobody published what it names.
  const other = ENVIRONMENTS[otherThan(world.environment)];
  const mixed = world.repository.commitTree('The wrong branch', [first], `${other.branch}^{tree}`);
  world.repository.move(world.ref, mixed);
  const result = await world.deploy(two);
  expect(result.code, result.output).not.toBe(0);
  // The commit that nobody published, the answer of GitHub, and the way out of this environment.
  expect(result.output).toContain('0'.repeat(40));
  expect(result.output).toContain('Not Found');
  expectWayOut(result.output);
  expect(writesOf(result)).toEqual([]);
  expect(world.tip).toBe(mixed);
  world.rollBack(first);
  await world.release(two);
});

for (const environment of ['dev', 'prod'] as const) {
  test(`E22_AC2 ${environment}: a run of another branch, of a tag with the same name or of a pull request ends with an error before its first call`, async () => {
    world = new World(environment);
    const [one, two] = world.releases;
    await world.release(one);
    const before = world.repository.refs();
    for (const [ref, name] of [
      ['refs/heads/feature', 'feature'], [`refs/tags/${world.source}`, world.source], [`refs/heads/${world.source}/1`, `${world.source}/1`],
      [`refs/heads/old/${world.source}`, `old/${world.source}`], ['refs/pull/1/merge', '1/merge'], [world.ref, ENVIRONMENTS[environment].branch], ['', ''],
    ]) {
      // With images that are right for one of the environments, so only the branch is wrong.
      for (const {code, output, calls, forbidden} of await world.deployAs({ref, ref_name: name}, two)) {
        expect.soft(code, `${ref}\n${output}`).not.toBe(0);
        expect.soft(output.trim(), `${ref}: a message`).not.toBe('');
        expect.soft(output, ref).not.toContain('may have changed');
        // Nobody knows which branch it would be. Only the `ref` itself can have such a name.
        expect.soft(output.replaceAll(ref, ''), `${ref}: a branch in the message`).not.toMatch(/deployed\/(dev|prod)/);
        expect.soft([...calls, ...forbidden], ref).toEqual([]);
        expect.soft(world.repository.refs(), ref).toEqual(before);
      }
    }
    // Only the branch was wrong.
    await world.release(two);
  });
}

test('E22_AC2 a run of main and one of release for the same commit at the same moment: each branch gets only its own version', async () => {
  world = new World('prod');
  // `release` begins with a commit of `main`, so both runs have one commit, and both branches are new.
  const [commit] = world.releases;
  world.repository.move('refs/heads/deployed/dev', undefined);
  const others = world.repository.refs();
  expect(Object.keys(others)).not.toContain(world.ref);
  const [dev, prod] = await Promise.all((['dev', 'prod'] as const).map((environment) => world.beside(environment, commit)));
  for (const result of [dev, prod]) {
    expect(result.code, result.output).toBe(0);
    expect(forbiddenIn(result)).toEqual([]);
  }
  const {'refs/heads/deployed/dev': ofDev, 'refs/heads/deployed/prod': ofProd, ...now} = world.repository.refs();
  expect(now).toEqual(others);
  const [inDev, inProd] = [ofDev, ofProd].map((tip) => {
    expect(world.repository.parents(tip)).toEqual([]);
    const found = world.repository.files(tip);
    return {dev: found[ENVIRONMENTS.dev.images].text, prod: found[ENVIRONMENTS.prod.images].text};
  });
  // Each one has real images only in its own overlay.
  expect([inDev.prod, inProd.dev]).toEqual([example('prod'), example('dev')]);
  for (const [text, source] of [[inDev.dev, 'main'], [inProd.prod, 'release']]) {
    expect((parse(text) as {images: {name: string}[]}).images.sort((one, two) => one.name.localeCompare(two.name)))
      .toEqual((fileOf(source, commit, publishedFrom(source, commit)) as {images: object[]}).images);
  }
});

/** The files of version two of a commit with other ones too, or without the ones that are `undefined`. */
const changedFiles = (changes: Record<string, Tree[string] | undefined>): Tree =>
  Object.fromEntries(Object.entries({...files(2), ...changes}).filter((entry): entry is [string, Tree[string]] => entry[1] !== undefined));
const withoutTheFolder = (): Tree => Object.fromEntries(Object.entries(files(2)).filter(([path]) => !path.startsWith('extras/deploy/')));

/** The job refuses this version before it makes a commit, says why, and the branch stays. `world.deploy` checks what it says about the branch. */
async function expectRefused(name: string, commit: string, says: RegExp[], troubles: Parameters<World['deploy']>[2] = []): Promise<void> {
  const tip = world.tip;
  const result = await world.deploy(commit, undefined, troubles);
  expect.soft(result.code, `${name}\n${result.output}`).not.toBe(0);
  for (const words of [commit, 'extras/deploy/']) {
    expect.soft(result.output, name).toContain(words);
  }
  for (const words of says) {
    expect.soft(result.output, name).toMatch(words);
  }
  expect.soft(writesOf(result).filter((write) => write !== 'POST git/trees' && write !== 'POST git/blobs'), `${name}: no commit and no branch`).toEqual([]);
  expect.soft(result.pauses, `${name}: another try gives the same`).toEqual([]);
  expect.soft(world.tip, name).toBe(tip);
  world.repository.move(world.ref, tip);
}

/** The same rules for both environments: once for a branch that has a version, and once for one that its first version creates. */
function forEachBranch(title: string, body: (start: string | undefined) => Promise<void>): void {
  for (const [environment, isNew] of [['dev', false], ['prod', true]] as const) {
    test(`${title}, in deployed/${environment} ${isNew ? 'that does not exist' : 'with a version'}`, async () => {
      test.setTimeout(4 * 60_000);
      world = new World(environment);
      await body(isNew ? undefined : await world.release(world.releases[0]));
    });
  }
}

forEachBranch('S64_AC2 a commit without the folder extras/deploy/ is refused, also with a deploy/ in its root', async () => {
  const [one, two] = world.releases;
  const oldFolder = folderOf(files(2));
  for (const [name, tree] of [
    ['no extras/ and no deploy/', Object.fromEntries(Object.entries(files(2)).filter(([path]) => !path.startsWith('extras/')))],
    ['extras/ without deploy/', withoutTheFolder()],
    ['only deploy/ in the root, as before the move', {...Object.fromEntries(Object.entries(files(2)).filter(([path]) => !path.startsWith('extras/'))), ...oldFolder}],
    ['deploy/ in the root and extras/ without it', {...withoutTheFolder(), ...oldFolder}],
    ['extras/deploy is a file', {...withoutTheFolder(), 'extras/deploy': {text: 'A file\n'}, ...oldFolder}],
    ['extras is a file', {...Object.fromEntries(Object.entries(files(2)).filter(([path]) => !path.startsWith('extras/'))), extras: {text: 'A file\n'}, ...oldFolder}],
  ] as [string, Tree][]) {
    await expectRefused(name, world.repository.commit(name, [one], tree), [/\bno\b[^.]*\bextras\/deploy\//]);
  }
  // The next commit that has it arrives.
  await world.release(two);
});

forEachBranch('S64_AC2 with another deploy/ in the root and in other folders, the branch gets the files and modes of extras/deploy/ and no other one', async () => {
  const [one] = world.releases;
  const others = {
    'deploy/README.md': {text: 'Of the root\n'}, 'deploy/base/of-the-root.yaml': {text: 'kind: Other\n'}, [world.images]: {text: 'of the root\n'},
    'extras/deploy/deploy/inside.yaml': {text: 'kind: Inside\n'}, 'extras/infra/deploy/not-this-one.yaml': {text: 'kind: Other\n'},
    'extras/deploy/aks/aks.sh': {text: '#!/bin/bash\n', mode: '100755'},
  };
  const commit = world.repository.commit('Two folders', [one], {...files(2), ...others});
  await world.release(commit);
  const found = world.repository.files(world.tip!);
  expect(Object.keys(found).sort()).toEqual([
    'deploy/README.md', 'deploy/aks/aks.sh', 'deploy/base/kustomization.yaml', 'deploy/base/new in two.yaml', 'deploy/cluster.sh', 'deploy/deploy/inside.yaml',
    'deploy/overlays/dev/images/kustomization.yaml', 'deploy/overlays/dev/kustomization.yaml',
    'deploy/overlays/prod/images/kustomization.yaml', 'deploy/overlays/prod/kustomization.yaml',
  ].sort());
  expect(found['deploy/README.md']).toEqual({text: 'Deploy version 2\n', mode: '100644'});
  expect([found['deploy/cluster.sh'].mode, found['deploy/aks/aks.sh'].mode]).toEqual(['100755', '100755']);
  // The example of the other environment, as the commit has it.
  const other = otherThan(world.environment);
  expect(found[ENVIRONMENTS[other].images].text).toBe(example(other));
});

forEachBranch('S64_AC3 a new version with a file missing, too many or changed is refused before its commit', async () => {
  const two = world.releases[1];
  const other = ENVIRONMENTS[otherThan(world.environment)].images;
  type Spoiled = {files?: Record<string, {text: string; mode?: string} | null>; tree?: string};
  const treeOf = (tree: Tree) => world.repository.tree(world.repository.commit('Only for its tree', [], tree));
  const right = folderOf(files(2));
  const cases: [name: string, spoiled: Spoiled][] = [
    ['a file is missing', {files: {'deploy/base/kustomization.yaml': null}}],
    ['the last file is missing', {files: {'deploy/overlays/prod/kustomization.yaml': null}}],
    ['the first file is missing', {files: {'deploy/README.md': null}}],
    ['the images of this environment are missing', {files: {[world.images]: null}}],
    ['the images of the other environment are missing', {files: {[other]: null}}],
    ['one file more', {files: {'deploy/base/stranger.yaml': {text: 'kind: Other\n'}}}],
    ['one file more beside deploy/', {files: {'stranger.txt': {text: 'x\n'}}}],
    ['one file more in a folder beside deploy/', {files: {'extras/deploy/README.md': {text: 'Deploy version 2\n'}}}],
    ['a file with another content', {files: {'deploy/base/kustomization.yaml': {text: '# Version 1\n'}}}],
    ['the overlay of this environment with another content', {files: {[`deploy/overlays/${world.environment}/kustomization.yaml`]: {text: 'components: []\n'}}}],
    ['the images of the other environment with another content', {files: {[other]: {text: 'images: []\n'}}}],
    ['a script that nobody can start', {files: {'deploy/cluster.sh': {text: '#!/bin/bash\n', mode: '100644'}}}],
    ['a manifest that is a program', {files: {'deploy/base/kustomization.yaml': {text: '# Version 2\n', mode: '100755'}}}],
    ['a file with another name', {files: {'deploy/README.md': null, 'deploy/READYOU.md': {text: 'Deploy version 2\n'}}}],
    ['the folder of the version before', {tree: treeOf(folderOf(files(1)))}],
    ['another folder with the name deploy', {tree: treeOf({'deploy/not-this-one.yaml': {text: 'kind: Other\n'}, [world.images]: right[world.images]})}],
    ['only the images', {tree: treeOf({[world.images]: right[world.images]})}],
    ['nothing', {tree: world.repository.emptyTree()}],
    ['the whole commit', {tree: treeOf(files(2))}],
  ];
  for (const [name, spoiled] of cases) {
    await expectRefused(name, two, [], [{method: 'POST', path: '^git/trees$', last: null, what: 'spoil', ...spoiled}]);
  }
  // Nothing of them stays in the way, and the same helper without a change breaks nothing.
  const before = world.tip;
  const result = await world.deploy(two, undefined, [{method: 'POST', path: '^git/trees$', last: null, what: 'spoil', files: {'deploy/README.md': {text: 'Deploy version 2\n'}}}]);
  expect(result.code, result.output).toBe(0);
  world.expectVersion(two, before);
});

forEachBranch('S64_AC3 a commit without the file for the images of this environment is refused, and one without another file is not', async () => {
  const [one, two] = world.releases;
  const own = inCommit(world.images);
  const folder = own.replace('/kustomization.yaml', '');
  await expectRefused('no file', world.repository.commit('No images', [one], changedFiles({[own]: undefined})), []);
  await expectRefused('another name', world.repository.commit('Other name', [one], changedFiles({[own]: undefined, [`${folder}/kustomization.yml`]: files(2)[own]})), []);
  const commit = world.repository.commit('Without a file', [two], changedFiles({'extras/deploy/base/kustomization.yaml': undefined}));
  await world.release(commit);
  expect(Object.keys(world.repository.files(world.tip!))).not.toContain('deploy/base/kustomization.yaml');
});

forEachBranch('S64_AC3 a list of files that GitHub cut off is refused, whether it is one of the two or both', async () => {
  const two = world.releases[1];
  const start = world.tip;
  const {calls, code, output} = await world.deploy(two);
  expect(code, output).toBe(0);
  world.repository.move(world.ref, start);
  // By the number of the call, because both lists have the same kind of address.
  const lists = calls.flatMap(({method, path, query}, index) => (method === 'GET' && path.startsWith('git/trees/') && query.recursive !== undefined ? [index + 1] : []));
  expect(lists, 'the calls that ask for a complete list').toHaveLength(2);
  for (const [name, nths] of [['the first list', [lists[0]]], ['the second list', [lists[1]]], ['both lists', lists]] as const) {
    // With all its files, with none, and with half of them.
    for (const entries of [1000, 0, 5]) {
      await expectRefused(`${name}, ${entries} entries`, two, [], nths.map((nth) => ({nth, what: 'cut' as const, entries})));
    }
  }
  await world.release(two);
});

forEachBranch('S64_AC3 when somebody else writes meanwhile, the second try compares again and refuses a wrong tree', async (start) => {
  const two = world.releases[1];
  const {length} = (await world.deploy(two)).calls;
  world.repository.move(world.ref, start);
  // The last call of the first try is refused, and only after it GitHub gives a wrong tree.
  const trees = (await world.deploy(two)).calls.filter(({method, path}) => `${method} ${path}` === 'POST git/trees').length;
  world.repository.move(world.ref, start);
  const result = await world.deploy(two, undefined, [
    {nth: length, what: 'refuse', status: 422, message: 'Update is not a fast forward'},
    {method: 'POST', path: '^git/trees$', nth: trees + 1, last: null, what: 'spoil', files: {'deploy/README.md': null}},
  ]);
  expect(result.code, result.output).not.toBe(0);
  expect(result.calls.filter(isLast)).toHaveLength(1);
  expect(writesOf(result).filter((write) => write === 'POST git/commits')).toHaveLength(1);
  expect(world.tip).toBe(start);
});
