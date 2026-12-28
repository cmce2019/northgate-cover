import {cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, writeFileSync} from 'node:fs';
import {join, resolve} from 'node:path';
import {execute, type Result} from '../checkout';
import {byName} from '../order';
import {
  evaluate, EXCEPTIONS, isCoverage, parsed, plain, PUBLISHES, UPLOAD, VERIFICATIONS, VERIFY, type Job, type Run, type Step, type Workflow,
} from './workflows';

/*
 * What `verify.yaml` does after the checks: the artifacts of both machines and the job `publish`. The rules answer with one text for each
 * problem, as in `workflows.ts`. `runPublish` executes the steps of the job as they are in the file, without GitHub.
 */
export const NAMES = ['api', 'web', 'keycloak'] as const;
export const TARS = NAMES.map((name) => `northgate-${name}.tar`);
export const REPOSITORY = 'Some-Owner/Northgate-Cover';
/** Not a token. The tests look for it in what others could read. */
export const TOKEN = 'text-in-the-place-of-the-token';
const DOWNLOAD = 'actions/download-artifact';
const REGISTRY = 'ghcr.io';

/** The name of each machine, as an artifact and a Docker image call it, and as GitHub does in `runner.arch`. */
const MACHINES = {verify: {arch: 'amd64', runner: 'X64'}, 'verify-arm64': {arch: 'arm64', runner: 'ARM64'}} as const;
export type Arch = 'amd64' | 'arm64';

const actionOf = (step: Step) => step.uses?.split('@')[0];
const jobsOf = (text: string) => (parsed(text).toJS() as Workflow).jobs;

export function publishJob(text: string): Job {
  const {publish} = jobsOf(text);
  if (publish === undefined) {
    throw new Error('verify.yaml has no job publish');
  }
  return publish;
}

/** E08_AC2: whether a job with this condition starts for the event. */
export function starts(condition: unknown, run: Run): boolean {
  return evaluate(`\${{ ${plain(condition)} }}`, run) === 'true';
}

/** The name of the artifact that a job leaves, with the runner of its machine. */
function artifactOf(id: keyof typeof MACHINES, upload: Step, run: Run): string {
  return evaluate(String(upload.with?.name ?? 'artifact'), run, {runner: {temp: '/temp', arch: MACHINES[id].runner, os: 'Linux'}});
}

/** Of the images. The reports for `sonar` are in `sonar.ts`. */
const uploadsOf = (job: Job | undefined) => (job?.steps ?? []).filter((step) => actionOf(step) === UPLOAD && !isCoverage(step));

/** One step that uploads: exactly the three images of this folder, for one day. */
function uploadProblems(id: string, upload: Step, folder: string): string[] {
  const problems: string[] = [];
  const {name: _, path, 'compression-level': __, ...rules} = upload.with ?? {};
  const paths = String(path).trim().split('\n').map((line) => line.trim().replace(/\/$/, ''));
  const all = [[folder], [`${folder}/*.tar`], [`${folder}/northgate-*.tar`], TARS.map((tar) => `${folder}/${tar}`)];
  if (!all.some((right) => right.length === paths.length && right.every((one) => paths.includes(one)))) {
    problems.push(`${id} does not upload exactly the three images: ${paths.join(', ')}`);
  }
  const right: typeof rules = {'retention-days': 1, 'if-no-files-found': 'error', overwrite: true};
  for (const key of new Set([...Object.keys(right), ...Object.keys(rules)])) {
    if (String(rules[key]) !== String(right[key])) {
      problems.push(`the upload of ${id} has ${key} ${rules[key]}, not ${right[key]}`);
    }
  }
  return problems;
}

/** E08_AC1, E08_AC2: what the two machines leave for `publish`. */
export function artifactProblems(text: string, run: Run): string[] {
  const jobs = jobsOf(text);
  const problems: string[] = [];
  const names: string[] = [];
  for (const id of Object.keys(MACHINES) as (keyof typeof MACHINES)[]) {
    const verify = jobs[id]?.steps?.find((step) => step.run?.trim() === './verify.sh');
    const env = {...(jobs[id]?.env as object), ...(verify?.env as object)} as Record<string, string>;
    const folder = String(env.NORTHGATE_IMAGES ?? '').replace(/\/$/, '');
    // Outside the working copy, and new on each machine.
    if (!/^\$\{\{\s*runner\.temp\s*\}\}\/[\w-]+$/.test(folder)) {
      problems.push(`the images of ${id} are not in a folder of runner.temp: ${folder}`);
    }
    const uploads = uploadsOf(jobs[id]);
    if (uploads.length !== 1) {
      problems.push(`${id} has ${uploads.length} steps that upload, not 1`);
    }
    for (const upload of uploads) {
      names.push(artifactOf(id, upload, run));
      problems.push(...uploadProblems(id, upload, folder));
    }
  }
  if (new Set(names).size !== names.length) {
    problems.push(`both machines leave an artifact with the same name, so one replaces the other: ${names[0]}`);
  }
  return problems;
}

/** E08_AC3: a difference between the two jobs would be a check that only one machine has. The names of the artifacts must be different. */
export function differentSteps(text: string): string[] {
  const jobs = jobsOf(text);
  const [first, second] = Object.keys(MACHINES).map((id) => {
    const {'runs-on': _, if: __, name: ___, steps, ...job} = jobs[id] ?? {};
    const same = (steps ?? []).map((step) => (actionOf(step) === UPLOAD ? {...step, with: {...step.with, name: ''}} : step));
    return [...same, job].map((one) => JSON.stringify(one));
  });
  const all = Array.from({length: Math.max(first.length, second.length)}, (_, index) => index);
  return all.filter((index) => first[index] !== second[index]).map((index) => `not the same in both jobs: ${first[index]} and ${second[index]}`);
}

/** What could run code of the repository or of the artifact, or build something, next to a token that writes. */
const COMMAND = String.raw`(?:^|[;|&({]|\b(?:then|do|else|exec)\b)\s*`;
const RUNS_CODE = [
  new RegExp(String.raw`${COMMAND}(?:(?:git|gh|bash|sh|source|eval|chmod|node|npm|npx)\s|\.\.?[\s/])`, 'm'),
  /\bdocker\s+(?:container\s+)?(?:run|exec|start|create|compose)\b/, /\bdocker\s+(?:image\s+|buildx\s+)?(?:build|bake)\b/,
];

/** E08_AC1, E08_AC2, E08_AC4 */
export function publishProblems(text: string): string[] {
  const job = publishJob(text);
  const problems: string[] = [];
  if (plain(job.if) !== PUBLISHES) {
    problems.push(`publish has another condition: ${plain(job.if)}`);
  }
  const needs = [job.needs ?? []].flat().map(String).sort(byName);
  if (needs.join() !== Object.keys(VERIFICATIONS).sort(byName).join()) {
    problems.push(`publish needs ${needs.join(' and ') || 'nothing'}, not every job that verifies`);
  }
  if (JSON.stringify(job.permissions) !== '{"packages":"write"}') {
    problems.push(`the permissions of publish are ${JSON.stringify(job.permissions)}, not only packages: write`);
  }
  for (const [id, {permissions}] of Object.entries(jobsOf(text)).filter(([name]) => name !== 'publish')) {
    // What a story allows a job, for example an identity for `sonar`.
    const allowed = Object.keys(EXCEPTIONS[VERIFY][id]?.permissions ?? {});
    if (JSON.stringify(permissions, (name, right) => (allowed.includes(name) ? undefined : right))?.includes('write')) {
      problems.push(`the job ${id} can write: ${JSON.stringify(permissions)}`);
    }
  }
  if (job['runs-on'] !== 'ubuntu-24.04' || ['container', 'services', 'strategy', 'uses'].some((key) => key in job)) {
    problems.push('publish does not run on ubuntu-24.04 itself');
  }
  if (job['timeout-minutes'] !== 15) {
    problems.push(`publish has timeout-minutes ${job['timeout-minutes']}, not 15`);
  }
  const all: [where: string, one: Job | Step][] = [
    ['publish', job], ...(job.steps ?? []).map((step, index): [string, Step] => [`step ${index + 1} of publish`, step]),
  ];
  for (const [where, one] of all) {
    if (one['continue-on-error'] !== undefined && one['continue-on-error'] !== false) {
      problems.push(`${where} has continue-on-error`);
    }
  }
  if (Object.keys(job.outputs ?? {}).sort(byName).join() !== [...NAMES].sort(byName).join()) {
    problems.push(`publish has the outputs ${Object.keys(job.outputs ?? {})}, not ${NAMES}`);
  }
  (job.steps ?? []).forEach((step, index) => {
    const where = `step ${index + 1} of publish`;
    if (step.if !== undefined) {
      problems.push(`${where} has an if`);
    }
    if (step.uses !== undefined && actionOf(step) !== DOWNLOAD) {
      problems.push(`${where} uses ${step.uses}`);
    }
    // Without these two, it only gets the artifacts of its own run.
    for (const key of ['run-id', 'repository', 'github-token'].filter((name) => name in (step.with ?? {}))) {
      problems.push(`${where} can get the artifact of another run: ${key}`);
    }
    const commands = (step.run ?? '').split('\n').filter((line) => !line.trim().startsWith('#')).join('\n');
    if (commands.includes(REGISTRY)) {
      problems.push(`${where} has the address of the registry in its text, not in env`);
    }
    for (const found of RUNS_CODE.flatMap((pattern) => pattern.exec(commands)?.[0] ?? [])) {
      problems.push(`${where} can run other code: ${found.trim()}`);
    }
  });
  return problems;
}

export type Published = Result & {outputs: Record<string, string>; summary: string};

/** The lines `name=value` and the texts between two marks, which a step leaves for GitHub. */
function valuesOf(file: string): Record<string, string> {
  const values: Record<string, string> = {};
  const lines = readFileSync(file, 'utf8').split('\n');
  for (let line = lines.shift(); line !== undefined; line = lines.shift()) {
    const [, long, mark] = /^([^=<]+)<<(.+)$/.exec(line) ?? [];
    if (long !== undefined) {
      values[long] = lines.splice(0, lines.indexOf(mark)).join('\n');
      lines.shift();
    } else if (line.includes('=')) {
      values[line.slice(0, line.indexOf('='))] = line.slice(line.indexOf('=') + 1);
    }
  }
  return values;
}

/** As `actions/download-artifact` v8: the files of one name go into the folder itself, the ones of several into a folder for each. */
function download(step: Step, artifacts: Map<string, string>, folder: string, value: (text: unknown) => string): void {
  const {name, pattern, path, 'merge-multiple': together, ...others} = step.with ?? {};
  if (Object.keys(others).some((key) => key !== 'digest-mismatch')) {
    throw new Error(`the test does not know this setting of ${DOWNLOAD}: ${Object.keys(others)}`);
  }
  const into = resolve(folder, value(path ?? '.'));
  if (name !== undefined) {
    const from = artifacts.get(value(name));
    if (from === undefined) {
      throw new Error(`there is no artifact ${value(name)}, only ${[...artifacts.keys()]}`);
    }
    cpSync(from, into, {recursive: true});
    return;
  }
  const wanted = new RegExp(`^${value(pattern ?? '*').replaceAll(/[.+?^${}()|[\]\\]/g, String.raw`\$&`).replaceAll('*', '.*')}$`);
  for (const [one, from] of artifacts) {
    if (wanted.test(one)) {
      cpSync(from, value(together ?? false) === 'true' ? into : join(into, one), {recursive: true});
    }
  }
}

/**
 * The steps of `publish`, as GitHub executes them, but with another registry.
 *
 * @param images the folder with the three files that each machine left
 * @param env    the settings of Docker of the test. Nothing else of this machine reaches a step
 */
export function runPublish(text: string, {run, images, registry, env, temp}: {
  run: Run; images: Record<Arch, string>; registry: string; env: Record<string, string>; temp: string;
}): Promise<Published> {
  const {jobs} = parsed(text).toJS() as Workflow;
  const artifacts = new Map<string, string>();
  for (const id of Object.keys(MACHINES) as (keyof typeof MACHINES)[]) {
    for (const upload of uploadsOf(jobs[id])) {
      artifacts.set(artifactOf(id, upload, run), images[MACHINES[id].arch]);
    }
  }
  return runJob(text, 'publish', {run, artifacts, registry, env, temp});
}

/**
 * The steps of a job, as GitHub executes them.
 *
 * @param artifacts the folder of each artifact of this run, by its name
 * @param needs     the outputs of the jobs that ended before
 * @param env       what a step gets of this machine, and nothing else
 */
export async function runJob(text: string, id: string, {run, artifacts = new Map(), needs = {}, registry = REGISTRY, env, temp}: {
  run: Run; artifacts?: Map<string, string>; needs?: Record<string, {outputs: Record<string, string>}>; registry?: string;
  env: Record<string, string>; temp: string;
}): Promise<Published> {
  const workflow = parsed(text).toJS() as Workflow;
  const job = workflow.jobs[id];
  if (job === undefined) {
    throw new Error(`verify.yaml has no job ${id}`);
  }
  const home = mkdtempSync(join(temp, `${id}-`));
  const [work, runnerTemp] = [join(home, 'work'), join(home, 'temp')];
  mkdirSync(work);
  mkdirSync(runnerTemp);

  const github = {
    ...run, repository: REPOSITORY, repository_owner: REPOSITORY.split('/')[0], actor: 'some-person', triggering_actor: 'some-person',
    token: TOKEN, workspace: work, server_url: 'https://github.example',
  };
  const steps: Record<string, {outputs: Record<string, string>}> = {};
  const contexts: Record<string, unknown> = {runner: {temp: runnerTemp, arch: 'X64', os: 'Linux'}, steps, needs, env: {}};
  const value = (one: unknown) => evaluate(String(one), github, contexts);
  // Only here the test changes something: the address.
  const settings = (all: unknown) => Object.fromEntries(Object.entries((all ?? {}) as object)
    .map(([key, one]) => [key, value(one).replaceAll(REGISTRY, registry)]));

  let left: Record<string, string> = {};
  let output = '';
  let summary = '';
  const outputs = () => Object.fromEntries(Object.entries(job.outputs ?? {}).map(([key, one]) => [key, value(one)]));
  for (const [index, step] of (job.steps ?? []).entries()) {
    const known = {...settings(workflow.env)};
    contexts.env = known;
    Object.assign(known, settings(job.env), left);
    Object.assign(known, settings(step.env));
    if (step.uses !== undefined) {
      download(step, artifacts, work, value);
      continue;
    }
    const files = Object.fromEntries(['OUTPUT', 'ENV', 'STEP_SUMMARY', 'PATH'].map((name) => [`GITHUB_${name}`, join(home, `${index}-${name}`)]));
    Object.values(files).forEach((file) => writeFileSync(file, ''));
    const script = join(home, `${index}.sh`);
    writeFileSync(script, value(step.run));
    const shell = step.shell ?? job.defaults?.run?.shell ?? workflow.defaults?.run?.shell;
    const result = await execute('bash', shell === undefined ? ['-e', script] : ['--noprofile', '--norc', '-eo', 'pipefail', script], {
      cwd: resolve(work, value(step['working-directory'] ?? '.')), canBeStopped: true,
      env: {
        HOME: home, CI: 'true', GITHUB_ACTIONS: 'true', GITHUB_REPOSITORY: REPOSITORY, GITHUB_REPOSITORY_OWNER: github.repository_owner,
        GITHUB_ACTOR: github.actor, GITHUB_REF: String(run.ref), GITHUB_REF_NAME: String(run.ref_name), GITHUB_SHA: String(run.sha),
        GITHUB_RUN_ID: String(run.run_id), GITHUB_SERVER_URL: github.server_url, GITHUB_WORKSPACE: work, RUNNER_TEMP: runnerTemp,
        ...env, ...known, ...files,
      },
    });
    output += result.output;
    summary += readFileSync(files.GITHUB_STEP_SUMMARY, 'utf8');
    left = {...left, ...valuesOf(files.GITHUB_ENV)};
    if (step.id !== undefined) {
      steps[step.id] = {outputs: valuesOf(files.GITHUB_OUTPUT)};
    }
    if (result.code !== 0) {
      return {...result, output, outputs: outputs(), summary};
    }
  }
  return {code: 0, stdout: '', output, outputs: outputs(), summary};
}

/** Every file below a folder, also of a save that was stopped. */
export function filesIn(folder: string): string[] {
  return existsSync(folder)
    ? readdirSync(folder, {recursive: true, withFileTypes: true}).filter((file) => file.isFile()).map((file) => file.name).sort(byName) : [];
}
