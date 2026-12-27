import {expect, test} from '@playwright/test';
import type {Document} from 'yaml';
import {
  actionlint, changed, ENVIRONMENT, EXCEPTIONS, OTHER_JOBS, parsed, readWorkflow, rightsProblems, stepProblems, triggerProblems, VERIFY, verifyStep,
  workflowFiles,
} from './workflows';

/*
 * The workflows of GitHub, without GitHub. Each check is also proven here with the real `verify.yaml` and one thing broken in it:
 * a check that finds nothing in a broken file would prove nothing about the right one.
 */

/** The first use of `actionlint` downloads its image. */
const DOWNLOAD = 3 * 60_000;

/** `main` and `release`, where the newest commit of each push keeps its own run. */
const KEEPS_EACH = "(github.ref == 'refs/heads/main' || github.ref == 'refs/heads/release')";
const BRANCH_AND_COMMIT = "format('{0}:{1}', github.ref, github.sha)";
const STORY_GROUP = `verify-\${{ ${KEEPS_EACH} && ${BRANCH_AND_COMMIT} || github.ref }}`;

type Broken = [name: string, change: (document: Document) => void, problem: string];

/** Puts a step before the one that runs `./verify.sh`. */
function before(document: Document, step: object): void {
  const [jobs, job, steps, index] = verifyStep(document);
  const all = document.getIn([jobs, job, steps]) as {items: unknown[]};
  all.items.splice(index, 0, document.createNode(step));
}

const jobOf = (document: Document) => verifyStep(document).slice(0, 2);
const set = (path: string[], value: unknown) => (document: Document) => document.setIn(path, document.createNode(value));
const setInJob = (key: string, value: unknown) => (document: Document) => document.setIn([...jobOf(document), key], document.createNode(value));
/** In the place of every group that is there, also of one in the job. */
const setConcurrency = (value: unknown) => (document: Document) => {
  document.deleteIn([...jobOf(document), 'concurrency']);
  document.set('concurrency', document.createNode(value));
};
/** In the step that uses this action. */
const setInAction = (action: string, key: string, value: unknown) => (document: Document) => {
  const steps = [...jobOf(document), 'steps'];
  const index = (parsed(document.toString()).getIn(steps) as {toJSON(): {uses?: string}[]}).toJSON()
    .findIndex(({uses}) => uses?.startsWith(`${action}@`));
  expect(index, `a step that uses ${action}`).toBeGreaterThanOrEqual(0);
  document.setIn([...steps, index, key], document.createNode(value));
};
const setInStep = (key: string, value: unknown) => (document: Document) => document.setIn([...verifyStep(document), key], document.createNode(value));

function expectFound(broken: Broken[], check: (text: string) => string[]): void {
  const right = readWorkflow(VERIFY);
  expect(check(right)).toEqual([]);
  for (const [name, change, problem] of broken) {
    expect.soft(check(changed(right, change)), name).toEqual(expect.arrayContaining([expect.stringContaining(problem)]));
  }
}

test('E05_AC1 verify.yaml runs ./verify.sh on ubuntu-24.04 for every branch and pull request, also release, and for no tag', () => {
  expect(triggerProblems(readWorkflow(VERIFY))).toEqual([]);
});

test('E05_AC1 a workflow that leaves out a change is found', () => {
  expectFound([
    ['only main', set(['on', 'push'], {branches: ['main']}), 'push of the branch feature does not start it'],
    ['only branches without a slash', set(['on', 'push'], {branches: ['*']}), 'push of the branch feature/with/slash does not start it'],
    ['no push to release', set(['on', 'push'], {'branches-ignore': ['release']}), 'push of the branch release does not start it'],
    ['no push to release, with a pattern', set(['on', 'push'], {branches: ['**', '!release']}), 'push of the branch release does not start it'],
    ['no pull request into release', set(['on', 'pull_request'], {'branches-ignore': ['release']}),
      'pull_request of the branch release does not start it'],
    ['no pull request into main', set(['on', 'pull_request'], {'branches-ignore': ['main']}), 'pull_request of the branch main does not start it'],
    ['every tag, without a filter', set(['on', 'push'], null), 'the tag v1.0.0 starts it'],
    ['every tag, with its filter', set(['on', 'push'], {branches: ['**'], tags: ['**']}), 'the tag v1.0.0 starts it'],
    ['some tags', set(['on', 'push'], {branches: ['**'], tags: ['v*']}), 'the tag v1.0.0 starts it'],
    ['every tag but some', set(['on', 'push'], {branches: ['**'], 'tags-ignore': ['v*']}), 'the tag release starts it'],
    ['a new tag', set(['on', 'create'], null), 'the tag v1.0.0 starts it'],
    ['only tags', set(['on', 'push'], {tags: ['v*']}), 'push of the branch main does not start it'],
    ['without documents', set(['on', 'push'], {branches: ['**'], 'paths-ignore': ['**.md']}), 'push has paths-ignore'],
    ['no pull requests', (document) => document.deleteIn(['on', 'pull_request']), 'pull_request does not start it'],
    ['only new pull requests', set(['on', 'pull_request'], {types: ['opened']}), 'when it is synchronize'],
    ['another system', setInJob('runs-on', 'ubuntu-latest'), 'does not run on ubuntu-24.04'],
    ['a container', setInJob('container', 'ubuntu:26.04'), 'does not run on ubuntu-24.04'],
    ['another name', setInJob('name', 'Everything'), 'the check is called Everything'],
    ['another job name', (document) => {
      const job = document.getIn(jobOf(document));
      document.deleteIn(jobOf(document));
      document.setIn(['jobs', 'checks'], job);
    }, 'the job is called checks'],
    ['a matrix', setInJob('strategy', {matrix: {java: [25]}}), 'has a strategy'],
    ['one run at a time', setConcurrency({group: '${{ github.workflow }}-${{ github.ref }}', 'cancel-in-progress': false}),
      'two commits of main are in the same concurrency group'],
    ['one run at a time in the job', setInJob('concurrency', 'verify-${{ github.ref }}'), 'two commits of main are in the same concurrency group'],
    ['the commit is only in the group of main',
      setConcurrency({group: "${{ github.ref == 'refs/heads/main' && github.sha || github.ref }}", 'cancel-in-progress': true}),
      'two commits of release are in the same concurrency group'],
    ['the commit without the branch', setConcurrency({group: `\${{ ${KEEPS_EACH} && github.sha || github.ref }}`, 'cancel-in-progress': true}),
      'in the same concurrency group: main and release'],
    ['the branch that a pull request comes from', setConcurrency({group: '${{ github.head_ref || github.ref_name }}', 'cancel-in-progress': true}),
      'in the same concurrency group: main and pull request 3 from main into release'],
    ['a group for each commit', setConcurrency({group: `\${{ ${BRANCH_AND_COMMIT} }}`, 'cancel-in-progress': true}),
      'a new push to a branch does not cancel the run of the one before'],
    ['a group for each commit of a pull request',
      setConcurrency({
        group: `\${{ (github.event_name == 'pull_request' || ${KEEPS_EACH}) && ${BRANCH_AND_COMMIT} || github.ref }}`, 'cancel-in-progress': true,
      }), 'a new push to a pull request does not cancel the run of the one before: feature into main'],
    ['a group for each commit of a pull request into release',
      setConcurrency({
        group: `\${{ (github.base_ref == 'release' || ${KEEPS_EACH}) && ${BRANCH_AND_COMMIT} || github.ref }}`, 'cancel-in-progress': true,
      }), 'a new push to a pull request does not cancel the run of the one before: main into release'],
    ['a group for each commit of every branch that starts with release',
      setConcurrency({
        group: `\${{ (github.ref == 'refs/heads/main' || startsWith(github.ref, 'refs/heads/release')) && ${BRANCH_AND_COMMIT} || github.ref }}`,
        'cancel-in-progress': true,
      }), 'a new push to a branch does not cancel the run of the one before: release/1'],
    ['nothing is cancelled', setConcurrency({group: STORY_GROUP, 'cancel-in-progress': false}),
      'a new push to a branch does not cancel the run of the one before'],
    ['no groups', setConcurrency(undefined), 'a new push to a branch does not cancel the run of the one before'],
    ['one group for every branch',
      setConcurrency({group: `\${{ ${KEEPS_EACH} && ${BRANCH_AND_COMMIT} || 'branch' }}`, 'cancel-in-progress': true}),
      'in the same concurrency group: feature and other'],
    ['a group that is also the name of a branch',
      setConcurrency({group: STORY_GROUP.replace('{0}:{1}', '{0}-{1}'), 'cancel-in-progress': true}),
      `in the same concurrency group: main and main-${'1'.repeat(40)}`],
    ['a group that is also the name of a branch, for release',
      setConcurrency({group: STORY_GROUP.replace('{0}:{1}', '{0}-{1}'), 'cancel-in-progress': true}),
      `in the same concurrency group: release and release-${'1'.repeat(40)}`],
    ['a group that another workflow can have', setConcurrency({group: STORY_GROUP.replace('verify-', ''), 'cancel-in-progress': true}),
      'does not start with verify-: main'],
    ['a group that another workflow can have, only for pull requests',
      setConcurrency({group: `\${{ github.event_name == 'pull_request' && github.ref || format('verify-{0}', github.ref) }}`, 'cancel-in-progress': true}),
      'does not start with verify-: pull request 1'],
    ['no limit of time', (document) => document.deleteIn([...jobOf(document), 'timeout-minutes']), 'has timeout-minutes undefined'],
    ['a limit that is too short', setInJob('timeout-minutes', 59), 'has timeout-minutes 59'],
    ['a limit that is too long', setInJob('timeout-minutes', 121), 'has timeout-minutes 121'],
    ['a limit that is not known', setInJob('timeout-minutes', '${{ fromJSON(vars.LIMIT) }}'), 'has timeout-minutes ${{'],
  ], triggerProblems);
});

test('E05_AC1 other ways to write the same are right', () => {
  const right: [name: string, change: (document: Document) => void][] = [
    ['the group of the story', setConcurrency({group: STORY_GROUP, 'cancel-in-progress': true})],
    ['pull requests into every branch, written', set(['on', 'pull_request'], {branches: ['**']})],
    ['the shortest limit of time', setInJob('timeout-minutes', 60)],
    ['the longest limit of time', setInJob('timeout-minutes', 120)],
    ['no tag, written', set(['on', 'push'], {branches: ['**'], 'tags-ignore': ['**']})],
  ];
  for (const [name, change] of right) {
    expect.soft(triggerProblems(changed(readWorkflow(VERIFY), change)), name).toEqual([]);
  }
});

test('E05_AC2 verify.yaml only gets the code, installs, and runs ./verify.sh once, and nothing hides its failure', () => {
  expect(stepProblems(readWorkflow(VERIFY))).toEqual([]);
});

test('E05_AC2 a check that is only in the workflow, or a failure that is hidden, is found', () => {
  expectFound([
    ['a check of its own', (document) => before(document, {run: 'npm test'}), 'runs "npm test"'],
    ['a check after an installation', (document) => before(document, {run: 'npm ci && npm run lint'}), 'runs "npm run lint"'],
    ['an installation that may fail', (document) => before(document, {run: 'sudo apt-get install -y fonts-roboto || true'}), '|| true'],
    ['a script', (document) => before(document, {run: './run.sh'}), 'runs "./run.sh"'],
    ['twice', (document) => before(document, {run: './verify.sh'}), 'runs 2 times'],
    ['one part', setInStep('run', './verify.sh backend'), 'runs 0 times'],
    ['a hidden result', setInStep('run', './verify.sh || true'), 'runs 0 times'],
    ['something after it', setInStep('run', './verify.sh\necho done\n'), 'runs 0 times'],
    ['another action', (document) => before(document, {uses: `actions/upload-artifact@${'0'.repeat(40)}`}), 'uses actions/upload-artifact'],
    ['a step that goes on', setInStep('continue-on-error', true), 'has continue-on-error'],
    ['a job that goes on', setInJob('continue-on-error', '${{ true }}'), 'has continue-on-error'],
    ['a step with a condition', setInStep('if', "github.event_name == 'push'"), 'has an if'],
    ['a job with a condition', setInJob('if', false), 'has an if'],
    ['a shell that goes on', setInStep('shell', 'bash {0} || true'), 'has the shell'],
    ['another job', (document) => document.setIn(['jobs', 'lint'], document.createNode({steps: [{run: 'npm run lint'}]})), 'step 1 of lint runs'],
  ], stepProblems);
});

test('E05_AC2 a run with other settings, other code or other programs, or one that GitHub can skip, is found', () => {
  const noTests = {MAVEN_ARGS: '-DskipTests'};
  const checkout = (more: object) => setInAction('actions/checkout', 'with', {'persist-credentials': false, ...more});
  expectFound([
    ['settings of the workflow', set(['env'], noTests), 'the workflow sets MAVEN_ARGS'],
    ['settings of the job', setInJob('env', noTests), 'the job verify sets MAVEN_ARGS'],
    ['settings of the step', setInStep('env', noTests), 'of verify sets MAVEN_ARGS'],
    ['settings of an installation', setInAction('actions/setup-java', 'env', noTests), 'step 2 of verify sets MAVEN_ARGS'],
    ['settings that are not known', setInJob('env', '${{ fromJSON(vars.ALL) }}'), 'the job verify sets ${{'],
    ['another commit', checkout({ref: 'main'}), 'the checkout of verify has ref'],
    ['another repository', checkout({repository: 'a/b'}), 'the checkout of verify has repository'],
    ['another folder', checkout({path: 'app'}), 'the checkout of verify has path'],
    ['a job that waits for another one', (document) => {
      document.setIn(['jobs', 'before'], document.createNode({'runs-on': 'ubuntu-24.04', steps: [{run: 'npm ci'}]}));
      setInJob('needs', 'before')(document);
    }, 'the job verify needs another job'],
    ['another Java', setInAction('actions/setup-java', 'with', {distribution: 'temurin', 'java-version': 21}), 'has java-version 21, not 25'],
    ['another Node', setInAction('actions/setup-node', 'with', {'node-version': 22}), 'has node-version 22, not 24'],
    ['the Java of the machine', (document) => {
      const [jobs, job, steps] = verifyStep(document);
      document.deleteIn([jobs, job, steps, 1]);
    }, 'has java-version undefined, not 25'],
  ], stepProblems);
});

test('E05_AC2 only a name of the list may be set for ./verify.sh', () => {
  const both = changed(readWorkflow(VERIFY), setInStep('env', {NORTHGATE_EXAMPLE: '1', MAVEN_ARGS: '-DskipTests'}));
  expect(stepProblems(both, OTHER_JOBS, [...ENVIRONMENT, 'NORTHGATE_EXAMPLE'])).toEqual([expect.stringContaining('sets MAVEN_ARGS')]);
});

test('E05_AC3 every workflow can only read the code, uses no secret and has actions with a full commit SHA', () => {
  expect(workflowFiles()).toContain(VERIFY);
  for (const file of workflowFiles()) {
    expect.soft(rightsProblems(readWorkflow(file), file), file).toEqual([]);
  }
});

test('E05_AC3 a workflow with more rights, a secret, a tag or a text from outside is found', () => {
  const SHA = '0'.repeat(40);
  const job = (value: object) => (document: Document) => document.setIn(['jobs', 'other'], document.createNode(value));
  const checkout = (document: Document) => {
    const steps = [...jobOf(document), 'steps'];
    const index = (parsed(document.toString()).getIn(steps) as {toJSON(): {uses?: string}[]}).toJSON()
      .findIndex(({uses}) => uses?.startsWith('actions/checkout@'));
    return [...steps, index];
  };
  expectFound([
    ['write-all', set(['permissions'], 'write-all'), 'the permissions of the workflow are "write-all"'],
    ['read-all', set(['permissions'], 'read-all'), 'the permissions of the workflow are "read-all"'],
    ['one more', set(['permissions'], {contents: 'read', packages: 'write'}), 'the permissions of the workflow are'],
    ['no permissions, which are the ones of the repository', (document) => document.delete('permissions'), 'the permissions of the workflow are undefined'],
    ['a job with write-all', setInJob('permissions', 'write-all'), 'asks for write-all'],
    ['a job that writes', setInJob('permissions', {contents: 'write'}), 'asks for contents: write'],
    ['pull_request_target', set(['on', 'pull_request_target'], null), 'pull_request_target starts it'],
    ['a secret', setInStep('env', {TOKEN: '${{ secrets.SONAR_TOKEN }}'}), 'uses a secret: secrets.SONAR_TOKEN'],
    ['a secret for every job', set(['env'], {TOKEN: '${{ secrets.SONAR_TOKEN }}'}), 'the workflow uses a secret'],
    ['every secret', setInStep('env', {ALL: '${{ toJSON(secrets) }}'}), 'uses a secret'],
    ['a secret by its name', setInStep('env', {TOKEN: "${{ secrets['SONAR_TOKEN'] }}"}), 'uses a secret'],
    ['the token of the workflow', setInStep('env', {TOKEN: '${{ github.token }}'}), 'uses a secret: github.token'],
    ['the secrets for another workflow', job({uses: `a/b/.github/workflows/c.yaml@${SHA}`, secrets: 'inherit'}), 'gives its secrets'],
    ['the token stays', (document) => document.deleteIn([...checkout(document), 'with', 'persist-credentials']), 'leaves the token'],
    ['the token stays, written', (document) => document.setIn([...checkout(document), 'with', 'persist-credentials'], true), 'leaves the token'],
    ['a tag', (document) => before(document, {uses: 'actions/setup-node@v7.2.0'}), 'actions/setup-node@v7.2.0 does not have a full commit SHA'],
    ['a short SHA', (document) => before(document, {uses: 'actions/setup-node@8fccf15'}), 'does not have a full commit SHA'],
    ['an action without its version', (document) => before(document, {uses: `actions/setup-node@${SHA}`}), 'does not have its version in a comment'],
    ['a workflow with a tag', job({uses: 'a/b/.github/workflows/c.yaml@main'}), 'does not have a full commit SHA'],
    ['the name of a branch', (document) => before(document, {run: 'echo "${{ github.ref_name }}"'}), 'has a text from outside in its run: github.ref_name'],
    ['the title of a pull request', (document) => before(document, {run: 'echo "${{ github.event.pull_request.title }}"'}), 'has a text from outside'],
    ['a text from outside through env', (document) => before(document, {run: 'echo "${{ env.TITLE }}"'}), 'has a text from outside'],
  ], (text) => rightsProblems(text, VERIFY));
});

test('E05_AC3 an exception is only for its file, its job and its right', () => {
  const [, id] = verifyStep(parsed(readWorkflow(VERIFY)));
  const asks = changed(readWorkflow(VERIFY), (document) => {
    setInJob('permissions', {contents: 'read', packages: 'write'})(document);
    setInStep('env', {TOKEN: '${{ secrets.SONAR_TOKEN }}'})(document);
  });
  const more = {permissions: {packages: 'write'}, secrets: ['SONAR_TOKEN']};
  // On top of the real ones, which another job of the same file needs.
  const inVerify = (jobs: object) => ({...EXCEPTIONS, [VERIFY]: {...EXCEPTIONS[VERIFY], ...jobs}});
  expect(rightsProblems(asks, VERIFY, inVerify({[id]: more}))).toEqual([]);
  expect(rightsProblems(asks, VERIFY, {...EXCEPTIONS, 'other.yaml': {[id]: more}})).toHaveLength(2);
  expect(rightsProblems(asks, VERIFY, inVerify({other: more}))).toHaveLength(2);
  expect(rightsProblems(asks, VERIFY, inVerify({[id]: {permissions: {packages: 'read'}, secrets: ['OTHER']}}))).toHaveLength(2);
});

test('E05_AC2 E05_AC3 every exception is for a job that exists', () => {
  const jobsOf = (file: string) => Object.keys(parsed(readWorkflow(file)).toJS().jobs);
  expect(jobsOf(VERIFY)).toEqual(expect.arrayContaining(OTHER_JOBS));
  for (const [file, jobs] of Object.entries(EXCEPTIONS)) {
    expect(jobsOf(file), file).toEqual(expect.arrayContaining(Object.keys(jobs)));
  }
});

test('E05_AC4 actionlint finds nothing in any workflow', async () => {
  test.setTimeout(DOWNLOAD);
  expect(workflowFiles()).toContain(VERIFY);
  for (const file of workflowFiles()) {
    const result = await actionlint(readWorkflow(file));
    expect.soft(result.code, `${file}\n${result.output}`).toBe(0);
  }
});

test('E05_AC4 actionlint finds a wrong key, the name of a branch in a run, and a mistake in a script', async () => {
  test.setTimeout(DOWNLOAD);
  const broken: Broken[] = [
    ['a wrong key', setInJob('runs_on', 'ubuntu-24.04'), 'runs_on'],
    ['the name of a branch', (document) => before(document, {run: 'echo "${{ github.head_ref }}"'}), 'github.head_ref'],
    ['a mistake in a script', (document) => before(document, {run: 'cd $HOME'}), 'SC2086'],
  ];
  for (const [name, change, problem] of broken) {
    const result = await actionlint(changed(readWorkflow(VERIFY), change));
    expect.soft(result.code, `${name}\n${result.output}`).toBe(1);
    expect.soft(result.output, name).toContain(problem);
  }
});
