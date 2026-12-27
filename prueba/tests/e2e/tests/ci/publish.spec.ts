import {expect, test} from '@playwright/test';
import type {Document} from 'yaml';
import {artifactProblems, differentSteps, publishJob, publishProblems, starts} from './publish';
import {
  changed, isCoverage, parsed, PUBLISHES, pullRequest, push, readWorkflow, rightsProblems, stepProblems, triggerProblems, VERIFY, verifyStep,
  type Run, type Workflow,
} from './workflows';

/*
 * When `verify.yaml` publishes, and with which rights, without GitHub and without Docker. As in `workflows.spec.ts`, each rule is also proven
 * with the real file and one thing broken in it. `registry.spec.ts` executes the steps of `publish`.
 */
type Broken = [name: string, change: (document: Document) => void, problem: string];

const [ARM, CLUSTER] = ['verify-arm64', 'verify-cluster'];
const set = (path: (string | number)[], value: unknown) => (document: Document) => document.setIn(path, document.createNode(value));
const inPublish = (key: string, value: unknown) => set(['jobs', 'publish', key], value);
const inArm = (key: string, value: unknown) => set(['jobs', ARM, key], value);
const inArmStep = (key: string, value: unknown) => (document: Document) => set([...verifyStep(document, ARM), key], value)(document);

const stepsOf = (document: Document, id: string) => (document.toJS() as Workflow).jobs[id].steps ?? [];
/** The place of the step that uses this action, and not of the one that keeps the reports for `sonar`. */
function placeOf(document: Document, id: string, action: string): [string, string, string, number] {
  const index = stepsOf(document, id).findIndex((step) => step.uses?.startsWith(`${action}@`) && !isCoverage(step));
  expect(index, `a step of ${id} that uses ${action}`).toBeGreaterThanOrEqual(0);
  return ['jobs', id, 'steps', index];
}
const inUpload = (id: string, path: string[], value: unknown) => (document: Document) =>
  set([...placeOf(document, id, 'actions/upload-artifact'), ...path], value)(document);
const removeFromUpload = (id: string, path: string[]) => (document: Document) =>
  document.deleteIn([...placeOf(document, id, 'actions/upload-artifact'), ...path]);
/** Puts one more step into `publish`, before the others. */
const first = (step: object) => (document: Document) =>
  (document.getIn(['jobs', 'publish', 'steps']) as {items: unknown[]}).items.unshift(document.createNode(step));

function expectFound(broken: Broken[], check: (text: string) => string[]): void {
  const right = readWorkflow(VERIFY);
  expect(check(right)).toEqual([]);
  for (const [name, change, problem] of broken) {
    expect.soft(check(changed(right, change)), name).toEqual(expect.arrayContaining([expect.stringContaining(problem)]));
  }
}

const tag = (name: string): Run => ({...push('main', 1), ref: `refs/tags/${name}`, ref_name: name});
const isPrivate = (run: Run): Run => ({...run, event: {...(run.event as object), repository: {private: true}}});

test('E08_AC2 E08_AC4 only a push to main or to release of a public repository publishes, or leaves an artifact', () => {
  const events: [name: string, run: Run, publishes: boolean][] = [
    ['push to main', push('main', 1), true],
    ['push to release', push('release', 1), true],
    ['push to release/1', push('release/1', 1), false],
    ['push to another branch', push('feature', 1), false],
    ['push to a branch that starts like main', push('main-2', 1), false],
    ['a tag called release', tag('release'), false],
    ['a tag called main', tag('main'), false],
    ['a tag', tag('v1.0.0'), false],
    ['a pull request into main', pullRequest(1, 1), false],
    ['a pull request from main into release', pullRequest(1, 1, 'main', 'release'), false],
    ['push to main of a private repository', isPrivate(push('main', 1)), false],
    ['push to release of a private repository', isPrivate(push('release', 1)), false],
  ];
  const document = parsed(readWorkflow(VERIFY));
  const places: [string, unknown][] = [
    ['publish', publishJob(readWorkflow(VERIFY)).if], [ARM, document.getIn(['jobs', ARM, 'if'])],
    ...['verify', ARM].map((id): [string, unknown] =>
      [`the upload of ${id}`, document.getIn([...placeOf(document, id, 'actions/upload-artifact'), 'if'])]),
  ];
  for (const [where, condition] of places) {
    for (const [event, run, publishes] of events) {
      expect.soft(starts(condition, run), `${where}: ${event}`).toBe(publishes);
    }
  }
});

test('E08_AC1 E08_AC2 E08_AC4 publish waits for every job that verifies, can only write packages, and runs no code of the repository', () => {
  expect(publishProblems(readWorkflow(VERIFY))).toEqual([]);
});

test('E08_AC1 E08_AC2 E08_AC4 a publish that waits for less, can do more or runs other code is found', () => {
  const SHA = '0'.repeat(40);
  const identity = {contents: 'read', 'id-token': 'write'};
  // From the file, so a new job is here too. The exception is only for `sonar`.
  const others = Object.keys((parsed(readWorkflow(VERIFY)).toJS() as Workflow).jobs).filter((id) => !['publish', 'sonar'].includes(id));
  expect(others).toEqual(expect.arrayContaining(['verify', ARM]));
  expectFound([
    ...others.map((id): Broken => [`${id} can ask for an identity`, set(['jobs', id, 'permissions'], identity), `the job ${id} can write: {"contents"`]),
    ['sonar can also write packages', set(['jobs', 'sonar', 'permissions'], {...identity, packages: 'write'}), 'the job sonar can write'],
    ['sonar can write everything', set(['jobs', 'sonar', 'permissions'], 'write-all'), 'the job sonar can write: "write-all"'],
    ['after a failure', inPublish('if', 'always()'), 'another condition: always()'],
    ['after a failure, also with the condition', inPublish('if', `always() && ${PUBLISHES}`), 'another condition: always()'],
    ['after a cancelled run', inPublish('if', `!cancelled() && ${PUBLISHES}`), 'another condition'],
    ['always', (document) => document.deleteIn(['jobs', 'publish', 'if']), 'another condition: undefined'],
    ['a tag called release', inPublish('if', PUBLISHES.replaceAll('github.ref ', 'github.ref_name ').replaceAll('refs/heads/', '')),
      'another condition'],
    ['a pull request', inPublish('if', PUBLISHES.replace("github.event_name == 'push' && ", '')), 'another condition'],
    ['another branch', inPublish('if', PUBLISHES.replace("'refs/heads/release'", "'refs/heads/feature'")), 'another condition'],
    ['a private repository', inPublish('if', PUBLISHES.replace(' && !github.event.repository.private', '')), 'another condition'],
    ['only one machine', inPublish('needs', ['verify', CLUSTER]), 'publish needs verify and verify-cluster, not every job'],
    ['only the other machine', inPublish('needs', [ARM, CLUSTER]), 'publish needs verify-arm64 and verify-cluster, not every job'],
    ['without the tests with a cluster', inPublish('needs', ['verify', ARM]), 'publish needs verify and verify-arm64, not every job'],
    ['no machine', (document) => document.deleteIn(['jobs', 'publish', 'needs']), 'publish needs nothing, not every job'],
    ['it can also read the code', inPublish('permissions', {contents: 'read', packages: 'write'}), 'not only packages: write'],
    ['it can write the code', inPublish('permissions', {contents: 'write', packages: 'write'}), 'not only packages: write'],
    ['it can sign', inPublish('permissions', {'id-token': 'write', packages: 'write'}), 'not only packages: write'],
    ['the rights of the workflow', (document) => document.deleteIn(['jobs', 'publish', 'permissions']), 'the permissions of publish are undefined'],
    ['another job can write packages', inArm('permissions', {packages: 'write'}), 'the job verify-arm64 can write'],
    ['deploy can write packages', set(['jobs', 'deploy', 'permissions'], {contents: 'write', packages: 'write'}), 'the job deploy can write'],
    ['a checkout', first({uses: `actions/checkout@${SHA}`}), 'step 1 of publish uses actions/checkout'],
    ['the code without the action', first({run: 'git clone https://github.example/a/b .'}), 'can run other code: git'],
    ['a file of the artifact', first({run: 'cd images\n./install'}), 'can run other code: ./'],
    ['a file of the artifact with a shell', first({run: 'cd images && bash install'}), 'can run other code: & bash'],
    ['a container of a published image', first({run: 'docker run --rm "$IMAGE"'}), 'can run other code: docker run'],
    ['another build', first({run: 'docker buildx build --push .'}), 'can run other code: docker buildx build'],
    ['the artifact of another run', first({uses: `actions/download-artifact@${SHA}`, with: {'run-id': 1}}), 'the artifact of another run'],
    ['another registry cannot be used', first({run: 'docker logout ghcr.io'}), 'has the address of the registry'],
    ['a push that may fail', first({run: 'docker push "$IMAGE"', 'continue-on-error': true}), 'step 1 of publish has continue-on-error'],
    ['a job that may fail', inPublish('continue-on-error', true), 'publish has continue-on-error'],
    ['a step after a failure', first({run: 'docker push "$IMAGE"', if: 'always()'}), 'step 1 of publish has an if'],
    ['another machine', inPublish('runs-on', 'self-hosted'), 'does not run on ubuntu-24.04'],
    ['no limit of time', (document) => document.deleteIn(['jobs', 'publish', 'timeout-minutes']), 'has timeout-minutes undefined'],
    ['an output is missing', (document) => document.deleteIn(['jobs', 'publish', 'outputs', 'web']), 'publish has the outputs'],
  ], publishProblems);
});

test('E08_AC2 only publish may write packages, and only with the token of the run', () => {
  expect(publishJob(readWorkflow(VERIFY)).permissions).toEqual({packages: 'write'});
  expectFound([
    ['verify writes packages', set(['jobs', 'verify', 'permissions'], {packages: 'write'}), 'the job verify asks for packages: write'],
    ['the other machine writes packages', inArm('permissions', {packages: 'write'}), 'the job verify-arm64 asks for packages: write'],
    ['the other machine has the token', inArm('env', {TOKEN: '${{ github.token }}'}), 'the job verify-arm64 uses a secret: github.token'],
    ['publish has a stored password', inPublish('env', {TOKEN: '${{ secrets.REGISTRY }}'}), 'the job publish uses a secret: secrets.REGISTRY'],
    ['the token in the text of a step', first({run: 'echo "${{ github.token }}"'}), 'a text from outside in its run: github.token'],
    ['the name of the branch in the text of a step', first({run: 'echo "${{ github.ref_name }}"'}),
      'a text from outside in its run: github.ref_name'],
  ], (text) => rightsProblems(text, VERIFY));
});

test('E08_AC1 E08_AC3 both machines leave exactly the three images, each with a name of its own', () => {
  expect(artifactProblems(readWorkflow(VERIFY), push('main', 1))).toEqual([]);
});

test('E08_AC1 E08_AC3 an artifact with something else, or one that replaces the other, is found', () => {
  expectFound([
    ['the same name', (document) => ['verify', ARM].forEach((id) => inUpload(id, ['with', 'name'], 'images')(document)), 'with the same name'],
    ['no name', (document) => ['verify', ARM].forEach((id) => removeFromUpload(id, ['with', 'name'])(document)),
      'with the same name'],
    ['more files', inUpload('verify', ['with', 'path'], '${{ runner.temp }}'), 'verify does not upload exactly the three images'],
    ['the code', inUpload(ARM, ['with', 'path'], '.'), 'verify-arm64 does not upload exactly the three images'],
    ['kept for longer', inUpload('verify', ['with', 'retention-days'], 90), 'has retention-days 90, not 1'],
    ['kept for the usual time', removeFromUpload('verify', ['with', 'retention-days']),
      'has retention-days undefined, not 1'],
    ['nothing to upload is right', inUpload(ARM, ['with', 'if-no-files-found'], 'warn'), 'has if-no-files-found warn, not error'],
    ['a repeated job cannot leave it again', inUpload(ARM, ['with', 'overwrite'], false), 'has overwrite false, not true'],
    ['no upload', removeFromUpload(ARM, []), 'verify-arm64 has 0 steps that upload, not 1'],
    ['a folder of the working copy', inArmStep('env', {NORTHGATE_IMAGES: 'images'}), 'the images of verify-arm64 are not in a folder of runner.temp'],
  ], (text) => artifactProblems(text, push('main', 1)));
});

test('E08_AC3 both machines have the same steps, and a difference is found', () => {
  expectFound([
    ['another Java on one machine', (document) => set([...placeOf(document, ARM, 'actions/setup-java'), 'with', 'java-version'], 24)(document),
      'not the same in both jobs'],
    ['one more step on one machine', (document) =>
      (document.getIn(['jobs', ARM, 'steps']) as {items: unknown[]}).items.unshift(document.createNode({run: 'npm ci'})),
    'not the same in both jobs'],
    ['another limit on one machine', inArm('timeout-minutes', 61), 'not the same in both jobs'],
  ], differentSteps);
});

test('E08_AC1 E08_AC2 an upload before the checks end, or with another condition, is found', () => {
  expectFound(['verify', ARM].flatMap((id): Broken[] => [
    [`before the checks in ${id}`, (document) => {
      const steps = document.getIn(['jobs', id, 'steps']) as {items: unknown[]};
      steps.items.splice(verifyStep(document, id)[3], 0, ...steps.items.splice(placeOf(document, id, 'actions/upload-artifact')[3], 1));
    }, `of ${id} uses actions/upload-artifact`],
    [`after a failure in ${id}`, inUpload(id, ['if'], 'always()'), 'has an if that is not allowed: always()'],
    [`a private repository in ${id}`, inUpload(id, ['if'], PUBLISHES.replace(' && !github.event.repository.private', '')),
      'has an if that is not allowed'],
    [`always in ${id}`, removeFromUpload(id, ['if']),
      'has no if, and may only run when CI publishes'],
    [`twice in ${id}`, (document) => {
      const steps = document.getIn(['jobs', id, 'steps']) as {items: {clone(): unknown}[]};
      steps.items.push(steps.items[placeOf(document, id, 'actions/upload-artifact')[3]].clone() as {clone(): unknown});
    }, `of ${id} uses actions/upload-artifact`],
  ]), stepProblems);
});

test('E08_AC3 the job for arm64 is as strict as verify, on a machine of its own', () => {
  expectFound([
    ['no job', (document) => document.deleteIn(['jobs', ARM]), 'there is no job verify-arm64'],
    ['a job that goes on', inArm('continue-on-error', true), 'the job verify-arm64 has continue-on-error'],
    ['a step that goes on', inArmStep('continue-on-error', true), 'of verify-arm64 has continue-on-error'],
    ['another condition', inArm('if', "github.event_name == 'push'"), 'the job verify-arm64 has an if that is not allowed'],
    ['always', (document) => document.deleteIn(['jobs', ARM, 'if']), 'the job verify-arm64 has no if'],
    ['a hidden result', inArmStep('run', './verify.sh || true'), './verify.sh runs 0 times alone in its step of verify-arm64'],
    ['one part', inArmStep('run', './verify.sh backend'), './verify.sh runs 0 times alone in its step of verify-arm64'],
    ['a step with a condition', inArmStep('if', PUBLISHES), 'of verify-arm64 has an if'],
    ['without tests', inArmStep('env', {MAVEN_ARGS: '-DskipTests'}), 'of verify-arm64 sets MAVEN_ARGS'],
    ['after the other machine', inArm('needs', 'verify'), 'the job verify-arm64 needs another job'],
  ], stepProblems);
  expectFound([
    ['the same machine', inArm('runs-on', 'ubuntu-24.04'), 'the job verify-arm64 does not run on ubuntu-24.04-arm itself'],
    ['a machine that changes', inArm('runs-on', 'ubuntu-latest'), 'the job verify-arm64 does not run on ubuntu-24.04-arm itself'],
    ['a container', inArm('container', 'ubuntu:24.04'), 'the job verify-arm64 does not run on ubuntu-24.04-arm itself'],
    ['the name of the required check', inArm('name', 'verify'), 'the check is called verify, not verify-arm64'],
    ['no limit of time', (document) => document.deleteIn(['jobs', ARM, 'timeout-minutes']), 'the job verify-arm64 has timeout-minutes undefined'],
  ], triggerProblems);
});
