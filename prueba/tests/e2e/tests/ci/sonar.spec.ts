import {expect, test} from '@playwright/test';
import type {Document} from 'yaml';
import {CLASSES, coverageProblems, DOWNLOAD, IDENTITY, JAVA_REPORT, PAGE_REPORT, REPOSITORY, SCAN, sends, shownFor, sonarProblems} from './sonar';
import {
  changed, isCoverage, parsed, pullRequest, push, readWorkflow, rightsProblems, SENDS, stepProblems, UPLOAD, VERIFY, verifyStep,
  type Run, type Workflow,
} from './workflows';

/*
 * When `verify.yaml` sends the analysis to Sonar, with which rights, and what a person sees when something is missing. Without GitHub and
 * without Sonar. As in `workflows.spec.ts`, each rule is also proven with the real file and one thing broken in it.
 */
type Broken = [name: string, change: (document: Document) => void, problem: string];

const KEY = 'some-project';
const ARM = 'verify-arm64';
const MACHINES = ['verify', ARM];
const SHA = '0'.repeat(40);

const set = (path: (string | number)[], value: unknown) => (document: Document) => document.setIn(path, document.createNode(value));
const remove = (path: (string | number)[]) => (document: Document) => document.deleteIn(path);
const inSonar = (key: string, value: unknown) => set(['jobs', 'sonar', key], value);
const stepsOf = (document: Document, id: string) => document.getIn(['jobs', id, 'steps']) as {items: {clone(): unknown}[]};

/** The place of the step of `sonar` that uses this action. */
function placeOf(document: Document, action: string): (string | number)[] {
  const index = ((document.toJS() as Workflow).jobs.sonar.steps ?? []).findIndex(({uses}) => uses?.startsWith(`${action}@`));
  expect(index, `a step of sonar that uses ${action}`).toBeGreaterThanOrEqual(0);
  return ['jobs', 'sonar', 'steps', index];
}
const inAction = (action: string, path: string[], value: unknown) => (document: Document) => set([...placeOf(document, action), ...path], value)(document);
const withoutIn = (action: string, path: string[]) => (document: Document) => remove([...placeOf(document, action), ...path])(document);

/** The place of the step that keeps the reports. */
function keepsAt(document: Document, id: string): number {
  const index = ((document.toJS() as Workflow).jobs[id].steps ?? []).findIndex((step) => step.uses?.startsWith(`${UPLOAD}@`) && isCoverage(step));
  expect(index, `a step of ${id} that keeps the coverage`).toBeGreaterThanOrEqual(0);
  return index;
}
const inKept = (id: string, path: string[], value: unknown) => (document: Document) =>
  set(['jobs', id, 'steps', keepsAt(document, id), ...path], value)(document);
const withoutInKept = (id: string, path: string[]) => (document: Document) => remove(['jobs', id, 'steps', keepsAt(document, id), ...path])(document);
const inBoth = (path: string[], value: unknown) => (document: Document) => MACHINES.forEach((id) => inKept(id, path, value)(document));

function expectFound(broken: Broken[], check: (text: string) => string[]): void {
  const right = readWorkflow(VERIFY);
  expect(check(right)).toEqual([]);
  for (const [name, change, problem] of broken) {
    expect.soft(check(changed(right, change)), name).toEqual(expect.arrayContaining([expect.stringContaining(problem)]));
  }
}

const here = (run: Run): Run => ({...run, repository: REPOSITORY});
/** The repository that a pull request comes from is `null` after somebody deleted it. */
const request = (from: string | null, into: string, branch = 'feature'): Run => {
  const run = pullRequest(1, 1, branch, into);
  const repo = from === null ? null : {full_name: from};
  return here({...run, event: {...(run.event as object), pull_request: {number: 1, head: {repo}}}});
};
const tag = (name: string): Run => here({...push('main', 1), ref: `refs/tags/${name}`, ref_name: name});
const pushed = (branch: string) => here(push(branch, 1));
const ofPrivate = (run: Run): Run => ({...run, event: {...(run.event as object), repository: {private: true}}});

const EVENTS: [name: string, run: Run, sent: boolean][] = [
  ['a push to main', pushed('main'), true],
  ['a push to main of a private repository', ofPrivate(pushed('main')), true],
  ['a pull request into main', request(REPOSITORY, 'main'), true],
  ['a pull request into main from a branch called release', request(REPOSITORY, 'main', 'release'), true],
  ['a push to release', pushed('release'), false],
  ['a push to another branch', pushed('feature'), false],
  ['a push to a branch that starts like main', pushed('main-2'), false],
  ['a tag', tag('v1.0.0'), false],
  ['a tag called main', tag('main'), false],
  ['a pull request into release', request(REPOSITORY, 'release', 'main'), false],
  ['a pull request into another branch', request(REPOSITORY, 'other'), false],
  ['a pull request from a fork', request('Another-Owner/Northgate-Cover', 'main'), false],
  ['a pull request from a fork, from its main', request('Another-Owner/Northgate-Cover', 'main', 'main'), false],
  ['a pull request from a fork that was deleted', request(null, 'main'), false],
];

test('E14_AC2 only a push to main and a pull request into main from this repository are sent, and only then the reports are kept', () => {
  const document = parsed(readWorkflow(VERIFY));
  expect(document.hasIn(['jobs', 'sonar']), 'a job sonar').toBe(true);
  const places: [string, unknown][] = [
    ['sonar', document.getIn(['jobs', 'sonar', 'if'])],
    ...MACHINES.map((id): [string, unknown] => [`the coverage of ${id}`, document.getIn(['jobs', id, 'steps', keepsAt(document, id), 'if'])]),
  ];
  for (const [where, condition] of places) {
    for (const [event, run, sent] of EVENTS) {
      expect.soft(sends(condition, run, KEY), `${where}: ${event}`).toBe(sent);
      expect.soft(sends(condition, run, ''), `${where}: ${event}, without the variable`).toBe(false);
    }
  }
});

test('E14_AC4 what is missing is shown as skipped or red, and the workflow stays green if verify is', () => {
  const [main, own, fork] = [pushed('main'), request(REPOSITORY, 'main'), request('Another-Owner/Northgate-Cover', 'main')];
  const text = readWorkflow(VERIFY);
  for (const run of [main, own]) {
    expect(shownFor(text, run, KEY), 'nothing is missing').toEqual({sonar: 'success', workflow: 'success'});
    expect.soft(shownFor(text, run, ''), 'nobody has set up anything').toEqual({sonar: 'skipped', workflow: 'success'});
    expect.soft(shownFor(text, run, KEY, IDENTITY), 'Sonar gives no token').toEqual({sonar: 'failure', at: IDENTITY, workflow: 'success'});
    expect.soft(shownFor(text, run, KEY, SCAN), 'Sonar does not answer, or refuses').toEqual({sonar: 'failure', at: SCAN, workflow: 'success'});
    expect.soft(shownFor(text, run, KEY, DOWNLOAD), 'the reports are gone').toEqual({sonar: 'failure', at: DOWNLOAD, workflow: 'success'});
    expect.soft(shownFor(text, run, KEY, 'verify'), 'verify fails').toEqual({sonar: 'skipped', workflow: 'failure'});
    expect.soft(shownFor(text, run, '', 'verify'), 'verify fails, and nothing is set up').toEqual({sonar: 'skipped', workflow: 'failure'});
  }
  expect.soft(shownFor(text, fork, KEY), 'a fork').toEqual({sonar: 'skipped', workflow: 'success'});
  expect.soft(shownFor(text, fork, KEY, 'verify'), 'a fork, and verify fails').toEqual({sonar: 'skipped', workflow: 'failure'});
});

test('E14_AC2 E14_AC4 a sonar that hides a failure, stops the workflow, can do more or runs other code is found', () => {
  const [PROJECT, ORGANIZATION] = ['steps.identity.outputs.project-key', 'steps.identity.outputs.organization'];
  const scan = (project: string, organization: string) =>
    inAction(SCAN, ['with', 'args'], `-Dsonar.projectKey=${project}\n-Dsonar.organization=${organization}\n`);
  const one = (step: object) => (document: Document) => {
    stepsOf(document, 'sonar').items.push(document.createNode(step) as {clone(): unknown});
  };
  expectFound([
    ['no job', remove(['jobs', 'sonar']), 'there is no job sonar'],
    ['always', remove(['jobs', 'sonar', 'if']), 'another condition: undefined'],
    ['after a failure', inSonar('if', `always() && ${SENDS}`), 'another condition: always()'],
    ['without the variable', inSonar('if', SENDS.replace("vars.SONAR_PROJECT_KEY != '' && ", '')), 'another condition'],
    ['every pull request', inSonar('if', "vars.SONAR_PROJECT_KEY != ''"), 'another condition'],
    ['it waits for nothing', remove(['jobs', 'sonar', 'needs']), 'sonar needs undefined, not verify'],
    ['it waits for publish, which most runs skip', inSonar('needs', ['verify', 'publish']), 'not verify'],
    ['publish waits for it', set(['jobs', 'publish', 'needs'], ['verify', ARM, 'sonar']), 'the job publish waits for sonar'],
    ['another job waits only for it', set(['jobs', 'other'], {needs: 'sonar', steps: []}), 'the job other waits for sonar'],
    ['the rights of the workflow', remove(['jobs', 'sonar', 'permissions']), 'the permissions of sonar are undefined'],
    ['one more right', inSonar('permissions', {contents: 'read', 'id-token': 'write', 'pull-requests': 'write'}), 'the permissions of sonar are'],
    ['it can write the code', inSonar('permissions', {contents: 'write', 'id-token': 'write'}), 'the permissions of sonar are'],
    ['no identity', inSonar('permissions', {contents: 'read'}), 'the permissions of sonar are'],
    ['every right', inSonar('permissions', 'write-all'), 'the permissions of sonar are "write-all"'],
    ['it makes the workflow fail', remove(['jobs', 'sonar', 'continue-on-error']), 'so it makes the workflow fail'],
    ['a green job without a token', inAction(IDENTITY, ['continue-on-error'], true), 'step 3 of sonar has continue-on-error'],
    ['a green job without an analysis', inAction(SCAN, ['continue-on-error'], true), 'step 4 of sonar has continue-on-error'],
    ['a scan that is left out', inAction(SCAN, ['if'], "steps.identity.outcome == 'success'"), 'step 4 of sonar has if'],
    ['no limit of time', remove(['jobs', 'sonar', 'timeout-minutes']), 'sonar has timeout-minutes undefined'],
    ['a machine of a person', inSonar('runs-on', 'self-hosted'), 'does not run on ubuntu-24.04'],
    ['a container', inSonar('container', 'ubuntu:24.04'), 'does not run on ubuntu-24.04'],
    ['settings for every step', inSonar('env', {SONAR_SCANNER_OPTS: '-Dsonar.exclusions=**'}), 'sonar has env'],
    ['a build', one({run: './mvnw compile'}), 'step 5 of sonar has run'],
    ['another action', one({uses: `actions/setup-java@${SHA}`}), 'the steps of sonar are'],
    ['the checkout after the reports, which deletes them', (document) => {
      const {items} = stepsOf(document, 'sonar');
      items.splice(1, 0, ...items.splice(0, 1));
    }, 'the steps of sonar are actions/download-artifact, actions/checkout'],
    ['only the newest commit', withoutIn('actions/checkout', ['with', 'fetch-depth']), 'has fetch-depth undefined, not 0'],
    ['the token stays', withoutIn('actions/checkout', ['with', 'persist-credentials']), 'has persist-credentials undefined, not false'],
    ['another commit', inAction('actions/checkout', ['with', 'ref'], 'main'), 'has ref main, not undefined'],
    ['another version of the checkout', inAction('actions/checkout', ['uses'], `actions/checkout@${SHA}`), 'actions/checkout has 2 versions'],
    ['another version of the download', inAction(DOWNLOAD, ['uses'], `${DOWNLOAD}@${SHA}`), 'has 2 versions'],
    ['another version of the identity', inAction(IDENTITY, ['uses'], `${IDENTITY}@${SHA}`), 'not the commit of the story'],
    ['another version of the scanner', inAction(SCAN, ['uses'], `${SCAN}@${SHA}`), 'not the commit of the story'],
    ['the key in the file', inAction(IDENTITY, ['with', 'project-key'], KEY), `has project-key ${KEY}, not the variable`],
    ['another setting of the identity', inAction(IDENTITY, ['with', 'other'], 'x'), 'step 3 of sonar has the setting other'],
    ['the token is not given to the scanner', inAction(IDENTITY, ['with', 'export-env'], false), 'step 3 of sonar has the setting export-env'],
    ['the organization in the file', scan(`\${{ ${PROJECT} }}`, 'some'), 'has -Dsonar.organization some, not the output organization'],
    ['no organization', inAction(SCAN, ['with', 'args'], `-Dsonar.projectKey=\${{ ${PROJECT} }}`), 'has -Dsonar.organization nothing, not the output'],
    ['the organization twice', inAction(SCAN, ['with', 'args'], `-Dsonar.organization=other -Dsonar.projectKey=\${{ ${PROJECT} }} -Dsonar.organization=\${{ ${ORGANIZATION} }}`),
      'has -Dsonar.organization other and steps.identity.outputs.organization, not'],
    ['the project of the variable', scan('${{ vars.SONAR_PROJECT_KEY }}', `\${{ ${ORGANIZATION} }}`), 'has -Dsonar.projectKey vars.SONAR_PROJECT_KEY, not'],
    ['the outputs of another step', scan(`\${{ ${PROJECT.replace('identity', 'other')} }}`, `\${{ ${ORGANIZATION} }}`),
      'has -Dsonar.projectKey steps.other.outputs.project-key, not'],
    ['a step without a name for its outputs', withoutIn(IDENTITY, ['id']), 'not the output project-key of the step'],
    ['the outputs swapped, the project', scan(`\${{ ${ORGANIZATION} }}`, `\${{ ${PROJECT} }}`),
      'has -Dsonar.projectKey steps.identity.outputs.organization, not the output project-key'],
    ['the outputs swapped, the organization', scan(`\${{ ${ORGANIZATION} }}`, `\${{ ${PROJECT} }}`),
      'has -Dsonar.organization steps.identity.outputs.project-key, not the output organization'],
    ['the same output twice', scan(`\${{ ${PROJECT} }}`, `\${{ ${PROJECT} }}`), 'has -Dsonar.organization steps.identity.outputs.project-key, not'],
    ['an output of the project that does not exist', scan('${{ steps.identity.outputs.projectKey }}', `\${{ ${ORGANIZATION} }}`),
      'has -Dsonar.projectKey steps.identity.outputs.projectKey, not'],
    ['an output of the organization that does not exist', scan(`\${{ ${PROJECT} }}`, '${{ steps.identity.outputs.org }}'),
      'has -Dsonar.organization steps.identity.outputs.org, not'],
    ['a job that waits for the gate', (document) => {
      const args = document.getIn([...placeOf(document, SCAN), 'with', 'args']);
      inAction(SCAN, ['with', 'args'], `${args} -Dsonar.qualitygate.wait=true`)(document);
    }, 'has the argument -Dsonar.qualitygate.wait'],
    ['another folder', inAction(SCAN, ['with', 'projectBaseDir'], 'prueba'), 'has the setting projectBaseDir'],
    ['a token of a person', inAction(SCAN, ['env'], {SONAR_TOKEN: '${{ secrets.SONAR_TOKEN }}'}), 'step 4 of sonar has env'],
    ['the token given a second time', inAction(SCAN, ['env'], {SONAR_TOKEN: '${{ steps.identity.outputs.sonar-token }}'}), 'step 4 of sonar has env'],
    ['another server', inAction(SCAN, ['env'], {SONAR_HOST_URL: 'https://sonar.example'}), 'step 4 of sonar has env'],
    ['settings of the identity', inAction(IDENTITY, ['env'], {OTHER: 'x'}), 'step 3 of sonar has env'],
  ], sonarProblems);
});

test('E14_AC2 the reports are again where the tests wrote them, and an artifact in another place is found', () => {
  expectFound([
    ['the root of the repository', withoutIn(DOWNLOAD, ['with', 'path']), `sonar puts ${JAVA_REPORT} in tests/target/site/jacoco-aggregate/jacoco.xml`],
    ['the same, written', inAction(DOWNLOAD, ['with', 'path'], '.'), `sonar puts ${PAGE_REPORT} in src/frontend/coverage/frontend/lcov.info`],
    ['another folder', inAction(DOWNLOAD, ['with', 'path'], 'reports'), 'in reports/tests/target'],
    ['one more file in the root changes the folder that they share', (document) => {
      inKept('verify', ['with', 'path'], [JAVA_REPORT, PAGE_REPORT, CLASSES, 'README.md'].join('\n'))(document);
    }, `sonar puts ${JAVA_REPORT} in prueba/prueba/tests`],
    ['the artifact of the other machine', inAction(DOWNLOAD, ['with', 'name'], 'coverage-ARM64'), 'sonar gets the artifact coverage-ARM64'],
    ['every artifact', withoutIn(DOWNLOAD, ['with', 'name']), 'sonar gets the artifact undefined, and verify leaves coverage-X64'],
    ['the artifact of another run', inAction(DOWNLOAD, ['with', 'run-id'], 1), 'has run-id 1, not undefined'],
    ['the artifact has another name', inKept('verify', ['with', 'name'], 'coverage'), 'verify leaves coverage'],
  ], sonarProblems);
});

test('E14_AC2 E14_AC4 both machines keep the two reports and the classes, and nothing else', () => {
  const paths = [JAVA_REPORT, PAGE_REPORT, CLASSES];
  expectFound([
    ['the results of the browser tests', inKept('verify', ['with', 'path'], [...paths, 'prueba/tests/e2e/test-results'].join('\n')),
      'the coverage of verify also has prueba/tests/e2e/test-results'],
    ['everything', inKept(ARM, ['with', 'path'], 'prueba'), 'the coverage of verify-arm64 also has prueba'],
    ['no classes, and the bugs of Java are not found', inKept('verify', ['with', 'path'], [JAVA_REPORT, PAGE_REPORT].join('\n')),
      `the coverage of verify does not have ${CLASSES}`],
    ['no report of the page', inKept('verify', ['with', 'path'], [JAVA_REPORT, CLASSES].join('\n')), `the coverage of verify does not have ${PAGE_REPORT}`],
    ['the same name', inBoth(['with', 'name'], 'coverage'), 'with the same name, so one replaces the other: coverage'],
    ['kept for the usual time', withoutInKept('verify', ['with', 'retention-days']), 'has retention-days undefined, not 1'],
    ['nothing to keep is right', inKept('verify', ['with', 'if-no-files-found'], 'warn'), 'has if-no-files-found warn, not error'],
    ['a repeated job cannot keep it again', withoutInKept(ARM, ['with', 'overwrite']), 'has overwrite undefined, not true'],
    ['hidden files', inKept('verify', ['with', 'include-hidden-files'], true), 'has include-hidden-files true, not undefined'],
    ['no reports', withoutInKept('verify', []), 'verify has 0 steps that keep the coverage, not 1'],
    ['publish keeps one too', (document) => {
      stepsOf(document, 'publish').items.push(stepsOf(document, 'verify').items[keepsAt(document, 'verify')].clone() as {clone(): unknown});
    }, 'the job publish also keeps a coverage'],
  ], coverageProblems);
});

test('E14_AC2 E14_AC4 reports of checks that failed or did not end, or with another condition, are found', () => {
  expectFound(MACHINES.flatMap((id): Broken[] => [
    [`before the checks in ${id}`, (document) => {
      const {items} = stepsOf(document, id);
      const [kept] = items.splice(keepsAt(document, id), 1);
      items.splice(verifyStep(document, id)[3], 0, kept);
    }, `of ${id} uses ${UPLOAD}`],
    [`after a failure in ${id}`, inKept(id, ['if'], 'always()'), 'has an if that is not allowed: always()'],
    [`when CI publishes in ${id}`, inKept(id, ['if'], "github.event_name == 'push'"), 'has an if that is not allowed'],
    [`always in ${id}`, withoutInKept(id, ['if']), `of ${id} has no if`],
    [`a failure is hidden in ${id}`, inKept(id, ['continue-on-error'], true), `of ${id} has continue-on-error`],
    [`twice in ${id}`, (document) => {
      const {items} = stepsOf(document, id);
      items.push(items[keepsAt(document, id)].clone() as {clone(): unknown});
    }, `of ${id} uses ${UPLOAD}`],
    [`the scanner in ${id}`, (document) => {
      stepsOf(document, id).items.push(stepsOf(document, 'sonar').items[placeOf(document, SCAN)[3] as number].clone() as {clone(): unknown});
    }, `of ${id} uses ${SCAN}`],
    [`${id} waits for sonar`, set(['jobs', id, 'needs'], 'sonar'), `the job ${id} needs another job`],
  ]), stepProblems);
});

test('E14_AC4 only sonar may ask for an identity, and no job has a secret of Sonar', () => {
  const identity = {contents: 'read', 'id-token': 'write'};
  const {jobs} = parsed(readWorkflow(VERIFY)).toJS() as Workflow;
  expect(jobs.sonar?.permissions).toEqual(identity);
  // From the file, so a new job is here too.
  const all = Object.keys(jobs);
  expect(all).toEqual(expect.arrayContaining([...MACHINES, 'publish']));
  expectFound([
    ['the whole workflow', set(['permissions'], identity), 'the permissions of the workflow are'],
    ...all.filter((id) => id !== 'sonar').map((id): Broken => [id, set(['jobs', id, 'permissions'], {'id-token': 'write'}), `the job ${id} asks for id-token: write`]),
    ['sonar writes the code', inSonar('permissions', {contents: 'write', 'id-token': 'write'}), 'the job sonar asks for contents: write'],
    ...all.map((id): Broken =>
      [`a stored token in ${id}`, set(['jobs', id, 'env'], {SONAR_TOKEN: '${{ secrets.SONAR_TOKEN }}'}), `the job ${id} uses a secret: secrets.SONAR_TOKEN`]),
    ['a stored token for every job', set(['env'], {SONAR_TOKEN: '${{ secrets.SONAR_TOKEN }}'}), 'the workflow uses a secret'],
    ['the token of the run in sonar', inSonar('env', {GITHUB_TOKEN: '${{ github.token }}'}), 'the job sonar uses a secret: github.token'],
  ], (text) => rightsProblems(text, VERIFY));
});
