import {dirname, posix} from 'node:path';
import {evaluate, isCoverage, parsed, plain, SENDS, UPLOAD, type Job, type Run, type Step, type Workflow} from './workflows';

/*
 * What `verify.yaml` does with the two reports: the artifact of `verify` and the job `sonar`. The rules answer with one text for each
 * problem, as in `workflows.ts`. Nothing here starts a scanner or asks Sonar.
 */
export const REPOSITORY = 'Some-Owner/Northgate-Cover';
export const DOWNLOAD = 'actions/download-artifact';
const CHECKOUT = 'actions/checkout';
/** Asks Sonar for a token of 30 minutes, with the identity that GitHub gives to the job. */
export const IDENTITY = 'SonarSource/sonarqube-auth-action';
export const SCAN = 'SonarSource/sonarqube-scan-action';
const COMMITS: Record<string, string> = {
  [IDENTITY]: 'b372e2c2930aadfcc4f4399446da1e12772709ad',
  [SCAN]: 'df8fcbf68e4d0aa897a60b23717c13dec6bfe079',
};
export const JAVA_REPORT = 'prueba/tests/target/site/jacoco-aggregate/jacoco.xml';
export const PAGE_REPORT = 'prueba/src/frontend/coverage/frontend/lcov.info';
export const CLASSES = 'prueba/src/backend/*/target/classes';
const PATHS = [JAVA_REPORT, PAGE_REPORT, CLASSES];

/** `runner.arch` of each machine. */
const RUNNERS: Record<string, string> = {verify: 'X64', 'verify-arm64': 'ARM64'};

const actionOf = (step: Step) => step.uses?.split('@')[0] ?? '';
const jobsOf = (text: string) => (parsed(text).toJS() as Workflow).jobs;
const coverageOf = (job: Job | undefined) => (job?.steps ?? []).filter((step) => actionOf(step) === UPLOAD && isCoverage(step));
const linesOf = (value: unknown) => String(value ?? '').trim().split('\n').map((line) => line.trim().replace(/\/$/, ''));
const nameOf = (id: string, upload: Step) => evaluate(String(upload.with?.name), {}, {runner: {arch: RUNNERS[id], os: 'Linux', temp: '/temp'}});

/** One problem for each setting that is not the wanted one, also for one that nobody asked for. */
function settingProblems(where: string, step: Step, wanted: Record<string, unknown>): string[] {
  const settings = step.with ?? {};
  return [...new Set([...Object.keys(wanted), ...Object.keys(settings)])].filter((key) => String(settings[key]) !== String(wanted[key]))
    .map((key) => `${where} has ${key} ${settings[key]}, not ${wanted[key]}`);
}

/** As `actions/upload-artifact`: the artifact does not have the folders that all its paths share. */
function sharedFolder(paths: string[]): string {
  const folders = paths.map((path) => dirname(path.replace(/\*.*$/, 'any')).split('/'));
  const different = folders[0].findIndex((name, index) => folders.some((other) => other[index] !== name));
  return folders[0].slice(0, different < 0 ? undefined : different).join('/');
}

/** E14_AC2, E14_AC4: what `verify` leaves for `sonar`, and nothing else. */
export function coverageProblems(text: string): string[] {
  const jobs = jobsOf(text);
  const problems: string[] = [];
  const names: string[] = [];
  for (const id of Object.keys(RUNNERS)) {
    const uploads = coverageOf(jobs[id]);
    if (uploads.length !== 1) {
      problems.push(`${id} has ${uploads.length} steps that keep the coverage, not 1`);
    }
    for (const upload of uploads) {
      const {name: _, path, ...settings} = upload.with ?? {};
      names.push(nameOf(id, upload));
      const paths = linesOf(path);
      problems.push(...paths.filter((one) => !PATHS.includes(one)).map((one) => `the coverage of ${id} also has ${one}`));
      problems.push(...PATHS.filter((one) => !paths.includes(one)).map((one) => `the coverage of ${id} does not have ${one}`));
      problems.push(...settingProblems(`the coverage of ${id}`, {with: settings}, {
        'retention-days': 1, 'if-no-files-found': 'error', overwrite: true,
      }));
    }
  }
  for (const [id, job] of Object.entries(jobs).filter(([name]) => !(name in RUNNERS))) {
    problems.push(...coverageOf(job).map(() => `the job ${id} also keeps a coverage`));
  }
  if (new Set(names).size !== names.length) {
    problems.push(`both machines leave a coverage with the same name, so one replaces the other: ${names[0]}`);
  }
  return problems;
}

/** Where the files are after the job `sonar` has unpacked the artifact. Sonar shows 0.0% for a report that is in another place. */
function placeProblems(jobs: Record<string, Job>, download: Step): string[] {
  const upload = coverageOf(jobs.verify).at(0);
  if (upload === undefined) {
    return ['verify leaves no coverage'];
  }
  const [left, wanted] = [nameOf('verify', upload), String(download.with?.name)];
  if (left !== wanted) {
    return [`sonar gets the artifact ${wanted}, and verify leaves ${left}`];
  }
  const paths = linesOf(upload.with?.path);
  const shared = sharedFolder(paths);
  return paths.map((path): [string, string] => [path, posix.join(String(download.with?.path ?? '.'), posix.relative(shared, path))])
    .filter(([path, place]) => path !== place).map(([path, place]) => `sonar puts ${path} in ${place}`);
}

/** What the scanner needs, by the names that `action.yml` of the step before it gives them. GitHub makes an empty text of any other name. */
const ARGUMENTS: Record<string, string> = {'-Dsonar.projectKey': 'project-key', '-Dsonar.organization': 'organization'};

/** The step that sends the analysis, with the project and the organization that the step before it found. */
function scanProblems(where: string, step: Step, id: string | undefined): string[] {
  const {args, ...others} = step.with ?? {};
  const problems = Object.keys(others).map((name) => `${where} has the setting ${name}`);
  const given = Array.from(String(args ?? '').matchAll(/(?:\$\{\{.*?\}\}|\S)+/g), ([one]) => one.split(/=(.*)/s));
  problems.push(...given.filter(([name]) => !(name in ARGUMENTS)).map(([name]) => `${where} has the argument ${name}`));
  for (const [name, output] of Object.entries(ARGUMENTS)) {
    const values = given.filter(([one]) => one === name).map(([, value]) => plain(value));
    if (id === undefined || values.length !== 1 || values[0] !== `steps.${id}.outputs.${output}`) {
      problems.push(`${where} has ${name} ${values.join(' and ') || 'nothing'}, not the output ${output} of the step that asks for the token`);
    }
  }
  return problems;
}

/** E14_AC2, E14_AC4 */
export function sonarProblems(text: string): string[] {
  const jobs = jobsOf(text);
  const {sonar} = jobs;
  if (sonar === undefined) {
    return ['there is no job sonar'];
  }
  const problems: string[] = [];
  if (plain(sonar.if) !== SENDS) {
    problems.push(`sonar has another condition: ${plain(sonar.if)}`);
  }
  if (JSON.stringify([sonar.needs].flat()) !== '["verify"]') {
    problems.push(`sonar needs ${sonar.needs}, not verify`);
  }
  for (const [id] of Object.entries(jobs).filter(([, {needs}]) => [needs].flat().includes('sonar'))) {
    problems.push(`the job ${id} waits for sonar`);
  }
  const rights = Object.entries((sonar.permissions ?? {}) as object).map(([name, right]) => `${name}: ${right}`);
  if (typeof sonar.permissions !== 'object' || rights.length !== 2 || !rights.includes('contents: read') || !rights.includes('id-token: write')) {
    problems.push(`the permissions of sonar are ${JSON.stringify(sonar.permissions)}, not contents: read and id-token: write`);
  }
  if (sonar['continue-on-error'] !== true) {
    problems.push(`sonar has continue-on-error ${sonar['continue-on-error']}, so it makes the workflow fail`);
  }
  if (sonar['timeout-minutes'] !== 15) {
    problems.push(`sonar has timeout-minutes ${sonar['timeout-minutes']}, not 15`);
  }
  if (sonar['runs-on'] !== 'ubuntu-24.04' || ['container', 'services', 'strategy', 'uses'].some((key) => key in sonar)) {
    problems.push('sonar does not run on ubuntu-24.04 itself');
  }
  problems.push(...['env', 'defaults', 'outputs'].filter((key) => key in sonar).map((key) => `sonar has ${key}`));

  const steps = sonar.steps ?? [];
  const actions = steps.map(actionOf);
  // The checkout empties the folder, so it is before the reports.
  const order = [CHECKOUT, DOWNLOAD, IDENTITY, SCAN];
  if (actions.join() !== order.join()) {
    problems.push(`the steps of sonar are ${actions.join(', ')}, not ${order.join(', ')}`);
  }
  steps.forEach((step, index) => {
    const where = `step ${index + 1} of sonar`;
    const action = actions[index];
    // No step needs `env`: the one that asks for the token gives it to the scanner by itself.
    for (const key of ['run', 'if', 'continue-on-error', 'env'].filter((name) => name in step)) {
      problems.push(`${where} has ${key}`);
    }
    if (action in COMMITS && step.uses !== `${action}@${COMMITS[action]}`) {
      problems.push(`${where} uses ${step.uses}, not the commit of the story`);
    }
    if (action === CHECKOUT) {
      problems.push(...settingProblems(where, step, {'fetch-depth': 0, 'persist-credentials': false}));
    } else if (action === DOWNLOAD) {
      problems.push(...settingProblems(where, step, {name: 'coverage-X64', path: 'prueba'}), ...placeProblems(jobs, step));
    } else if (action === IDENTITY) {
      const {'project-key': key, ...others} = step.with ?? {};
      if (!/^\$\{\{\s*vars\.SONAR_PROJECT_KEY\s*\}\}$/.test(String(key))) {
        problems.push(`${where} has project-key ${key}, not the variable`);
      }
      problems.push(...Object.keys(others).map((name) => `${where} has the setting ${name}`));
    } else if (action === SCAN) {
      problems.push(...scanProblems(where, step, steps.find((one) => actionOf(one) === IDENTITY)?.id));
    }
  });
  // One version of an action in the whole file.
  for (const action of [CHECKOUT, UPLOAD, DOWNLOAD]) {
    const versions = new Set(Object.values(jobs).flatMap((job) => job.steps ?? []).filter((step) => actionOf(step) === action).map(({uses}) => uses));
    if (versions.size > 1) {
      problems.push(`${action} has ${versions.size} versions`);
    }
  }
  return problems;
}

/** E14_AC2: whether an `if` is true for an event. A variable that does not exist is empty. */
export function sends(condition: unknown, run: Run, key: string): boolean {
  return evaluate(`\${{ ${plain(condition)} }}`, run, {vars: {SONAR_PROJECT_KEY: key}}) === 'true';
}

type Outcome = 'success' | 'failure' | 'skipped';
type Shown = {sonar: Outcome; at?: string; workflow: Outcome};

/**
 * What GitHub shows for `sonar` and for the workflow. All other jobs pass.
 *
 * @param failing `verify`, or the action whose step fails
 */
export function shownFor(text: string, run: Run, key: string, failing?: string): Shown {
  const {verify, sonar} = jobsOf(text);
  if (sonar === undefined) {
    throw new Error('verify.yaml has no job sonar');
  }
  const verified = failing !== 'verify';
  if ((!verified && [sonar.needs].flat().includes('verify')) || !sends(sonar.if, run, key)) {
    return {sonar: 'skipped', workflow: verified ? 'success' : 'failure'};
  }
  const left = coverageOf(verify).some((step) => step.if === undefined || sends(step.if, run, key));
  const fails = (action: string) => action === failing || (action === DOWNLOAD && !left);
  const failed = (sonar.steps ?? []).filter((step) => step['continue-on-error'] !== true).map(actionOf).find(fails);
  const red = failed !== undefined && sonar['continue-on-error'] !== true;
  return {sonar: failed === undefined ? 'success' : 'failure', ...(failed && {at: failed}), workflow: red || !verified ? 'failure' : 'success'};
}
