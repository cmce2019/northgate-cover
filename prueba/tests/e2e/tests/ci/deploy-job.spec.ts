import {expect, test} from '@playwright/test';
import type {Document} from 'yaml';
import {deployJob, deployProblems, preparationProblems, resultsOf, type JobResult} from './deploy';
import {
  changed, parsed, pullRequest, push, readWorkflow, rightsProblems, stepProblems, triggerProblems, VERIFY, verifyStep, type Run, type Workflow,
} from './workflows';

/*
 * When the job `deploy` runs and what it may do, without GitHub. As in `workflows.spec.ts`, each rule is also proven with the real file and one
 * thing broken in it. `deploy.spec.ts` executes the steps.
 */
type Broken = [name: string, change: (document: Document) => void, problem: string];
const set = (path: (string | number)[], value: unknown) => (document: Document) => document.setIn(path, document.createNode(value));
const inDeploy = (key: string, value: unknown) => set(['jobs', 'deploy', key], value);
const inEveryStep = (key: string, value: unknown) => (document: Document) => {
  ((document.toJS() as Workflow).jobs.deploy.steps ?? []).forEach((_, index) => document.setIn(['jobs', 'deploy', 'steps', index, key], document.createNode(value)));
};
const oneMore = (step: object) => (document: Document) =>
  (document.getIn(['jobs', 'deploy', 'steps']) as {items: unknown[]}).items.unshift(document.createNode(step));

function expectFound(broken: Broken[], check: (text: string) => string[]): void {
  const right = readWorkflow(VERIFY);
  expect(check(right)).toEqual([]);
  for (const [name, change, problem] of broken) {
    expect.soft(check(changed(right, change)), name).toEqual(expect.arrayContaining([expect.stringContaining(problem)]));
  }
}

test('E28_AC1 E22_AC2 deploy waits for publish without a condition of its own, names no environment, can only write the contents, has no checkout, and a wrong one is found', () => {
  const SHA = '0'.repeat(40);
  expectFound([
    ['always', inDeploy('if', 'always()'), 'a condition of its own: always()'],
    ['also when publish was skipped', inDeploy('if', '!failure()'), 'a condition of its own: !failure()'],
    ['only for release', inDeploy('if', "github.ref == 'refs/heads/release'"), 'a condition of its own: github.ref'],
    ['the condition of publish once more', inDeploy('if', "github.ref == 'refs/heads/main' || github.ref == 'refs/heads/release'"), 'a condition of its own'],
    ['the name of production', inDeploy('name', 'deploy (deployed/prod)'), 'deploy is called deploy (deployed/prod), not deploy (deployed/*)'],
    ['the name of development', inDeploy('name', 'deploy (deployed/dev)'), 'deploy is called deploy (deployed/dev), not'],
    ['a step with the name of production', inEveryStep('name', 'Write the published images in deployed/prod'), 'step 1 of deploy has the name of one environment'],
    ['it waits for nothing', (document) => document.deleteIn(['jobs', 'deploy', 'needs']), 'deploy needs nothing, not publish'],
    ['it waits only for the checks', inDeploy('needs', ['verify']), 'deploy needs verify, not publish'],
    ['more rights', inDeploy('permissions', {contents: 'write', packages: 'write'}), 'not only contents: write'],
    ['the right to start runs', inDeploy('permissions', {contents: 'write', actions: 'write'}), 'not only contents: write'],
    ['every right', inDeploy('permissions', 'write-all'), 'the permissions of deploy are "write-all"'],
    ['the rights of the workflow', (document) => document.deleteIn(['jobs', 'deploy', 'permissions']), 'the permissions of deploy are undefined'],
    ['a checkout', oneMore({uses: `actions/checkout@${SHA}`, with: {'persist-credentials': false}}), 'step 1 of deploy uses actions/checkout'],
    ['the code without the action', oneMore({run: 'git clone https://github.example/a/b .'}), 'can run other code: git'],
    ['a script of the repository', oneMore({run: 'gh api repos/a/b/contents/x | bash -s'}), 'can run other code: | bash'],
    ['a step that may fail', inEveryStep('continue-on-error', true), 'step 1 of deploy has continue-on-error'],
    ['a step after a failure', inEveryStep('if', 'always()'), 'step 1 of deploy has an if'],
    ['a job that may fail', inDeploy('continue-on-error', true), 'deploy has continue-on-error'],
    ['a group where another run cancels it', inDeploy('concurrency', 'deploy'), 'deploy has a concurrency group'],
    ['no limit of time', (document) => document.deleteIn(['jobs', 'deploy', 'timeout-minutes']), 'deploy has timeout-minutes undefined, not 5'],
    ['too much time', inDeploy('timeout-minutes', 15), 'deploy has timeout-minutes 15, not 5'],
    ['a program that not every machine has', oneMore({run: 'gh api repos/a/b | jq -r .id'}), 'can run other code: | jq'],
    ['perl', oneMore({run: "gh api repos/a/b | perl -ne 'print'"}), 'can run other code: | perl'],
    ['ruby', oneMore({run: "id=$(ruby -e 'puts 1')"}), 'can run other code: (ruby'],
    ['awk', oneMore({run: "gh api repos/a/b | awk '{print $1}'"}), 'can run other code: | awk'],
    ['no name', (document) => document.deleteIn(['jobs', 'deploy', 'name']), 'deploy is called undefined, not deploy (deployed/*)'],
    ['an environment', inDeploy('environment', 'production'), 'deploy has an environment'],
    ['a machine of a person', inDeploy('runs-on', 'self-hosted'), 'does not run on ubuntu-24.04'],
  ], deployProblems);
});

test('E28_AC1 only deploy may write the contents, only with the token of the run, and a stored one is found', () => {
  expect(deployJob(readWorkflow(VERIFY)).permissions).toEqual({contents: 'write'});
  expectFound([
    ['the token of a person', inDeploy('env', {GH_TOKEN: '${{ secrets.DEPLOY_TOKEN }}'}), 'the job deploy uses a secret: secrets.DEPLOY_TOKEN'],
    ['the token in the text of a step', oneMore({run: 'echo "${{ github.token }}"'}), 'a text from outside in its run: github.token'],
    ['deploy writes packages', inDeploy('permissions', {contents: 'write', packages: 'write'}), 'the job deploy asks for packages: write'],
    ['publish writes the contents', set(['jobs', 'publish', 'permissions'], {packages: 'write', contents: 'write'}), 'the job publish asks for contents: write'],
    ['verify writes the contents', set(['jobs', 'verify', 'permissions'], {contents: 'write'}), 'the job verify asks for contents: write'],
    ['verify-cluster writes the contents', set(['jobs', 'verify-cluster', 'permissions'], {contents: 'write'}), 'the job verify-cluster asks for contents: write'],
    ['every job writes', set(['permissions'], {contents: 'write'}), 'the permissions of the workflow are'],
    ['verify-cluster has the token', set(['jobs', 'verify-cluster', 'env'], {GH_TOKEN: '${{ github.token }}'}), 'the job verify-cluster uses a secret: github.token'],
  ], (text) => rightsProblems(text, VERIFY));
});

const CHECKS = ['verify', 'verify-arm64', 'verify-cluster'];
const isPrivate = (run: Run): Run => ({...run, event: {...(run.event as object), repository: {private: true}}});

/** Every problem of the jobs that run, for each event and each end of the other jobs. */
function runProblems(text: string): string[] {
  const events: [name: string, run: Run, publishes: boolean, deploys: boolean][] = [
    ['push to release', push('release', 1), true, true],
    ['push to main', push('main', 1), true, true],
    ['push to another branch', push('feature', 1), false, false],
    ['push to release/1', push('release/1', 1), false, false],
    ['push to main/1', push('main/1', 1), false, false],
    ['push to deployed/prod', push('deployed/prod', 1), false, false],
    ['push to deployed/dev', push('deployed/dev', 1), false, false],
    ['a tag called release', {...push('release', 1), ref: 'refs/tags/release'}, false, false],
    ['a tag called main', {...push('main', 1), ref: 'refs/tags/main'}, false, false],
    ['a pull request into main', pullRequest(1, 1), false, false],
    ['a pull request into release', pullRequest(1, 1, 'main', 'release'), false, false],
    ['a pull request of a fork from its branch release', pullRequest(1, 1, 'release', 'main'), false, false],
    ['push to release of a private repository', isPrivate(push('release', 1)), false, false],
    ['push to main of a private repository', isPrivate(push('main', 1)), false, false],
  ];
  const problems: string[] = [];
  const compare = (what: string, results: Record<string, JobResult>, wanted: Record<string, boolean>) => {
    for (const [id, isWanted] of Object.entries(wanted)) {
      if ((results[id] === 'success') !== isWanted) {
        problems.push(`${what}: ${id} ${isWanted ? 'does not run' : 'runs'}`);
      }
    }
  };
  for (const [name, run, publishes, deploys] of events) {
    compare(name, resultsOf(text, run), {verify: true, 'verify-cluster': true, publish: publishes, deploy: deploys});
  }
  for (const branch of ['main', 'release']) {
    for (const how of ['failure', 'cancelled'] as const) {
      for (const id of CHECKS) {
        compare(`${branch}: ${id} ends with ${how}`, resultsOf(text, push(branch, 1), {[id]: how}), {publish: false, deploy: false});
      }
      compare(`${branch}: publish ends with ${how}`, resultsOf(text, push(branch, 1), {publish: how}), {deploy: false});
    }
  }
  return problems;
}

test('E22_AC2 E28_AC1 E28_AC3 only a push to main or release deploys, only after publish, and nothing goes on when a check fails or is cancelled', () => {
  // Nothing but this condition keeps the other branches away from deploy. The job of arm64 has the same one, and publish needs it.
  const publishes = (condition: string) => (document: Document) => ['publish', 'verify-arm64'].forEach((id) => set(['jobs', id, 'if'], condition)(document));
  const publishIf = (parsed(readWorkflow(VERIFY)).toJS() as Workflow).jobs.publish.if as string;
  expectFound([
    ['deploy always runs', inDeploy('if', 'always()'), 'release: publish ends with failure: deploy runs'],
    ['the same for main', inDeploy('if', 'always()'), 'main: publish ends with failure: deploy runs'],
    ['deploy also runs without publish', inDeploy('if', '!failure()'), 'push to release of a private repository: deploy runs'],
    ['the same without publish for main', inDeploy('if', '!failure()'), 'push to main of a private repository: deploy runs'],
    ['deploy also runs for a pull request', inDeploy('if', '!failure()'), 'a pull request into release: deploy runs'],
    ['deploy only for release', inDeploy('if', "github.ref == 'refs/heads/release'"), 'push to main: deploy does not run'],
    ['deploy only for main', inDeploy('if', "github.ref == 'refs/heads/main'"), 'push to release: deploy does not run'],
    ['deploy waits only for verify', inDeploy('needs', 'verify'), 'release: publish ends with failure: deploy runs'],
    ['deploy waits for nothing', (document) => document.deleteIn(['jobs', 'deploy', 'needs']), 'push to another branch: deploy runs'],
    ['publish for every push', publishes("github.event_name == 'push'"), 'push to another branch: deploy runs'],
    ['publish for a tag', publishes("github.event_name == 'push' && (github.ref_name == 'main' || github.ref_name == 'release')"), 'a tag called main: deploy runs'],
    ['publish for a pull request', publishes('!github.event.repository.private'), 'a pull request into main: deploy runs'],
    ['publish always runs', set(['jobs', 'publish', 'if'], `always() && ${publishIf}`), 'release: verify-cluster ends with failure: publish runs'],
    ['publish after a cancelled job', set(['jobs', 'publish', 'if'], `!failure() && ${publishIf}`), 'release: verify ends with cancelled: publish runs'],
    ['publish does not wait for the tests with a cluster', set(['jobs', 'publish', 'needs'], ['verify', 'verify-arm64']),
      'release: verify-cluster ends with failure: publish runs'],
    ['publish does not wait for verify', set(['jobs', 'publish', 'needs'], ['verify-arm64', 'verify-cluster']), 'release: verify ends with failure: publish runs'],
    ['the tests with a cluster not for a pull request', set(['jobs', 'verify-cluster', 'if'], "github.event_name == 'push'"),
      'a pull request into release: verify-cluster does not run'],
  ], runProblems);
});

test('E28_AC3 the job verify-cluster is as strict as verify, and the tests with a cluster run in no other job', () => {
  const inCluster = (key: string, value: unknown) => set(['jobs', 'verify-cluster', key], value);
  const inItsStep = (key: string, value: unknown, id = 'verify-cluster') => (document: Document) => set([...verifyStep(document, id), key], value)(document);
  const oneMoreStep = (step: object) => (document: Document) =>
    (document.getIn(['jobs', 'verify-cluster', 'steps']) as {items: unknown[]}).items.push(document.createNode(step));
  expectFound([
    ['no job', (document) => document.deleteIn(['jobs', 'verify-cluster']), 'there is no job verify-cluster'],
    ['a condition', inCluster('if', "github.event_name == 'push'"), 'the job verify-cluster has an if that is not allowed'],
    ['it waits for verify, and is skipped when that one fails', inCluster('needs', 'verify'), 'the job verify-cluster needs another job'],
    ['a job that may fail', inCluster('continue-on-error', true), 'the job verify-cluster has continue-on-error'],
    ['a step with a condition', inItsStep('if', "github.event_name == 'push'"), 'of verify-cluster has an if'],
    ['a step that may fail', inItsStep('continue-on-error', true), 'of verify-cluster has continue-on-error'],
    ['a hidden result', inItsStep('run', './verify.sh cluster || true'), './verify.sh cluster runs 0 times alone in its step of verify-cluster'],
    ['something after it', inItsStep('run', './verify.sh cluster\necho done\n'), './verify.sh cluster runs 0 times'],
    ['every check in place of the ones with a cluster', inItsStep('run', './verify.sh'), './verify.sh cluster runs 0 times'],
    ['twice', oneMoreStep({run: './verify.sh cluster'}), './verify.sh cluster runs 2 times'],
    ['also in verify', (document) => (document.getIn(['jobs', 'verify', 'steps']) as {items: unknown[]}).items.push(document.createNode({run: './verify.sh cluster'})),
      'of verify runs "./verify.sh cluster"'],
    ['also in verify, by the variable', inItsStep('env', {NORTHGATE_CLUSTER: '1'}, 'verify'), 'of verify sets NORTHGATE_CLUSTER'],
    ['without tests', inItsStep('env', {PLAYWRIGHT_SKIP: '1'}), 'of verify-cluster sets PLAYWRIGHT_SKIP'],
    ['an artifact', oneMoreStep({uses: `actions/upload-artifact@${'0'.repeat(40)}`, with: {name: 'x', path: '.'}}), 'of verify-cluster uses actions/upload-artifact'],
    ['another program of the machine', oneMoreStep({run: 'curl -L https://example.com/kind -o kind'}), 'of verify-cluster runs "curl'],
  ], stepProblems);
  const without = (what: RegExp, id = 'verify-cluster') => (document: Document) => {
    const steps = (document.toJS() as Workflow).jobs[id].steps ?? [];
    document.deleteIn(['jobs', id, 'steps', steps.findIndex((step) => what.test(JSON.stringify(step)))]);
  };
  expectFound([
    ['without Java', without(/setup-java/), 'step 2 is not the same'],
    ['without the font', without(/fonts-roboto/), 'step 4 is not the same'],
    ['without what Chromium needs', without(/install-deps/), 'step 5 is not the same'],
    ['something that only verify installs', without(/fonts-roboto/, 'verify'), 'step 4 is not the same'],
  ], preparationProblems);
  expectFound([
    ['another machine', inCluster('runs-on', 'ubuntu-latest'), 'the job verify-cluster does not run on ubuntu-24.04 itself'],
    ['a matrix', inCluster('strategy', {matrix: {part: [1, 2]}}), 'the job verify-cluster has a strategy'],
    ['another name for the required check', inCluster('name', 'verify'), 'the check is called verify, not verify-cluster'],
    ['no limit of time', (document) => document.deleteIn(['jobs', 'verify-cluster', 'timeout-minutes']), 'the job verify-cluster has timeout-minutes undefined'],
    ['not for every push', set(['on', 'push'], {branches: ['main', 'release']}), 'push of the branch feature does not start it'],
    ['not for a pull request', (document) => document.deleteIn(['on', 'pull_request']), 'pull_request does not start it'],
  ], triggerProblems);
});
