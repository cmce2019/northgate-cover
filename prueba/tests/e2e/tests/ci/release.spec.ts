import {expect, test} from '@playwright/test';
import {chmodSync, cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {dirname, join, resolve} from 'node:path';
import {parse, type Document} from 'yaml';
import {execute, type Result} from '../checkout';
import {IMAGES_FILE, imagesFile, type Image} from '../kubernetes/deployed';
import {FalseGitHub, inCommit, Repository as RepositoryOfGitHub, resultsOf, type Call} from './deploy';
import {runJob, type Published} from './publish';
import {changed, parsed, pullRequest, push, readWorkflow, rightsProblems, VERIFY, workflowFiles, type Run} from './workflows';

/*
 * What may enter `release` (E23), without GitHub. The script runs in a small repository of each test, whose branches of GitHub are only
 * `refs/remotes/origin/...`. The step of `release.yaml` is read from the file and executed as GitHub does. So is the one of the job `deploy`,
 * with the false GitHub of `deploy.ts`.
 */
const ROOT = resolve(__dirname, '../../../../..');
const SCRIPT = 'extras/deploy/check-release.sh';
const RELEASE = 'release.yaml';
const IMAGES = 'deploy/overlays/dev/images/kustomization.yaml';
const MIGRATIONS = 'prueba/src/backend/migrations/src/main/resources/db/migration';
const COMMIT_OF_THE_PULL_REQUEST = '${{ github.event.pull_request.head.sha }}';

/** Only the programs of the system: on a Mac this is Bash 3.2. The settings of Git of the person do not count. */
const ENV: NodeJS.ProcessEnv = {
  ...Object.fromEntries(Object.entries(process.env).filter(([name]) => !name.startsWith('GIT_') && name !== 'BASH_ENV')),
  PATH: '/usr/bin:/bin', GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_NOSYSTEM: '1',
  GIT_AUTHOR_NAME: 'Test', GIT_AUTHOR_EMAIL: 'test@example.com', GIT_COMMITTER_NAME: 'Test', GIT_COMMITTER_EMAIL: 'test@example.com',
};

type Files = Record<string, string>;

/** The file of images of `deployed/dev`, in the form of E09, "What is in deployed/prod". */
function images(api: string, keycloak = api, web = api): string {
  const image = (name: string, tag: string, digit: string) =>
    `  - name: northgate-${name}\n    newName: ghcr.io/example/northgate/${name}\n    newTag: ${tag}\n    digest: sha256:${digit.repeat(64)}\n`;
  return `apiVersion: kustomize.config.k8s.io/v1alpha1\nkind: Component\nimages:\n${image('api', api, 'a')}${
    image('keycloak', keycloak, 'b')}${image('web', web, 'c')}`;
}

/** `main` has two commits: the first one is released, the last one is only in development. */
class Repository {
  readonly path = realpathSync(mkdtempSync(join(tmpdir(), 'northgate-release-')));
  released = '';
  last = '';

  async create(): Promise<this> {
    expect(existsSync(join(ROOT, SCRIPT)), `${SCRIPT} exists`).toBe(true);
    await this.git('init', '--quiet', '--initial-branch=work');
    this.write({[`${MIGRATIONS}/V1__first.sql`]: 'create table first (id int);\n', 'app.txt': 'one\n', 'other.txt': 'one\n'});
    mkdirSync(join(this.path, 'extras/deploy'), {recursive: true});
    cpSync(join(ROOT, SCRIPT), join(this.path, SCRIPT));
    this.released = await this.commit('S01: The first version');
    await this.move('main', this.released);
    await this.move('release', this.released);
    await this.deploy(this.released);
    this.last = await this.merge('S02: The second version', {'app.txt': 'two\n'});
    await this.deploy(this.last);
    return this;
  }

  async git(...args: string[]): Promise<string> {
    const result = await execute('git', args, {cwd: this.path, env: ENV});
    if (result.code !== 0) {
      throw new Error(`git ${args.join(' ')}: ${result.output}`);
    }
    return result.stdout.trim();
  }

  private write(files: Files): void {
    for (const [file, text] of Object.entries(files)) {
      mkdirSync(dirname(join(this.path, file)), {recursive: true});
      writeFileSync(join(this.path, file), text);
    }
  }

  private async commit(subject: string): Promise<string> {
    await this.git('add', '--all');
    await this.git('commit', '--quiet', '--allow-empty', '-m', subject);
    return this.git('rev-parse', 'HEAD');
  }

  move(branch: string, commit: string): Promise<string> {
    return this.git('update-ref', `refs/remotes/origin/${branch}`, commit);
  }

  /** A commit after `from`, in no branch. */
  async after(from: string, subject: string, files: Files): Promise<string> {
    await this.git('checkout', '--quiet', '--detach', from);
    this.write(files);
    return this.commit(subject);
  }

  /** The merge of a pull request with one commit into a branch. */
  async merge(subject: string, files: Files, branch = 'main'): Promise<string> {
    const base = await this.git('rev-parse', `refs/remotes/origin/${branch}`);
    const inside = await this.after(base, `Inside of ${subject}`, files);
    return this.join(branch, inside, subject);
  }

  async join(branch: string, commit: string, subject: string): Promise<string> {
    await this.git('checkout', '--quiet', '--detach', `refs/remotes/origin/${branch}`);
    await this.git('merge', '--quiet', '--no-ff', '-m', subject, commit);
    const merged = await this.git('rev-parse', 'HEAD');
    await this.move(branch, merged);
    return merged;
  }

  release(commit: string): Promise<string> {
    return this.join('release', commit, 'Merge main into release');
  }

  /** One more commit in `deployed/dev`, as the job `deploy` writes it. */
  async deploy(version: string, text = images(`main-${version}`)): Promise<string> {
    const [parent] = (await this.git('for-each-ref', '--format=%(objectname)', 'refs/remotes/origin/deployed/dev')).split('\n');
    if (parent) {
      await this.git('checkout', '--quiet', '--detach', parent);
    } else {
      await this.git('checkout', '--quiet', '--orphan', `first-${version}`);
      await this.git('rm', '-rfq', '.');
    }
    this.write({[IMAGES]: text, 'deploy/overlays/prod/images/kustomization.yaml': images('example')});
    const commit = await this.commit(`Deploy ${version}`);
    await this.move('deployed/dev', commit);
    return commit;
  }

  /** The checkout of a person is on an older commit: what it has does not count. */
  async check(...args: string[]): Promise<Result> {
    return this.checkWith(ENV, ...args);
  }

  async checkWith(env: NodeJS.ProcessEnv, ...args: string[]): Promise<Result> {
    await this.git('checkout', '--quiet', '--detach', this.released);
    return execute(join(this.path, SCRIPT), args, {cwd: this.path, env});
  }

  tree(branch: string): Promise<string> {
    return this.git('rev-parse', `refs/remotes/origin/${branch}^{tree}`);
  }

  async revert(merged: string): Promise<void> {
    await this.git('checkout', '--quiet', '--detach', merged);
    await this.git('revert', '--no-edit', '-m', '1', merged);
    await this.move('release', await this.git('rev-parse', 'HEAD'));
  }

  /** The steps 2 and 3 of "Correct `release`" in the story. */
  async correctRelease(): Promise<string> {
    await this.git('checkout', '--quiet', '--detach', 'refs/remotes/origin/main');
    await this.git('merge', '--quiet', '-s', 'ours', '-m', 'Take the history of release', 'refs/remotes/origin/release');
    return this.join('main', await this.git('rev-parse', 'HEAD'), 'Correct release');
  }

  async state(): Promise<string[]> {
    return [
      await this.git('for-each-ref'), await this.git('rev-parse', 'HEAD'), await this.git('status', '--porcelain', '--ignored'),
      await this.git('config', '--local', '--list'), await this.git('diff'), await this.git('stash', 'list'),
    ];
  }

  delete(): void {
    rmSync(this.path, {recursive: true, force: true});
  }
}

type Environment = 'dev' | 'prod';
/** In `deployed/*`. In a commit of `main` or `release` it is below `extras/`. */
const overlay = (environment: Environment) => `deploy/${IMAGES_FILE.replace('/prod/', `/${environment}/`)}`;

/** The job `deploy` of `verify.yaml`, with a false GitHub that has one commit of `main` and its merge into `release`. */
class DeployJob {
  private readonly folder = realpathSync(mkdtempSync(join(tmpdir(), 'northgate-release-deploy-')));
  private readonly tools = join(this.folder, 'github');
  private readonly github = new RepositoryOfGitHub(this.folder);
  readonly text = readWorkflow(VERIFY);
  readonly merged: string;
  readonly released: string;

  constructor() {
    mkdirSync(this.tools);
    // It leaves its programs in `tools/`.
    new FalseGitHub(this.tools, this.github.bare);
    const example = (source: string): Image => ({newName: 'ghcr.io/owner/example', newTag: `${source}-${'0'.repeat(40)}`, digest: `sha256:${'0'.repeat(64)}`});
    const file = (source: string) => ({text: imagesFile({'northgate-api': example(source), 'northgate-keycloak': example(source), 'northgate-web': example(source)})});
    const files = {'extras/deploy/README.md': {text: 'Deploy\n'}, [inCommit(overlay('dev'))]: file('main'), [inCommit(overlay('prod'))]: file('release')};
    this.merged = this.github.commit('S01: The first version', [], files);
    this.released = this.github.commit('Merge main into release', [this.merged], files);
    this.github.move('refs/heads/main', this.merged);
    this.github.move('refs/heads/release', this.released);
  }

  /** Its steps for this run, with images that have this tag. The caller asks `runs` first. */
  async run(run: Run, tag: string): Promise<Published & {calls: Call[]}> {
    const calls = join(this.tools, 'calls.jsonl');
    writeFileSync(calls, '');
    writeFileSync(join(this.tools, 'plan.json'), '[]');
    const outputs = Object.fromEntries(['api', 'web', 'keycloak'].map((name, index) =>
      [name, `ghcr.io/some-owner/northgate-cover/${name}:${tag}@sha256:${String(index + 1).repeat(64)}`]));
    const result = await runJob(this.text, 'deploy', {
      run, needs: {publish: {outputs}}, env: {PATH: `${join(this.tools, 'tools')}:${process.env.PATH}`}, temp: mkdtempSync(join(this.folder, 'run-')),
    });
    return {...result, calls: readFileSync(calls, 'utf8').split('\n').filter((line) => line !== '').map((line) => JSON.parse(line) as Call)};
  }

  runs(run: Run): boolean {
    return resultsOf(this.text, run).deploy === 'success';
  }

  release(tag = `release-${this.released}`): Promise<Published & {calls: Call[]}> {
    return this.run({...push('release', 1), sha: this.released}, tag);
  }

  refs(): Record<string, string> {
    return this.github.refs();
  }

  /** The file of images in `deployed/dev` or `deployed/prod`, if the branch exists. */
  images(environment: Environment): string | undefined {
    const commit = this.refs()[`refs/heads/deployed/${environment}`];
    return commit === undefined ? undefined : this.github.files(commit)[overlay(environment)].text;
  }

  tags(environment: Environment): string[] {
    const text = this.images(environment);
    return text === undefined ? [] : (parse(text) as {images: {newTag: string}[]}).images.map(({newTag}) => newTag);
  }

  delete(): void {
    this.github.delete();
  }
}

let repository: Repository;

test.afterEach(() => repository?.delete());

const NOT_IN_MAIN = /not in main\b(?!-)/;
const LINES = (text: string) => text.split('\n').map((line) => line.trim()).filter((line) => line !== '');

/** What the person has to do, by the reason. A text never has the advice of another row. */
const ADVICE = {
  main: ['not from this branch'], development: ['Wait for the run of main', 'Waiting does not help'], files: ['Roll back'], branch: ['first run of main'],
};
type Reason = {main?: true; conflict?: true; names?: string[]; development?: string[]; not?: string[]; advice?: string | null};

/** Refused for this reason, and for no other one, on the error output. `not` are names that would be wrong in the message.
 * With `advice` it has that one and no other, and with `null` none. */
function expectRefused(result: Result, reason: Reason): void {
  expect(result.code, result.output).toBe(1);
  expect(result.output).toMatch(/^Refused: /m);
  expect(result.stdout).toBe('');
  expect(result.output).not.toMatch(/origin\/|does not undo|Nothing to release/);
  for (const name of [...(reason.names ?? []), ...(reason.development ?? [])]) {
    expect(result.output).toContain(name);
  }
  for (const name of reason.not ?? []) {
    expect(result.output).not.toContain(name);
  }
  expect(NOT_IN_MAIN.test(result.output), `says that it is not in main: ${result.output}`).toBe(reason.main === true);
  expect(/conflict/i.test(result.output), `says that there is a conflict: ${result.output}`).toBe(reason.conflict === true);
  expect(result.output.includes('deployed/dev'), `names deployed/dev: ${result.output}`).toBe(reason.development !== undefined);
  let possible = reason.main ? ADVICE.main : ADVICE.files;
  if (reason.development) {
    possible = ADVICE.development;
  }
  const given = Object.values(ADVICE).flat().filter((advice) => result.output.includes(advice));
  expect(given.filter((advice) => !possible.includes(advice)), `advice for another reason: ${result.output}`).toEqual([]);
  if (reason.advice !== undefined) {
    expect(given, result.output).toEqual(reason.advice === null ? [] : [reason.advice]);
  }
}

function expectPassed(result: Result): void {
  expect(result.code, result.output).toBe(0);
}

test('E23_AC1 a commit passes when development has it, and is refused again as soon as development has another version', async () => {
  repository = await new Repository().create();
  const {released, last} = repository;
  expectPassed(await repository.check(last));

  // A merge into main: the open pull request has a new commit, which development does not have yet.
  const next = await repository.merge('S03: The third version', {'other.txt': 'three\n'});
  expectRefused(await repository.check(next), {development: ['deployed/dev', `main-${last}`]});
  await repository.deploy(next);
  expectPassed(await repository.check(next));

  // A person took it back. The version is still in the history of the branch.
  await repository.deploy(released);
  expectRefused(await repository.check(next), {development: ['deployed/dev', `main-${released}`], advice: 'Wait for the run of main'});
});

test('E23_AC1 without an argument it takes the last commit of main on GitHub, not the one of this checkout', async () => {
  repository = await new Repository().create();
  const {last} = repository;
  const mine = await repository.after(last, 'S03: Not pushed', {'app.txt': 'mine\n'});
  await repository.git('branch', 'main', mine);
  expectPassed(await repository.check());

  const next = await repository.merge('S04: Pushed', {'other.txt': 'four\n'});
  expectRefused(await repository.check(), {development: ['deployed/dev', `main-${last}`]});
  // The branch `main` of this checkout is not the one of GitHub.
  await repository.deploy(mine);
  expectRefused(await repository.check(mine), {main: true, names: [mine]});
  await repository.deploy(next);
  expectPassed(await repository.check());
});

test('E23_AC1 a commit of another branch, or of a fork, is refused because it is not in main', async () => {
  repository = await new Repository().create();
  const other = await repository.after(repository.last, 'S03: Only in its branch', {'app.txt': 'three\n'});
  await repository.move('feature', other);
  await repository.deploy(other);
  expectRefused(await repository.check(other), {main: true, names: [other], advice: 'not from this branch'});

  // A checkout has no commit of a fork.
  const fork = '1234567890'.repeat(4);
  await repository.deploy(fork);
  expectRefused(await repository.check(fork), {main: true, names: [fork], advice: null});

  await repository.move('main', other);
  await repository.deploy(other);
  expectPassed(await repository.check(other));
});

test('E23_AC1 a commit inside a merge is sent to main, and nobody waits for a version that never comes', async () => {
  repository = await new Repository().create();
  const {last} = repository;
  const inside = await repository.after(last, 'S03: A quick correction', {'app.txt': 'three\n'});
  expectRefused(await repository.check(inside), {main: true, names: [inside], advice: 'not from this branch'});

  const merged = await repository.join('main', inside, 'S03: The merge of the correction');
  for (const commit of [inside, merged]) {
    expectRefused(await repository.check(commit), {development: [commit, `main-${last}`], advice: 'Wait for the run of main'});
  }

  // Development gets the merge, never the commit inside of it.
  await repository.deploy(merged);
  expectRefused(await repository.check(inside), {development: [inside, `main-${merged}`], advice: 'Waiting does not help'});
  expectPassed(await repository.check(merged));
});

test('E23_AC1 a release that somebody reverted is refused, with the files that would be missing', async () => {
  repository = await new Repository().create();
  const merged = await repository.release(repository.last);
  const next = await repository.merge('S03: The third version', {'other.txt': 'three\n'});
  await repository.deploy(next);
  expectPassed(await repository.check(next));

  await repository.revert(merged);
  expectRefused(await repository.check(next), {names: ['app.txt'], not: ['other.txt']});
});

test('E23_AC1 a release with a commit of its own is refused, with its file', async () => {
  repository = await new Repository().create();
  const merged = await repository.release(repository.last);
  const next = await repository.merge('S03: The third version', {'other.txt': 'three\n'});
  await repository.deploy(next);
  await repository.move('release', await repository.after(merged, 'Correct it here', {'hotfix.txt': 'now\n', 'año.txt': 'now\n'}));
  const refused = await repository.check(next);
  expectRefused(refused, {names: ['hotfix.txt', 'año.txt'], not: ['app.txt', 'other.txt'], advice: null});
  expect(LINES(refused.output)).toEqual(expect.arrayContaining(['hotfix.txt', 'año.txt']));

  await repository.move('release', merged);
  expectPassed(await repository.check(next));
});

test('E23_AC1 after a release with Squash it passes if the files are the same, and is refused if there is a conflict', async () => {
  repository = await new Repository().create();
  await repository.move('release', await repository.after(repository.released, 'Release (#1)', {'app.txt': 'two\n'}));
  const other = await repository.merge('S03: Another file', {'other.txt': 'three\n'});
  await repository.deploy(other);
  expectPassed(await repository.check(other));

  const same = await repository.merge('S04: The same line again', {'app.txt': 'four\n'});
  await repository.deploy(same);
  expectRefused(await repository.check(same), {conflict: true});
});

test('E23_AC1 an older commit of main is refused when release already has a later one', async () => {
  repository = await new Repository().create();
  const {last} = repository;
  const next = await repository.merge('S03: The third version', {'other.txt': 'three\n'});
  await repository.release(next);
  // Development took back the later one, so only the files are the reason.
  await repository.deploy(last);
  expectRefused(await repository.check(last), {names: ['other.txt'], not: ['app.txt'], advice: 'Roll back'});

  await repository.move('release', repository.released);
  expectPassed(await repository.check(last));
});

test('E23_AC1 without one of the three branches it is refused, and the missing one is named', async () => {
  repository = await new Repository().create();
  expectPassed(await repository.check(repository.last));
  for (const branch of ['main', 'release', 'deployed/dev']) {
    const commit = await repository.git('rev-parse', `refs/remotes/origin/${branch}`);
    // A branch with the same name in this checkout is not the one of GitHub.
    await repository.git('branch', '--force', branch, commit);
    await repository.git('checkout', '--quiet', '--detach', repository.last);
    await repository.git('update-ref', '-d', `refs/remotes/origin/${branch}`);
    const result = await execute(join(repository.path, SCRIPT), [repository.last], {cwd: repository.path, env: ENV});
    expect(result.code, `${branch}: ${result.output}`).toBe(1);
    expect(result.output, branch).toMatch(/^Refused: /m);
    expect(result.stdout, branch).toBe('');
    expect(result.output).toContain(`origin/${branch}`);
    // Only this one can also be missing on GitHub.
    expect(Object.values(ADVICE).flat().filter((advice) => result.output.includes(advice)), branch).toEqual(branch === 'deployed/dev' ? ADVICE.branch : []);
    for (const other of ['main', 'release', 'deployed/dev'].filter((name) => name !== branch)) {
      expect(result.output, `${branch} is missing, not ${other}`).not.toContain(`origin/${other}`);
    }
    await repository.move(branch, commit);
  }
  expectPassed(await repository.check(repository.last));
});

test('E23_AC1 development has the commit only if its three images have exactly the tag main and the whole commit', async () => {
  repository = await new Repository().create();
  const {last} = repository;
  const right = `main-${last}`;
  // The same 39 characters at the start, as two commits with the same short name.
  const similar = `main-${last.slice(0, 39)}${last.endsWith('0') ? '1' : '0'}`;
  const old = `main-${repository.released}`;
  const wrong: [name: string, text: string, there: string[]][] = [
    ['a commit that starts with the same characters', images(similar), [similar]],
    ['only the start of the commit', images(right.slice(0, 17)), [right.slice(0, 17)]],
    ['more after the commit', images(`${right}-amd64`), [`${right}-amd64`]],
    ['the images of release', images(`release-${last}`), [`release-${last}`]],
    ['only in a comment', `# ${right}\n${images(old).replaceAll(`newTag: ${old}`, `newTag: ${old} # ${right}`)}`, [old]],
    ['an old image of the API', images(old, right, right), [old]],
    ['an old image of Keycloak', images(right, old, right), [old]],
    ['an old image of Nginx', images(right, right, old), [old]],
    ['only one image', images(right).split('  - name: northgate-keycloak')[0], [right]],
    ['only two images', images(right).split('  - name: northgate-web')[0], [right]],
  ];
  for (const [name, text, there] of wrong) {
    await repository.deploy(name, text);
    await test.step(name, async () => expectRefused(await repository.check(last), {development: ['deployed/dev', ...there], advice: 'Wait for the run of main'}));
  }
  await repository.deploy('without images', 'kind: Component\n');
  expectRefused(await repository.check(last), {development: ['deployed/dev']});
  await repository.deploy(last);
  expectPassed(await repository.check(last));
});

test('E23_AC1 an older commit passes while main is later, as long as development has it', async () => {
  repository = await new Repository().create();
  const {last} = repository;
  const next = await repository.merge('S03: The third version', {'other.txt': 'three\n'});
  const result = await repository.check(last);
  expectPassed(result);
  expect(result.stdout).toContain('S02: The second version');
  expect(result.output).not.toContain('S03');

  await repository.deploy(next);
  expectRefused(await repository.check(last), {development: ['deployed/dev', `main-${next}`], advice: 'Waiting does not help'});
});

test('E23_AC1 when several conditions are false, only the first one is named', async () => {
  repository = await new Repository().create();
  const {released, last} = repository;
  const merged = await repository.release(last);
  await repository.move('release', await repository.after(merged, 'Correct it here', {'hotfix.txt': 'now\n'}));
  await repository.deploy(released);
  expectRefused(await repository.check(last), {names: ['hotfix.txt']});

  const other = await repository.after(last, 'S03: Only in its branch', {'app.txt': 'three\n'});
  expectRefused(await repository.check(other), {main: true, not: ['hotfix.txt']});

  await repository.move('release', merged);
  expectRefused(await repository.check(last), {development: ['deployed/dev', `main-${released}`]});
});

test('E23_AC1 an empty argument is refused, and does not mean the last commit of main', async () => {
  repository = await new Repository().create();
  expectPassed(await repository.check());
  expectRefused(await repository.check(''), {main: true, advice: null});
});

/** Each command, and others that a script can use in its place. At least one of them has to run. */
const COMMANDS = [['merge-tree'], ['merge-base'], ['ls-tree', 'diff', 'diff-tree'], ['cat-file', 'show']];
for (const commands of COMMANDS) {
  test(`E23_AC1 an error of git ${commands[0]} is refused as an error, not as an answer`, async () => {
    repository = await new Repository().create();
    expectPassed(await repository.check(repository.last));
    // As a Git older than 2.38 does for the options of `merge-tree`.
    const tools = realpathSync(mkdtempSync(join(tmpdir(), 'northgate-release-git-')));
    try {
      const git = (await execute('/bin/sh', ['-c', 'command -v git'], {env: ENV})).stdout.trim();
      const used: string[] = [];
      for (const command of commands) {
        writeFileSync(join(tools, 'git'), `#!/bin/bash
for word in "$@"; do
  if [ "$word" = ${command} ]; then echo ${command} >> '${tools}/used.txt'; echo 'usage: a false git' >&2; exit 129; fi
done
exec ${git} "$@"
`);
        chmodSync(join(tools, 'git'), 0o755);
        const result = await repository.checkWith({...ENV, PATH: `${tools}:${ENV.PATH}`}, repository.last);
        if (existsSync(join(tools, 'used.txt'))) {
          used.push(command);
          rmSync(join(tools, 'used.txt'));
          expectRefused(result, {names: ['usage: a false git'], advice: null});
        } else {
          expectPassed(result);
        }
      }
      expect(used, `the script uses one of ${commands.join(', ')}`).not.toEqual([]);
    } finally {
      rmSync(tools, {recursive: true, force: true});
    }
  });
}

/** What somebody did in `release` against its rules, and what the script then says about `next`. */
const WRONG_RELEASES: [name: string, change: (merged: string) => Promise<unknown>, reason: Parameters<typeof expectRefused>[1]][] = [
  ['a revert', (merged) => repository.revert(merged), {names: ['app.txt']}],
  ['a commit of its own', async (merged) =>
    repository.move('release', await repository.after(merged, 'Correct it here', {'hotfix.txt': 'now\n'})), {names: ['hotfix.txt']}],
  ['a Squash', async () =>
    repository.move('release', await repository.after(repository.released, 'Release (#1)', {'app.txt': 'two\n'})), {conflict: true}],
];
for (const [name, change, reason] of WRONG_RELEASES) {
  test(`E23_AC1 after ${name} in release, "Correct release" makes the next release pass`, async () => {
    repository = await new Repository().create();
    await change(await repository.release(repository.last));
    // The same line again only for the Squash: after a revert it would be a conflict too, and here its file is the reason.
    const next = await repository.merge('S03: The third version', reason.conflict ? {'app.txt': 'three\n'} : {'other.txt': 'three\n'});
    await repository.deploy(next);
    expectRefused(await repository.check(next), reason);
    const files = await repository.tree('main');

    const corrected = await repository.correctRelease();
    expect(await repository.tree('main')).toBe(files);
    expectRefused(await repository.check(corrected), {development: ['deployed/dev', `main-${next}`]});
    await repository.deploy(corrected);
    const result = await repository.check(corrected);
    expectPassed(result);
    expect(result.stdout).toContain('S03: The third version');
    await repository.release(corrected);
    expect(await repository.tree('release')).toBe(files);
  });
}

test('E23_AC1 it leaves the repository as it was, and gets nothing from the network', async () => {
  repository = await new Repository().create();
  const {last} = repository;
  // The server already has a later commit. Only `git fetch origin`, by a person, may show it here.
  const server = await new Repository().create();
  try {
    await repository.git('remote', 'add', 'origin', server.path);
    await server.git('branch', 'main', await server.merge('S03: Only on the server', {'app.txt': 'three\n'}));
    await repository.git('checkout', '--quiet', '--detach', last);
    writeFileSync(join(repository.path, 'app.txt'), 'not finished\n');
    writeFileSync(join(repository.path, 'new.txt'), 'not finished\n');
    const before = await repository.state();
    const check = (commit: string) => execute(join(repository.path, SCRIPT), [commit], {cwd: repository.path, env: ENV});
    expectPassed(await check(last));
    expect(await repository.state()).toEqual(before);
    expectRefused(await check(repository.released), {development: ['deployed/dev', `main-${last}`]});
    expect(await repository.state()).toEqual(before);
    expect(existsSync(join(repository.path, '.git/FETCH_HEAD'))).toBe(false);
  } finally {
    server.delete();
  }
});

/** Two merges into `main` after the last release, the second one with a migration. */
async function twoCommitsAndOneMigration(): Promise<[subject: string, commit: string][]> {
  repository = await new Repository().create();
  await repository.release(repository.last);
  const strange = 'S03: Show 100% of `%s` \\n in *bold*';
  const first = await repository.merge(strange, {'other.txt': 'three\n'});
  const next = await repository.merge('S04: A new table', {[`${MIGRATIONS}/V2__second.sql`]: 'create table second (id int);\n'});
  await repository.deploy(next);
  return [[strange, first], ['S04: A new table', next]];
}

test('E23_AC3 it lists each commit of the release in one line with its story, and each new migration', async () => {
  const commits = await twoCommitsAndOneMigration();
  const result = await repository.check();
  expectPassed(result);
  const lines = LINES(result.stdout);
  for (const [subject, commit] of commits) {
    const [line, ...more] = lines.filter((one) => one.includes(subject));
    expect(more).toEqual([]);
    const [short, ...rest] = (line ?? '').split(' ');
    expect(rest.join(' '), result.output).toBe(subject);
    expect(short).toMatch(/^[0-9a-f]{7,39}$/);
    expect(commit.startsWith(short), `${short} is ${commit}`).toBe(true);
  }
  // Not what is already in release, and not the commits inside of a merge.
  expect(result.output).not.toMatch(/S01|S02|Inside of/);
  expect(lines.filter((line) => line.includes('.sql'))).toEqual([`${MIGRATIONS}/V2__second.sql`]);
  expect(result.stdout).toContain('rollback does not undo');
});

test('E23_AC3 without a new migration it says nothing about migrations and a rollback', async () => {
  await twoCommitsAndOneMigration();
  const withMigration = await repository.check();
  expect(withMigration.output).toMatch(/rollback/i);
  await repository.release(await repository.git('rev-parse', 'refs/remotes/origin/main'));
  // A file that is not a migration, and one that release already has.
  await repository.deploy(await repository.merge('S05: Only a text', {'other.txt': 'five\n', 'extras/docs/db.sql': 'select 1;\n'}));
  const result = await repository.check();
  expectPassed(result);
  expect(LINES(result.stdout).filter((line) => line.includes('S05: Only a text'))).toHaveLength(1);
  expect(result.output).not.toMatch(/rollback|\.sql/i);
});

test('E23_AC3 a migration that was a file in another folder is listed, and beforeMigrate.sql is not', async () => {
  repository = await new Repository().create();
  const text = 'create table third (id int);\ncreate index third_id on third (id);\n';
  await repository.deploy(await repository.merge('S03: A draft', {'drafts/V3__third.sql': text}));
  const draft = await repository.check();
  expectPassed(draft);
  expect(draft.output).not.toMatch(/rollback|\.sql/i);
  await repository.release(await repository.git('rev-parse', 'refs/remotes/origin/main'));

  await repository.git('checkout', '--quiet', '--detach', 'refs/remotes/origin/main');
  await repository.git('rm', '--quiet', 'drafts/V3__third.sql');
  await repository.git('commit', '--quiet', '-m', 'S04: The draft is gone');
  await repository.move('main', await repository.git('rev-parse', 'HEAD'));
  await repository.deploy(await repository.merge('S05: The draft is a migration', {
    // The last two are not new migrations: one is changed, and one is no migration.
    [`${MIGRATIONS}/V3__third.sql`]: text, [`${MIGRATIONS}/V1__first.sql`]: 'create table changed (id int);\n', [`${MIGRATIONS}/beforeMigrate.sql`]: 'select 1;\n',
  }));
  const result = await repository.check();
  expectPassed(result);
  expect(LINES(result.stdout).filter((line) => line.includes('.sql'))).toEqual([`${MIGRATIONS}/V3__third.sql`]);
  expect(result.stdout).toContain('rollback does not undo');
});

test('E23_AC3 it says that there is nothing to release when release already has the commit', async () => {
  repository = await new Repository().create();
  const before = await repository.check();
  expectPassed(before);
  expect(before.output).toContain('S02: The second version');
  expect(before.output).not.toContain('Nothing to release');

  await repository.release(repository.last);
  const result = await repository.check();
  expectPassed(result);
  expect(result.stdout).toContain('Nothing to release');
  expect(result.output).not.toMatch(/S01|S02|rollback|Commits of/i);
});

test('E23_AC1 it reads the images as the job deploy writes them', async () => {
  repository = await new Repository().create();
  const {released, last} = repository;
  const github = new DeployJob();
  try {
    expect((await github.release()).code).toBe(0);
    const written = github.images('prod')!;
    const deployed = (commit: string) => written.replaceAll(`release-${github.released}`, `main-${commit}`);
    expect(deployed(last).split(`main-${last}`)).toHaveLength(4);
    await repository.deploy(last, deployed(last));
    expectPassed(await repository.check(last));
    await repository.deploy(released, deployed(released));
    expectRefused(await repository.check(last), {development: ['deployed/dev', `main-${released}`]});
  } finally {
    github.delete();
  }
});

// The workflow

type Step = {uses?: string; run?: string; shell?: string; with?: Record<string, unknown>; env?: Record<string, unknown>} & Record<string, unknown>;
type Group = string | {group?: unknown; 'cancel-in-progress'?: unknown};
type Shells = {defaults?: {run?: {shell?: string}}; env?: Record<string, unknown>; concurrency?: Group; permissions?: unknown};
type Job = Shells & {name?: string; steps?: Step[]} & Record<string, unknown>;
type Workflow = Shells & {on: unknown; jobs: Record<string, Job>};

const same = (value: unknown, expected: unknown) => JSON.stringify(value) === JSON.stringify(expected);

/** One text for each problem, and none if the workflow is right. What `rightsProblems` and actionlint find is not here. */
function releaseProblems(text: string): string[] {
  const workflow = parsed(text).toJS() as Workflow;
  const problems: string[] = [];
  const triggers = workflow.on as Record<string, Record<string, unknown> | null>;
  if (typeof triggers !== 'object' || !same(Object.keys(triggers), ['pull_request'])) {
    problems.push(`it starts for ${JSON.stringify(workflow.on)}, not only for pull_request`);
  }
  const {branches, types, ...more} = triggers.pull_request ?? {};
  if (!same([branches].flat(), ['release'])) {
    problems.push(`it starts for the branches ${JSON.stringify(branches)}, not only release`);
  }
  if (!same([types].flat().sort(), ['edited', 'opened', 'reopened', 'synchronize'])) {
    problems.push(`it starts for the types ${JSON.stringify(types)}`);
  }
  problems.push(...Object.keys(more).map((key) => `pull_request has ${key}`));

  if (!same(Object.keys(workflow.jobs), ['release'])) {
    problems.push(`its jobs are ${Object.keys(workflow.jobs).join(', ')}, not only release`);
    return problems;
  }
  const job = workflow.jobs.release;
  if ((job.name ?? 'release') !== 'release') {
    problems.push(`the check is called ${job.name}, not release`);
  }
  if (job['runs-on'] !== 'ubuntu-24.04' || job['timeout-minutes'] !== 10) {
    problems.push(`the job has runs-on ${job['runs-on']} and timeout-minutes ${job['timeout-minutes']}, not ubuntu-24.04 and 10`);
  }
  const steps = job.steps ?? [];
  [job, ...steps].forEach((part, index) => {
    for (const key of ['if', 'continue-on-error', 'strategy', 'container', 'needs', 'working-directory'].filter((name) => name in part)) {
      problems.push(`${index === 0 ? 'the job' : `step ${index}`} has ${key}`);
    }
  });

  const groups = [workflow.concurrency, job.concurrency].filter((one) => one !== undefined);
  const [group] = groups.map((one) => (typeof one === 'string' ? {group: one, 'cancel-in-progress': false} : one));
  if (groups.length !== 1 || !/^release-\$\{\{\s*github\.event\.(pull_request\.)?number\s*\}\}$/.test(String(group.group))) {
    problems.push(`the group is ${JSON.stringify(groups)}, not release- and the number of the pull request`);
  } else if (group['cancel-in-progress'] !== true) {
    problems.push('a new commit does not cancel the check of the one before');
  }

  const [checkout, check] = steps;
  if (steps.length !== 2 || checkout.uses === undefined || check.run === undefined) {
    problems.push('its steps are not one checkout and one run');
    return problems;
  }
  const checkoutOfVerify = (parsed(readWorkflow(VERIFY)).toJS() as Workflow).jobs.verify.steps?.find(({uses}) => uses?.startsWith('actions/checkout@'));
  if (checkout.uses !== checkoutOfVerify?.uses) {
    problems.push(`it uses ${checkout.uses}, not the checkout of ${VERIFY}`);
  }
  const {ref, 'fetch-depth': depth, 'persist-credentials': token, ...others} = checkout.with ?? {};
  if (ref !== 'main' && ref !== 'refs/heads/main') {
    problems.push(`the script comes from ${ref}, not from main`);
  }
  if (String(depth) !== '0' || String(token) !== 'false') {
    problems.push(`the checkout has fetch-depth ${depth} and persist-credentials ${token}, not 0 and false`);
  }
  problems.push(...Object.keys(others).map((key) => `the checkout has ${key}`));

  const values = Object.values({...workflow.env, ...job.env, ...check.env});
  if (values.filter((value) => value === COMMIT_OF_THE_PULL_REQUEST).length !== 1 || values.length !== 1) {
    problems.push(`its env has ${JSON.stringify(values)}, not only the last commit of the pull request`);
  }
  if (!check.run.includes(SCRIPT) || /\bgit\b/.test(check.run)) {
    problems.push(`its run does not only call ${SCRIPT}`);
  }
  return problems;
}

/** The step that runs the script, as GitHub does: only `shell: bash` sets `pipefail`. */
async function runStep(text: string, folder: string, commit: string): Promise<Result & {summary: string}> {
  const workflow = parsed(text).toJS() as Workflow;
  const job = workflow.jobs.release;
  const step = job.steps!.find(({run}) => run !== undefined)!;
  const shell = step.shell ?? job.defaults?.run?.shell ?? workflow.defaults?.run?.shell;
  const options = {undefined: ['-e'], bash: ['--noprofile', '--norc', '-eo', 'pipefail']}[String(shell)];
  if (options === undefined) {
    throw new Error(`the step has the shell ${shell}`);
  }
  const outside = realpathSync(mkdtempSync(join(tmpdir(), 'northgate-release-step-')));
  try {
    const file = join(outside, 'step.sh');
    const summary = join(outside, 'summary.md');
    writeFileSync(file, step.run!);
    writeFileSync(summary, '');
    const env = Object.fromEntries(Object.entries({...workflow.env, ...job.env, ...step.env})
      .map(([name, value]) => [name, String(value).replace(COMMIT_OF_THE_PULL_REQUEST, commit)]));
    const result = await execute('/bin/bash', [...options, file], {
      cwd: folder, env: {...ENV, ...env, GITHUB_STEP_SUMMARY: summary, RUNNER_TEMP: outside},
    });
    return {...result, summary: readFileSync(summary, 'utf8')};
  } finally {
    rmSync(outside, {recursive: true, force: true});
  }
}

/** The step with a false script, which writes down its arguments, also says something as an error, and ends with this code. */
async function runWithFalseScript(text: string, code: number, commit = 'c'.repeat(40)): Promise<Result & {summary: string; calls: string}> {
  const folder = realpathSync(mkdtempSync(join(tmpdir(), 'northgate-release-false-')));
  try {
    mkdirSync(join(folder, 'extras/deploy'), {recursive: true});
    writeFileSync(join(folder, SCRIPT), `#!/bin/bash\necho "$# $*" >> calls.txt\necho '# S03: *A title*'\necho 'S04: <b>Another</b>'\necho 'Refused: *why*' >&2\nexit ${code}\n`);
    chmodSync(join(folder, SCRIPT), 0o755);
    const result = await runStep(text, folder, commit);
    const calls = join(folder, 'calls.txt');
    return {...result, calls: existsSync(calls) ? readFileSync(calls, 'utf8') : ''};
  } finally {
    rmSync(folder, {recursive: true, force: true});
  }
}

function release(): string {
  expect(workflowFiles().includes(RELEASE), `.github/workflows/${RELEASE} exists`).toBe(true);
  return readWorkflow(RELEASE);
}

const jobPath = ['jobs', 'release'];
const set = (path: (string | number)[], value: unknown) => (document: Document) => document.setIn(path, document.createNode(value));
const inStep = (index: number, key: string, value: unknown) => set([...jobPath, 'steps', index, key], value);
const inCheckout = (key: string, value: unknown) => set([...jobPath, 'steps', 0, 'with', key], value);

test('E23_AC2 release.yaml checks the last commit of each pull request into release, with the script of main, and can only read', () => {
  const text = release();
  expect(releaseProblems(text)).toEqual([]);
  expect(rightsProblems(text, RELEASE)).toEqual([]);
});

test('E23_AC2 a workflow that runs for something else, checks something else or hides a failure is found', () => {
  const text = release();
  expect(releaseProblems(text)).toEqual([]);
  const run = String(parsed(text).getIn([...jobPath, 'steps', 1, 'run']));
  const broken: [name: string, change: (document: Document) => void, problem: string][] = [
    ['every branch', set(['on', 'pull_request', 'branches'], ['**']), 'for the branches ["**"]'],
    ['also main', set(['on', 'pull_request', 'branches'], ['release', 'main']), 'for the branches ["release","main"]'],
    ['without a branch', (document) => document.deleteIn(['on', 'pull_request', 'branches']), 'for the branches undefined'],
    ['without edited', set(['on', 'pull_request', 'types'], ['opened', 'synchronize', 'reopened']), 'for the types'],
    ['without types', (document) => document.deleteIn(['on', 'pull_request', 'types']), 'for the types undefined'],
    ['also a push', set(['on', 'push'], {branches: ['release']}), 'not only for pull_request'],
    ['the event with rights', (document) => {
      set(['on', 'pull_request_target'], {branches: ['release']})(document);
      document.deleteIn(['on', 'pull_request']);
    }, 'not only for pull_request'],
    ['without documents', set(['on', 'pull_request', 'paths-ignore'], ['**.md']), 'has paths-ignore'],
    ['another name of the check', set([...jobPath, 'name'], 'Check'), 'the check is called Check'],
    ['another job', set(['jobs', 'other'], {'runs-on': 'ubuntu-24.04', steps: [{run: 'true'}]}), 'its jobs are release, other'],
    ['a job that goes on', set([...jobPath, 'continue-on-error'], true), 'the job has continue-on-error'],
    ['a step that goes on', inStep(1, 'continue-on-error', true), 'step 2 has continue-on-error'],
    ['a job that is skipped', set([...jobPath, 'if'], "github.head_ref == 'main'"), 'the job has if'],
    ['a step that is skipped', inStep(1, 'if', 'false'), 'step 2 has if'],
    ['without a limit of time', (document) => document.deleteIn([...jobPath, 'timeout-minutes']), 'timeout-minutes undefined'],
    ['one group for all', (document) => {
      document.deleteIn([...jobPath, 'concurrency']);
      set(['concurrency'], {group: 'release', 'cancel-in-progress': true})(document);
    }, 'the group is'],
    ['nothing is cancelled', (document) => {
      document.deleteIn([...jobPath, 'concurrency']);
      set(['concurrency'], {group: 'release-${{ github.event.pull_request.number }}'})(document);
    }, 'does not cancel'],
    ['the script of the pull request', inCheckout('ref', COMMIT_OF_THE_PULL_REQUEST), 'the script comes from ${{'],
    ['the script of the merge', (document) => document.deleteIn([...jobPath, 'steps', 0, 'with', 'ref']), 'the script comes from undefined'],
    ['another repository', inCheckout('repository', '${{ github.event.pull_request.head.repo.full_name }}'), 'the checkout has repository'],
    ['only one commit', inCheckout('fetch-depth', 1), 'has fetch-depth 1'],
    ['another checkout', inStep(0, 'uses', `actions/checkout@${'0'.repeat(40)}`), 'not the checkout of verify.yaml'],
    ['the commit of the merge', (document) => {
      document.deleteIn(['env']);
      document.deleteIn([...jobPath, 'env']);
      inStep(1, 'env', {COMMIT: '${{ github.sha }}'})(document);
    }, 'its env has ["${{ github.sha }}"]'],
    ['gets other code before', inStep(1, 'run', `git checkout "$COMMIT"\n${run}`), 'does not only call'],
  ];
  for (const [name, change, problem] of broken) {
    expect.soft(releaseProblems(changed(text, change)), name).toEqual(expect.arrayContaining([expect.stringContaining(problem)]));
  }
});

test('E23_AC2 E23_AC3 the step fails when the script fails, and the log and the summary always show all that the script says', async () => {
  const text = release();
  for (const code of [1, 0]) {
    const result = await runWithFalseScript(text, code);
    expect(result.code, result.output).toBe(code);
    expect(result.calls).toBe(`1 ${'c'.repeat(40)}\n`);
    for (const line of ['# S03: *A title*', 'S04: <b>Another</b>', 'Refused: *why*']) {
      expect(LINES(result.output), `the log with ${code}`).toContain(line);
    }
    // Four spaces: GitHub shows the line as text, not as a title.
    expect(result.summary, `the summary with ${code}`).toBe('    # S03: *A title*\n    S04: <b>Another</b>\n    Refused: *why*\n');
  }
});

test('E23_AC2 without a commit from GitHub the script gets an empty argument, not none', async () => {
  const text = release();
  expect((await runWithFalseScript(text, 1)).calls).toBe(`1 ${'c'.repeat(40)}\n`);
  expect((await runWithFalseScript(text, 1, '')).calls).toBe('1 \n');
});

test('E23_AC2 a step that hides the failure of the script in a pipe is found', async () => {
  const hidden = changed(release(), (document) => {
    document.deleteIn(['defaults']);
    document.deleteIn([...jobPath, 'defaults']);
    document.deleteIn([...jobPath, 'steps', 1, 'shell']);
    inStep(1, 'run', `${SCRIPT} "$COMMIT" | tee -a "$GITHUB_STEP_SUMMARY"\n`)(document);
  });
  expect((await runWithFalseScript(hidden, 1)).code).toBe(0);
  const right = changed(hidden, inStep(1, 'shell', 'bash'));
  expect((await runWithFalseScript(right, 1)).code).toBe(1);
});

test('E23_AC2 E23_AC3 the step with the real script shows the release in the summary, and is red for another commit', async () => {
  const text = release();
  await twoCommitsAndOneMigration();
  const last = await repository.git('rev-parse', 'refs/remotes/origin/main');
  const direct = await repository.check(last);
  expectPassed(direct);
  const passed = await runStep(text, repository.path, last);
  expect(passed.code, passed.output).toBe(0);
  expect(passed.summary).toBe(direct.output.replace(/^(?=.)/gm, '    '));
  expect(passed.summary).toContain('S04: A new table');
  expect(passed.summary).toContain('V2__second.sql');

  const other = await repository.after(last, 'S05: Only in its branch', {'app.txt': 'five\n'});
  await repository.git('checkout', '--quiet', '--detach', last);
  const refused = await runStep(text, repository.path, other);
  expect(refused.code, refused.output).toBe(1);
  expect(refused.output).toMatch(NOT_IN_MAIN);
  expect(refused.summary).toMatch(/^ {4}.*not in main\b/m);
  expect(refused.summary).not.toContain('S04: A new table');
});

// The job deploy

const namesProduction = (calls: Call[]) => calls.filter((call) => JSON.stringify(call).includes('deployed/prod'));

test('E23_AC4 a push to release writes three images in deployed/prod, all with the tag release and its whole commit, and no other tag gets there', async () => {
  test.setTimeout(2 * 60_000);
  const github = new DeployJob();
  try {
    const {merged, released} = github;
    expect(github.runs({...push('release', 1), sha: released})).toBe(true);
    const before = github.refs();
    for (const tag of [`main-${released}`, `main-${merged}`, `release-${merged}`, `release-${released.slice(0, 12)}`, released, 'release']) {
      const refused = await github.release(tag);
      expect(refused.code, `${tag}: ${refused.output}`).toBe(1);
      expect(github.refs(), tag).toEqual(before);
    }
    const result = await github.release();
    expect(result.code, result.output).toBe(0);
    expect(namesProduction(result.calls)).not.toEqual([]);
    expect(github.tags('prod')).toEqual(Array(3).fill(`release-${released}`));
  } finally {
    github.delete();
  }
});

test('E23_AC4 no other run writes in deployed/prod: one of main has no call with that name, and the others do not start the job', async () => {
  test.setTimeout(2 * 60_000);
  const github = new DeployJob();
  try {
    const {merged, released} = github;
    const release = await github.release();
    expect(release.code, release.output).toBe(0);
    expect(namesProduction(release.calls)).not.toEqual([]);
    const {'refs/heads/deployed/dev': _, ...before} = github.refs();

    const others: [name: string, run: Run][] = [
      ['a pull request from main into release', pullRequest(1, 1, 'main', 'release')],
      ['a pull request from release into main', pullRequest(1, 1, 'release', 'main')],
      ['a tag called release', {...push('release', 1), ref: 'refs/tags/release'}],
      ['a push to release/1', push('release/1', 1)],
      ['a push to deployed/prod', push('deployed/prod', 1)],
      ['a push to another branch', push('feature', 1)],
    ];
    for (const [name, run] of others) {
      expect(github.runs({...run, sha: released}), name).toBe(false);
    }

    // Before E22 the job does not start for main. After it, it writes in deployed/dev.
    const main = {...push('main', 1), sha: merged};
    if (github.runs(main)) {
      const result = await github.run(main, `main-${merged}`);
      expect(result.code, result.output).toBe(0);
      expect(namesProduction(result.calls)).toEqual([]);
      expect(github.tags('dev')).toEqual(Array(3).fill(`main-${merged}`));
    }
    const {'refs/heads/deployed/dev': __, ...after} = github.refs();
    expect(after).toEqual(before);
  } finally {
    github.delete();
  }
});
