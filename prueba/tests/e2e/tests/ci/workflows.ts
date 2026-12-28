import {existsSync, readdirSync, readFileSync} from 'node:fs';
import {join, resolve} from 'node:path';
import {isNode, isScalar, parseDocument, visit, type Document} from 'yaml';
import {execute, type Result} from '../checkout';
import {valueOf} from './expressions';

/*
 * What a workflow of GitHub may have. Each function answers with one text for each problem, and with none if the workflow is right.
 * They read the YAML and not the text, so a comment is never a problem and another way to write the same thing is found too.
 */
const ROOT = resolve(__dirname, '../../../../..');
const FOLDER = join(ROOT, '.github/workflows');
export const VERIFY = 'verify.yaml';

const ACTIONLINT = 'rhysd/actionlint:1.7.12@sha256:b1934ee5f1c509618f2508e6eb47ee0d3520686341fec936f3b79331f9315667';

/** What a job may have in addition to reading the code, by file and by job. A story that needs more adds it here. */
type Exceptions = Record<string, Record<string, {permissions?: Record<string, string>; secrets?: string[]}>>;
export const EXCEPTIONS: Exceptions = {[VERIFY]: {
  publish: {permissions: {packages: 'write'}, secrets: ['github.token']},
  // Only an identity, for Sonar (E14).
  sonar: {permissions: {'id-token': 'write'}},
  deploy: {permissions: {contents: 'write'}, secrets: ['github.token']},
}};
/** Jobs of `verify.yaml` that are not the verification, for example one that publishes after it. */
export const OTHER_JOBS: string[] = ['publish', 'deploy', 'sonar'];
/** Names that `env` may set for the job that runs `./verify.sh`. Any other one can leave out tests, for example `MAVEN_ARGS`. */
export const ENVIRONMENT: string[] = ['NORTHGATE_IMAGES'];
/** When CI publishes. With `github.ref`, because a tag can also be called `release`. The same text in every place that needs it (E08). */
export const PUBLISHES = "github.event_name == 'push' && (github.ref == 'refs/heads/main' || github.ref == 'refs/heads/release')"
  + ' && !github.event.repository.private';
type Verification = {machine: string; condition?: string; command?: string; leavesImages: boolean};
/** The jobs that run `./verify.sh`, each one once. Only the one for arm64 has a condition: a skipped check does not block a merge. */
export const VERIFICATIONS: Record<string, Verification> = {
  verify: {machine: 'ubuntu-24.04', leavesImages: true},
  'verify-arm64': {machine: 'ubuntu-24.04-arm', condition: PUBLISHES, leavesImages: true},
  // The tests that `verify` shows as skipped (E28).
  'verify-cluster': {machine: 'ubuntu-24.04', command: './verify.sh cluster', leavesImages: false},
};
const commandOf = (id: string) => VERIFICATIONS[id]?.command ?? './verify.sh';
export const UPLOAD = 'actions/upload-artifact';
/** When CI sends the analysis to Sonar: a push to `main`, or a pull request into it from this repository. `format` makes a text of nothing (E14). */
export const SENDS = "vars.SONAR_PROJECT_KEY != '' && ((github.event_name == 'push' && github.ref == 'refs/heads/main')"
  + " || (github.event_name == 'pull_request' && github.base_ref == 'main'"
  + " && format('{0}', github.event.pull_request.head.repo.full_name) == github.repository))";
/** The artifact with the two reports, for the job `sonar`. The other one has the images, for `publish`. */
export const isCoverage = (step: Step) => String(step.with?.name).startsWith('coverage');

export type Step = {
  id?: string; name?: string;
  uses?: string; run?: string; if?: unknown; with?: Record<string, string | number | boolean> | null; env?: unknown; shell?: string;
  'continue-on-error'?: unknown; 'working-directory'?: string;
};
type Concurrency = string | {group: string; 'cancel-in-progress'?: boolean | string};
type Defaults = {run?: {shell?: string}};
export type Job = {
  outputs?: Record<string, string>;
  name?: string; if?: unknown; uses?: string; 'runs-on'?: unknown; container?: unknown; strategy?: unknown; steps?: Step[]; permissions?: unknown;
  'continue-on-error'?: unknown; concurrency?: Concurrency; defaults?: Defaults; env?: unknown; needs?: unknown; 'timeout-minutes'?: unknown;
};
type Trigger = Record<string, string[] | string | undefined> | null;
export type Workflow = {
  name?: string; on: unknown; permissions?: unknown; jobs: Record<string, Job>; concurrency?: Concurrency; defaults?: Defaults; env?: unknown;
};

export function workflowFiles(): string[] {
  return existsSync(FOLDER) ? readdirSync(FOLDER) : [];
}

export function readWorkflow(file: string): string {
  return readFileSync(join(FOLDER, file), 'utf8');
}

export function parsed(text: string): Document {
  const document = parseDocument(text);
  if (document.errors.length > 0) {
    throw document.errors[0];
  }
  // GitHub reads anchors, and two jobs can share their steps with one. Each place gets a copy, so a test can break only one of them.
  visit(document, {
    Alias(_, alias) {
      const node = alias.resolve(document);
      return isNode(node) ? (node.clone() as typeof node) : undefined;
    },
  });
  return document;
}

/**
 * With standard input: a mount does not work where Docker runs on another machine. Without a network, because it runs next to the tests of
 * the pages: on Linux a new network interface breaks the connections that the browser is opening.
 */
export function actionlint(text: string): Promise<Result> {
  return execute('docker', ['run', '--rm', '-i', '--network', 'none', ACTIONLINT, '-no-color', '-'], {input: text});
}

const list = (value: unknown): string[] => (value === undefined || value === null ? [] : [value].flat().map(String));

function triggersOf({on}: Workflow): Record<string, Trigger> {
  return typeof on === 'string' || Array.isArray(on) ? Object.fromEntries(list(on).map((name) => [name, null])) : (on as Record<string, Trigger>);
}

/** The regular expression for one part of a pattern. */
function sourceOf(part: string): string {
  if (part === '**') {
    return '.*';
  }
  if (part === '*') {
    return '[^/]*';
  }
  return part.replace(/[.+?^${}()|[\]\\]/g, String.raw`\$&`);
}

/** As GitHub does: `*` stops at a slash, `**` does not, and the last pattern that matches decides. */
function matches(patterns: string[], branch: string): boolean {
  return patterns.reduce((found, pattern) => {
    const not = pattern.startsWith('!');
    const source = pattern.slice(not ? 1 : 0).split(/(\*\*|\*)/).map(sourceOf).join('');
    return new RegExp(`^${source}$`).test(branch) ? !not : found;
  }, false);
}

function runsFor(trigger: Trigger, branch: string): boolean {
  const {branches, 'branches-ignore': ignored, tags, 'tags-ignore': ignoredTags} = trigger ?? {};
  if (branches !== undefined) {
    return matches(list(branches), branch);
  }
  if (ignored !== undefined) {
    return !matches(list(ignored), branch);
  }
  // With a filter only for tags, a push to a branch starts nothing.
  return tags === undefined && ignoredTags === undefined;
}

/** With a filter only for branches, a pushed tag starts nothing. Without any filter, it does. */
function runsForTag(trigger: Trigger, tag: string): boolean {
  const {branches, 'branches-ignore': ignored, tags, 'tags-ignore': ignoredTags} = trigger ?? {};
  if (tags !== undefined) {
    return matches(list(tags), tag);
  }
  if (ignoredTags !== undefined) {
    return !matches(list(ignoredTags), tag);
  }
  return branches === undefined && ignored === undefined;
}

/** The value of an expression for one push. An expression with something that is not here fails the test, and its message names it. */
export function evaluate(text: string, github: Run, contexts: Record<string, unknown> = {}): string {
  // A text inside an expression can have the signs of its end.
  return text.replace(/\$\{\{((?:'[^']*'|.)*?)\}\}/gs, (_, expression: string) => valueOf(expression.trim(), {...contexts, github}));
}

export type Run = Record<string, unknown>;

export function push(branch: string, commit: number): Run {
  return {
    workflow: 'verify', event_name: 'push', ref: `refs/heads/${branch}`, ref_name: branch, head_ref: '', base_ref: '',
    event: {repository: {private: false}},
    sha: String(commit).repeat(40), run_id: String(1000 + commit), run_number: String(commit), run_attempt: '1',
  };
}

/** Its commit is the one that GitHub makes to try the merge. */
export function pullRequest(number: number, commit: number, from = 'feature', into = 'main'): Run {
  return {
    ...push('', commit), event_name: 'pull_request', ref: `refs/pull/${number}/merge`, ref_name: `${number}/merge`,
    head_ref: from, base_ref: into,
    event: {number, pull_request: {number}, repository: {private: false}},
  };
}

function concurrencyProblems(concurrencies: Concurrency[]): string[] {
  const all = concurrencies.map((one) => (typeof one === 'string' ? {group: one} : one));
  const together = (group: string, one: Run, other: Run) => evaluate(group, one) === evaluate(group, other);
  const cancelled = (before: Run, now: Run) => all.some(({group, 'cancel-in-progress': cancel}) =>
    together(group, before, now) && evaluate(String(cancel ?? false), now) === 'true');
  const problems: string[] = [];
  // GitHub keeps one waiting run for each group: a third commit cancels the second one, whatever `cancel-in-progress` says.
  for (const branch of ['main', 'release']) {
    if (all.some(({group}) => together(group, push(branch, 1), push(branch, 2)))) {
      problems.push(`two commits of ${branch} are in the same concurrency group, so GitHub can cancel one of them`);
    }
  }
  for (const branch of ['feature', 'release/1']) {
    if (!cancelled(push(branch, 1), push(branch, 2))) {
      problems.push(`a new push to a branch does not cancel the run of the one before: ${branch}`);
    }
  }
  for (const [from, into] of [['feature', 'main'], ['main', 'release'], ['feature', 'other']]) {
    if (!cancelled(pullRequest(1, 1, from, into), pullRequest(1, 2, from, into))) {
      problems.push(`a new push to a pull request does not cancel the run of the one before: ${from} into ${into}`);
    }
  }
  // The same commit can be in several places, for example when `release` is created from `main`, and each one has its own check.
  // A branch may also be called like the group of a commit, if the group joins its parts with something that Git allows in a name.
  const places: [name: string, run: Run][] = [
    ...['main', 'release', 'feature', 'other', ...['main', 'release'].map((branch) => `${branch}-${'1'.repeat(40)}`)]
      .map((branch): [string, Run] => [branch, push(branch, 1)]),
    ['pull request 1', pullRequest(1, 1)], ['pull request 2', pullRequest(2, 1)],
    ['pull request 3 from main into release', pullRequest(3, 1, 'main', 'release')],
  ];
  places.forEach(([name, run], index) => {
    for (const [other, otherRun] of places.slice(index + 1)) {
      if (all.some(({group}) => together(group, run, otherRun))) {
        problems.push(`two branches or pull requests are in the same concurrency group: ${name} and ${other}`);
      }
    }
  });
  // GitHub shares the groups between all workflows of a repository.
  for (const [name, run] of places) {
    if (all.some(({group}) => !evaluate(group, run).startsWith('verify-'))) {
      problems.push(`the concurrency group does not start with verify-: ${name}`);
    }
  }
  return problems;
}

/** E05_AC1 */
export function triggerProblems(text: string): string[] {
  const workflow = parsed(text).toJS() as Workflow;
  const triggers = triggersOf(workflow);
  const problems: string[] = [];
  for (const tag of ['v1.0.0', 'release']) {
    if ('create' in triggers || ('push' in triggers && runsForTag(triggers.push, tag))) {
      problems.push(`the tag ${tag} starts it`);
    }
  }
  for (const event of ['push', 'pull_request']) {
    if (!(event in triggers)) {
      problems.push(`${event} does not start it`);
      continue;
    }
    const trigger = triggers[event];
    for (const branch of ['main', 'release', 'feature', 'feature/with/slash', 'release-notes', 'release/1', 'dependabot/npm_and_yarn/x-1.2']) {
      if (!runsFor(trigger, branch)) {
        problems.push(`${event} of the branch ${branch} does not start it`);
      }
    }
    for (const key of ['paths', 'paths-ignore'].filter((name) => trigger && name in trigger)) {
      problems.push(`${event} has ${key}, so some changes are not verified`);
    }
    const types = trigger?.types === undefined ? undefined : list(trigger.types);
    for (const type of ['opened', 'synchronize', 'reopened'].filter((name) => types && !types.includes(name))) {
      problems.push(`${event} does not start it when it is ${type}`);
    }
  }

  const verifying = Object.entries(workflow.jobs).filter(([id, {steps}]) => steps?.some(({run}) => run?.trim() === commandOf(id)));
  for (const id of Object.keys(VERIFICATIONS).filter((name) => !verifying.some(([one]) => one === name))) {
    problems.push(`no job ${id} runs exactly ${commandOf(id)}`);
  }
  for (const [id, job] of verifying) {
    const {machine} = VERIFICATIONS[id] ?? VERIFICATIONS.verify;
    if (String(job['runs-on']) !== machine || job.container !== undefined) {
      problems.push(`the job ${id} does not run on ${machine} itself`);
    }
    // A person makes this check required by its name. GitHub takes it from the job, and adds the values of a matrix.
    if (!(id in VERIFICATIONS)) {
      problems.push(`the job is called ${id}, not ${Object.keys(VERIFICATIONS).join(' or ')}`);
    }
    if ((job.name ?? id) !== id) {
      problems.push(`the check is called ${job.name}, not ${id}`);
    }
    if (job.strategy !== undefined) {
      problems.push(`the job ${id} has a strategy, which changes the name of the check`);
    }
    // Without a limit GitHub waits 6 hours. A complete run took up to 43 min, and one with a cluster needs more.
    const limit = job['timeout-minutes'];
    if (typeof limit !== 'number' || limit < 60 || limit > 120) {
      problems.push(`the job ${id} has timeout-minutes ${limit}, not a number from 60 to 120`);
    }
    problems.push(...concurrencyProblems([workflow.concurrency, job.concurrency].flatMap((one) => one ?? [])));
  }
  return problems;
}

/** The only things that a step may do before `./verify.sh`. */
const GETS_OR_INSTALLS = ['actions/checkout', 'actions/setup-java', 'actions/setup-node'];
const INSTALLS = [
  /^sudo apt-get (update|install)( [\w.+=:/-]+)*$/,
  /^cd [\w./-]+$/,
  /^npm (--prefix [\w./-]+ )?ci( --[\w-]+| --prefix [\w./-]+)*$/,
  /^npx (--prefix [\w./-]+ )?playwright install(-deps| --with-deps)? chromium$/,
];

/** The one value of a file of the project, for example the version of Java in `pom.xml`. */
function valueIn(file: string, pattern: RegExp): string {
  const found = [...new Set(Array.from(readFileSync(join(ROOT, file), 'utf8').matchAll(pattern), ([, value]) => value))];
  if (found.length !== 1) {
    throw new Error(`${file} has ${found.length} values for ${pattern}, not 1`);
  }
  return found[0];
}

/** With the versions of the images, what fails in CI also fails locally. */
function versionProblems(id: string, steps: Step[]): string[] {
  const versions = [
    ['actions/setup-java', 'java-version', valueIn('prueba/src/backend/pom.xml', /<java\.version>([^<]+)<\/java\.version>/g)],
    ['actions/setup-node', 'node-version', valueIn('prueba/src/frontend/Dockerfile', /^FROM (?:\S*\/)?node:(\d+)/gm)],
  ];
  return versions.flatMap(([action, key, version]) => {
    const all = steps.filter(({uses}) => uses?.split('@')[0] === action).map((step) => String(step.with?.[key]));
    return (all.length === 0 ? ['undefined'] : all).filter((one) => one !== version)
      .map((one) => `the job ${id} has ${key} ${one}, not ${version}`);
  });
}

/** What makes a green check of something else: other settings, other code, other programs, or a job that GitHub skips. */
function otherRunProblems(workflow: Workflow, id: string, job: Job, environment: string[]): string[] {
  const problems: string[] = [];
  const steps = job.steps ?? [];
  const places: [where: string, env: unknown][] = [
    ['the workflow', workflow.env], [`the job ${id}`, job.env],
    ...steps.map(({env}, index): [string, unknown] => [`step ${index + 1} of ${id}`, env]),
  ];
  for (const [where, env] of places) {
    // The value of an expression is not known here.
    const names = typeof env === 'string' ? [env] : Object.keys(env ?? {});
    problems.push(...names.filter((name) => !environment.includes(name)).map((name) => `${where} sets ${name}`));
  }
  for (const step of steps.filter(({uses}) => uses?.split('@')[0] === 'actions/checkout')) {
    problems.push(...Object.keys(step.with ?? {}).filter((name) => name !== 'persist-credentials')
      .map((name) => `the checkout of ${id} has ${name}`));
  }
  if (job.needs !== undefined) {
    problems.push(`the job ${id} needs another job, and GitHub skips it when that one fails`);
  }
  return [...problems, ...versionProblems(id, steps)];
}

/** A condition without what GitHub ignores: the spaces, and the signs that an `if` does not need. */
export function plain(condition: unknown): string {
  return String(condition).trim().replace(/^\$\{\{(.*)\}\}$/s, '$1').replace(/\s+/g, ' ').trim();
}

/** E05_AC2 */
export function stepProblems(text: string, others = OTHER_JOBS, environment = ENVIRONMENT): string[] {
  const workflow = parsed(text).toJS() as Workflow;
  const problems: string[] = [];
  const hides = (where: string, {if: condition, 'continue-on-error': goesOn}: Step | Job, only?: string) => {
    if (condition === undefined && only !== undefined) {
      problems.push(`${where} has no if, and may only run when CI publishes`);
    }
    if (condition !== undefined && plain(condition) !== only) {
      problems.push(`${where} has an if that is not allowed: ${plain(condition)}`);
    }
    if (goesOn !== undefined && goesOn !== false) {
      problems.push(`${where} has continue-on-error`);
    }
  };
  // The shell of GitHub stops at the first command that fails. Another one can go on.
  const shell = (where: string, name: string | undefined) => {
    if (name !== undefined && name !== 'bash') {
      problems.push(`${where} has the shell ${name}`);
    }
  };
  shell('the workflow', workflow.defaults?.run?.shell);
  for (const [id, job] of Object.entries(workflow.jobs).filter(([name]) => !others.includes(name))) {
    let verifications = 0;
    const uploads = {images: 0, coverage: 0};
    hides(`the job ${id}`, job, VERIFICATIONS[id]?.condition);
    shell(`the job ${id}`, job.defaults?.run?.shell);
    if (job.uses !== undefined) {
      problems.push(`the job ${id} runs another workflow`);
    }
    if (id in VERIFICATIONS || job.steps?.some(({run}) => run?.trim() === './verify.sh')) {
      problems.push(...otherRunProblems(workflow, id, job, environment));
    }
    (job.steps ?? []).forEach((step, index) => {
      const where = `step ${index + 1} of ${id}`;
      const action = step.uses?.split('@')[0];
      // What a failed check leaves must never be published or sent, so only after it, and each one once.
      const upload = action === UPLOAD && VERIFICATIONS[id]?.leavesImages === true && verifications === 1 && ++uploads[isCoverage(step) ? 'coverage' : 'images'] === 1;
      const condition = isCoverage(step) ? SENDS : PUBLISHES;
      hides(where, step, upload ? condition : undefined);
      shell(where, step.shell);
      if (action !== undefined && !upload && !GETS_OR_INSTALLS.includes(action)) {
        problems.push(`${where} uses ${step.uses}`);
      }
      if (step.run?.trim() === commandOf(id)) {
        verifications++;
        return;
      }
      const commands = (step.run ?? '').replaceAll(/\\\n/g, ' ').split(/\n|&&/).map((line) => line.trim().replaceAll(/\s+/g, ' '));
      for (const command of commands.filter((line) => line !== '' && !line.startsWith('#'))) {
        if (!INSTALLS.some((allowed) => allowed.test(command))) {
          problems.push(`${where} runs "${command}"`);
        }
      }
    });
    const expected = id in VERIFICATIONS ? 1 : 0;
    if (verifications !== expected) {
      problems.push(`${commandOf(id)} runs ${verifications} times alone in its step of ${id}, not ${expected}`);
    }
  }
  problems.push(...Object.keys(VERIFICATIONS).filter((id) => !(id in workflow.jobs)).map((id) => `there is no job ${id}`));
  return problems;
}

/** Expressions that nobody can fill with a text from outside. Everything else reaches a `run` through `env`. */
const SAFE_IN_RUN = /^(github\.(sha|run_id|run_number|run_attempt)|runner\.\w+)$/;

/** Every `${{ }}`, and every `if`, which is one without the signs. */
function expressionsOf(value: unknown, key = ''): string[] {
  if (value !== null && typeof value === 'object') {
    return Object.entries(value).flatMap(([name, one]) => expressionsOf(one, name));
  }
  const found = Array.from(String(value).matchAll(/\$\{\{(.*?)\}\}/gs), ([, expression]) => expression.trim());
  return found.length === 0 && key === 'if' ? [String(value)] : found;
}

/** E05_AC3 */
export function rightsProblems(text: string, file: string, exceptions = EXCEPTIONS): string[] {
  const document = parsed(text);
  const {jobs, ...rest} = document.toJS() as Workflow;
  const problems: string[] = [];

  if ('pull_request_target' in triggersOf(document.toJS() as Workflow)) {
    problems.push('pull_request_target starts it');
  }
  if (JSON.stringify(rest.permissions) !== '{"contents":"read"}') {
    problems.push(`the permissions of the workflow are ${JSON.stringify(rest.permissions)}, not contents: read`);
  }

  const secrets = (where: string, value: unknown, allowed: string[] = []) => {
    for (const expression of expressionsOf(value)) {
      const names = Array.from(expression.matchAll(/\bsecrets\s*\.\s*(\w+)|\bgithub\s*\.\s*token\b/g), ([all, name]) => name ?? all);
      // Also the ways to get all of them at once.
      const everything = /\bsecrets\b(?!\s*\.)|\bgithub\b(?!\s*\.)/.test(expression.replace(/'[^']*'/g, ''));
      if (everything || names.some((name) => !allowed.includes(name))) {
        problems.push(`${where} uses a secret: ${expression}`);
      }
    }
  };
  secrets('the workflow', rest);

  for (const [id, job] of Object.entries(jobs)) {
    const more = exceptions[file]?.[id] ?? {};
    const {permissions} = job;
    const allowed = Object.entries({contents: 'read', ...more.permissions});
    const asks = typeof permissions === 'object' && permissions !== null
      ? Object.entries(permissions).filter(([name, right]) => right !== 'none' && !allowed.some(([one, value]) => one === name && value === right))
        .map(([name, right]) => `${name}: ${right}`)
      : list(permissions);
    if (asks.length > 0) {
      problems.push(`the job ${id} asks for ${asks.join(', ')}`);
    }
    secrets(`the job ${id}`, job, more.secrets);
    if ('secrets' in job) {
      problems.push(`the job ${id} gives its secrets to another workflow`);
    }
    (job.steps ?? []).forEach((step, index) => {
      const where = `step ${index + 1} of ${id}`;
      if (step.uses?.startsWith('actions/checkout@') && String(step.with?.['persist-credentials']) !== 'false') {
        problems.push(`${where} leaves the token in the working copy`);
      }
      for (const expression of expressionsOf(step.run ?? '').filter((one) => !SAFE_IN_RUN.test(one))) {
        problems.push(`${where} has a text from outside in its run: ${expression}`);
      }
    });
  }

  visit(document, {
    Pair(_, {key, value}) {
      if (!isScalar(key) || key.value !== 'uses') {
        return;
      }
      const [action, comment] = isScalar(value) ? [String(value.value), value.comment ?? ''] : ['', ''];
      if (!/^[\w.-]+(\/[\w.-]+)+@[0-9a-f]{40}$/.test(action)) {
        problems.push(`${action} does not have a full commit SHA`);
      }
      if (!/^\s*v\d+\.\d+\.\d+\s*$/.test(comment)) {
        problems.push(`${action} does not have its version in a comment`);
      }
    },
  });
  return problems;
}

/** The same workflow with one thing changed. */
export function changed(text: string, change: (document: Document) => void): string {
  const document = parsed(text);
  change(document);
  return document.toString({lineWidth: 0});
}

/** The path of the step of a job that runs its checks, to break something in it or next to it. */
export function verifyStep(document: Document, id = 'verify'): [string, string, string, number] {
  const {steps} = (document.toJS() as Workflow).jobs[id] ?? {};
  const index = (steps ?? []).findIndex(({run}) => run?.trim() === commandOf(id));
  if (index < 0) {
    throw new Error(`no step of the job ${id} runs ${commandOf(id)}`);
  }
  return ['jobs', id, 'steps', index];
}
