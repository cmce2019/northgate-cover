import {execFileSync} from 'node:child_process';
import {chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync} from 'node:fs';
import {join} from 'node:path';
import {REPOSITORY, runJob, TOKEN, type Published} from './publish';
import {evaluate, parsed, plain, push, type Job, type Run, type Step, type Workflow} from './workflows';

/*
 * The job `deploy` of `verify.yaml`: when it runs, what it may do, and its steps as they are in the file, with a repository of the test in the
 * place of GitHub. `false-gh.cjs` answers the calls. Nothing leaves this machine.
 */
export type Environment = 'dev' | 'prod';
/** What decides the environment, the branch that it follows, and the file with its images there. The tags of its images start with `source`. */
export const ENVIRONMENTS = {
  dev: {source: 'main', branch: 'deployed/dev', images: 'deploy/overlays/dev/images/kustomization.yaml'},
  prod: {source: 'release', branch: 'deployed/prod', images: 'deploy/overlays/prod/images/kustomization.yaml'},
} as const;
/** Where the folder `deploy/` of a branch `deployed/*` is in a commit of `main` or `release`. */
export const inCommit = (path: string): string => `extras/${path}`;
export const otherThan = (environment: Environment): Environment => (environment === 'dev' ? 'prod' : 'dev');
/** GitHub shows it, and one job writes for both environments. */
const NAME = 'deploy (deployed/*)';

const jobsOf = (text: string) => (parsed(text).toJS() as Workflow).jobs;

export function deployJob(text: string): Job {
  const {deploy} = jobsOf(text);
  if (deploy === undefined) {
    throw new Error('verify.yaml has no job deploy');
  }
  return deploy;
}

export type JobResult = 'success' | 'failure' | 'cancelled' | 'skipped';

/**
 * How each job of a run ends, by the rules of GitHub: a job waits for the ones that it needs. Without a function of the state in its
 * condition it runs only if all of them, and the ones before them, ended well.
 *
 * @param ends how a job ends if it starts. Without a name here it ends well
 */
export function resultsOf(text: string, run: Run, ends: Record<string, JobResult> = {}): Record<string, JobResult> {
  const jobs = jobsOf(text);
  const results: Record<string, JobResult> = {};
  const needsOf = (id: string) => [jobs[id].needs ?? []].flat().map(String);
  const before = (id: string): string[] => needsOf(id).flatMap((one) => [one, ...before(one)]);
  const end = (id: string): JobResult => {
    if (results[id] !== undefined) {
      return results[id];
    }
    const [direct, all] = [needsOf(id), before(id)].map((ids) => ids.map((one) => end(one)));
    const success = () => all.every((one) => one === 'success');
    const condition = jobs[id].if === undefined ? 'true' : plain(jobs[id].if);
    const contexts = {
      success, always: () => true, failure: () => all.includes('failure'), cancelled: () => Object.values(ends).includes('cancelled'),
      // Nobody has set it. An empty text, because without the name the evaluator takes it for a variable that exists.
      vars: {SONAR_PROJECT_KEY: ''},
      needs: Object.fromEntries(needsOf(id).map((one, index) => [one, {result: direct[index], outputs: {}}])),
    };
    const isTrue = evaluate(`\${{ ${condition} }}`, {...run, repository: REPOSITORY}, contexts) === 'true';
    const starts = isTrue && (/\b(success|always|failure|cancelled)\s*\(/.test(condition) || success());
    results[id] = starts ? ends[id] ?? 'success' : 'skipped';
    return results[id];
  };
  Object.keys(jobs).forEach(end);
  return results;
}

/** What could run code of the repository next to a token that can write in it. `gh` alone only reads and writes data. */
const RUNS_CODE = /(?:^|[;|&({]|\b(?:then|do|else|exec)\b)\s*(?:(?:git|bash|sh|zsh|source|eval|chmod|node|python3?|perl|ruby|awk|npm|npx|docker|kubectl|jq)\s|\.\.?[\s/])/m;

/** E28_AC3: `verify-cluster` prepares its machine as `verify` does, so no test fails only because something is not installed. */
export function preparationProblems(text: string): string[] {
  const [first, second] = [['verify', './verify.sh'], ['verify-cluster', './verify.sh cluster']].map(([id, command]) => {
    const steps = jobsOf(text)[id]?.steps ?? [];
    return steps.slice(0, steps.findIndex(({run}) => run?.trim() === command)).map((step) => JSON.stringify(step));
  });
  return Array.from({length: Math.max(first.length, second.length)}, (_, index) => index).filter((index) => first[index] !== second[index])
    .map((index) => `step ${index + 1} is not the same in verify and verify-cluster: ${first[index]} and ${second[index]}`);
}

/** E28_AC1, E22_AC2 */
export function deployProblems(text: string): string[] {
  const job = deployJob(text);
  const problems: string[] = [];
  // The page of the run shows it.
  if (job.name !== NAME) {
    problems.push(`deploy is called ${job.name}, not ${NAME}`);
  }
  // It could wait for an approval of its own, or bring secrets.
  if ('environment' in job) {
    problems.push('deploy has an environment');
  }
  // It is skipped when `publish` is, whose condition has the two branches. A second condition could say something else.
  if (job.if !== undefined) {
    problems.push(`deploy has a condition of its own: ${plain(job.if)}`);
  }
  const needs = [job.needs ?? []].flat().map(String);
  if (needs.join() !== 'publish') {
    problems.push(`deploy needs ${needs.join(' and ') || 'nothing'}, not publish`);
  }
  if (JSON.stringify(job.permissions) !== '{"contents":"write"}') {
    problems.push(`the permissions of deploy are ${JSON.stringify(job.permissions)}, not only contents: write`);
  }
  if (job['runs-on'] !== 'ubuntu-24.04' || ['container', 'services', 'strategy', 'uses'].some((key) => key in job)) {
    problems.push('deploy does not run on ubuntu-24.04 itself');
  }
  // `gh` has no limit of its own that we know of, and GitHub would wait 6 hours.
  if (job['timeout-minutes'] !== 5) {
    problems.push(`deploy has timeout-minutes ${job['timeout-minutes']}, not 5`);
  }
  // GitHub keeps one waiting job for each group and cancels the others.
  if (job.concurrency !== undefined) {
    problems.push('deploy has a concurrency group, where another run can cancel it');
  }
  if (job['continue-on-error'] !== undefined && job['continue-on-error'] !== false) {
    problems.push('deploy has continue-on-error');
  }
  (job.steps ?? []).forEach((step: Step, index) => {
    const where = `step ${index + 1} of deploy`;
    if (step.uses !== undefined) {
      problems.push(`${where} uses ${step.uses}`);
    }
    if (/\b(dev|prod)\b/.test(step.name ?? '')) {
      problems.push(`${where} has the name of one environment: ${step.name}`);
    }
    if (step.if !== undefined) {
      problems.push(`${where} has an if`);
    }
    if (step['continue-on-error'] !== undefined && step['continue-on-error'] !== false) {
      problems.push(`${where} has continue-on-error`);
    }
    const commands = (step.run ?? '').split('\n').filter((line) => !line.trim().startsWith('#')).join('\n');
    const found = RUNS_CODE.exec(commands)?.[0];
    if (found !== undefined) {
      problems.push(`${where} can run other code: ${found.trim()}`);
    }
  });
  return problems;
}

/** The call with the number `nth` that has this method and a path like this. Until `last`, or `null` for every later one too. */
type Trouble = {method?: string; path?: string; nth?: number; last?: number | null} & (
  /** `network`: GitHub did not get it. `lost`: GitHub did it, and the answer did not arrive. */
  | {what: 'network' | 'lost'}
  | {what: 'refuse'; status: number; message: string}
  /** Somebody else moves a branch just before the call: the first time to the first commit, and so on. */
  | {what: 'move'; ref: string; commit: string[]}
  /** The Bash of the step gets it while the call runs, as from a person who cancels the job. GitHub still does the call. */
  | {what: 'signal'; signal: 'SIGINT' | 'SIGTERM'}
  /** Every new tree with a folder `deploy/` gets these files too, or loses the ones with `null`, or is `tree`. The answer names the changed one. */
  | {what: 'spoil'; files?: Record<string, {text: string; mode?: string} | null>; tree?: string}
  /** GitHub cuts a list of all files off after so many entries, and says so in `truncated`, as the documentation tells. */
  | {what: 'cut'; entries: number});
export type Call = {method: string; path: string; query: Record<string, string>; body: Record<string, unknown>; args: string[]};
export type Outputs = Record<'api' | 'web' | 'keycloak', string>;
/** A pause of the job, after this number of calls. */
export type Pause = {calls: number; time: string};
export type Deployed = Published & {environment: Environment; calls: Call[]; pauses: Pause[]; forbidden: string[]};

/** The writes that the job needs. Everything else, such as another branch or a new run of a workflow, is one too many. */
const writesOf = (environment: Environment) => [
  ...['trees', 'blobs', 'commits', `refs refs/heads/${ENVIRONMENTS[environment].branch}`].map((what) => `POST git/${what}`),
  `PATCH git/refs/heads/${ENVIRONMENTS[environment].branch}`,
];
/** Programs with no place in this job. Not every machine of a developer has `jq`, so with it the step fails on all of them. */
const FORBIDDEN = ['git', 'curl', 'wget', 'docker', 'kubectl', 'argocd', 'ssh', 'npm', 'npx', 'node', 'python3', 'perl', 'ruby', 'awk', 'jq', 'yq'];

/** A bare repository in the place of the one of GitHub, and `gh` that asks it. */
export class FalseGitHub {
  private readonly tools: string;
  private readonly git = execFileSync('/bin/sh', ['-c', 'command -v git'], {encoding: 'utf8'}).trim();

  /** @param folder an empty folder of the test, which the test deletes */
  constructor(private readonly folder: string, readonly bare: string) {
    this.tools = join(folder, 'tools');
    mkdirSync(this.tools);
    writeFileSync(join(folder, 'settings.json'), JSON.stringify({git: this.git, bare, repository: REPOSITORY, token: TOKEN, test: process.pid}));
    this.tool('gh', `exec "${process.execPath}" "${join(__dirname, 'false-gh.cjs')}" "${folder}" "$@"`);
    // Nobody waits. It only writes down when and how long the job wanted to.
    this.tool('sleep', `echo "$(grep -c '' "${folder}/calls.jsonl") $*" >>"${folder}/pauses.txt"`);
    FORBIDDEN.forEach((name) => this.tool(name, `echo "${name} $*" >>"${folder}/forbidden.txt"\nexit 1`));
  }

  private tool(name: string, script: string): void {
    writeFileSync(join(this.tools, name), `#!/bin/bash\n${script}\n`);
    chmodSync(join(this.tools, name), 0o755);
  }

  /**
   * The steps of `deploy` for a push of this commit to the branch of the environment, with what goes wrong.
   *
   * @param run what is different in the run, for example its `ref`
   */
  async deploy(text: string, commit: string, outputs: Outputs, troubles: Trouble[] = [], environment: Environment = 'prod', run: Run = {}): Promise<Deployed> {
    deployJob(text);
    const file = (name: string) => join(this.folder, name);
    ['calls.jsonl', 'pauses.txt', 'forbidden.txt'].forEach((name) => writeFileSync(file(name), ''));
    writeFileSync(file('plan.json'), JSON.stringify(troubles));
    const result = await runJob(text, 'deploy', {
      run: {...push(ENVIRONMENTS[environment].source, 1), sha: commit, ...run}, needs: {publish: {outputs}},
      env: {PATH: `${this.tools}:${process.env.PATH}`}, temp: mkdtempSync(join(this.folder, 'run-')),
    });
    const lines = (name: string) => readFileSync(file(name), 'utf8').split('\n').filter((line) => line !== '');
    const pauses = lines('pauses.txt').map((line) => line.split(' ')).map(([calls, ...time]) => ({calls: Number(calls), time: time.join(' ')}));
    return {...result, environment, calls: lines('calls.jsonl').map((line) => JSON.parse(line) as Call), pauses, forbidden: lines('forbidden.txt')};
  }
}

/** What a run did and may never do, whatever its result. */
export function forbiddenIn({calls, forbidden, output, summary, environment}: Deployed): string[] {
  const writes = calls.filter(({method}) => method !== 'GET').map(({method, path, body}) => `${method} ${path}${path === 'git/refs' ? ` ${body.ref}` : ''}`);
  const other = ENVIRONMENTS[otherThan(environment)];
  // Also a question is one too many: what one environment has says nothing about the other one.
  const ofTheOther = (text: string) => [other.branch, other.images.replace(/^deploy\//, '')].some((name) => text.includes(name));
  return [
    ...forbidden, ...writes.filter((write) => !writesOf(environment).includes(write)),
    ...calls.filter(({args}) => ofTheOther(args.join('\n'))).map(({method, path}) => `${method} ${path} is about ${other.branch}`),
    ...(ofTheOther(output + summary) ? [`a message is about ${other.branch}: ${output}${summary}`] : []),
    ...calls.filter(({body}) => body.force !== undefined && body.force !== false).map(({path}) => `${path} with force`),
    ...(JSON.stringify([calls, output, summary]).includes(TOKEN) ? ['the token is in an argument or in the output'] : []),
  ];
}

export type Tree = Record<string, {text: string; mode?: string}>;

/** The repository on this machine, with the branches `main` and `release`. */
export class Repository {
  readonly bare: string;

  constructor(private readonly folder: string) {
    this.bare = join(folder, 'repository.git');
    execFileSync('git', ['init', '--quiet', '--bare', '--initial-branch=main', this.bare]);
  }

  private run(args: string[], env: Record<string, string> = {}, cwd?: string): string {
    return execFileSync('git', [`--git-dir=${this.bare}`, ...args], {
      cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'],
      env: {
        PATH: process.env.PATH, GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_NOSYSTEM: '1', ...env,
        GIT_AUTHOR_NAME: 'Test', GIT_AUTHOR_EMAIL: 'test@example.com', GIT_COMMITTER_NAME: 'Test', GIT_COMMITTER_EMAIL: 'test@example.com',
      },
    }).trim();
  }

  /** A commit that no branch has yet. */
  commit(message: string, parents: string[], files: Tree): string {
    const [work, index] = ['work-', 'index-'].map((name) => mkdtempSync(join(this.folder, name)));
    for (const [path, {text, mode}] of Object.entries(files)) {
      mkdirSync(join(work, path, '..'), {recursive: true});
      writeFileSync(join(work, path), text, {mode: mode === '100755' ? 0o755 : 0o644});
    }
    const env = {GIT_WORK_TREE: work, GIT_INDEX_FILE: join(index, 'index')};
    this.run(['add', '--all', '--force', '.'], env, work);
    return this.commitTree(message, parents, this.run(['write-tree'], env));
  }

  /** A commit with the files of another one, as "Roll back" makes it. */
  commitTree(message: string, parents: string[], tree: string): string {
    return this.run(['commit-tree', tree, ...parents.flatMap((parent) => ['-p', parent]), '-m', message]);
  }

  move(ref: string, commit: string | undefined): void {
    this.run(commit === undefined ? ['update-ref', '-d', ref] : ['update-ref', ref, commit]);
  }

  /** Every branch and tag with its commit. */
  refs(): Record<string, string> {
    return Object.fromEntries(this.run(['for-each-ref', '--format=%(refname) %(objectname)']).split('\n').filter(Boolean)
      .map((line) => line.split(' ') as [string, string]));
  }

  parents(commit: string): string[] {
    return this.run(['show', '--no-patch', '--format=%P', commit]).split(' ').filter(Boolean);
  }

  message(commit: string): string {
    return this.run(['show', '--no-patch', '--format=%B', commit]);
  }

  tree(commit: string): string {
    return this.run(['rev-parse', `${commit}^{tree}`]);
  }

  /** The tree without a file. */
  emptyTree(): string {
    return this.run(['mktree'], {}, undefined);
  }

  /** Every file with its mode and its content. */
  files(commit: string): Tree {
    return Object.fromEntries(this.run(['ls-tree', '-r', commit]).split('\n').filter(Boolean).map((line) => {
      const [, mode, sha, path] = /^(\d+) \w+ (\w+)\t(.*)$/.exec(line)!;
      return [path, {text: execFileSync('git', [`--git-dir=${this.bare}`, 'cat-file', 'blob', sha], {encoding: 'utf8'}), mode}];
    }));
  }

  delete(): void {
    if (existsSync(this.folder)) {
      rmSync(this.folder, {recursive: true, force: true});
    }
  }
}
