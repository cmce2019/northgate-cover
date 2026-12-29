import {expect} from '@playwright/test';
import {chmodSync, cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {dirname, join} from 'node:path';
import {execute} from '../checkout';
import {gitEnvironment, ROOT} from './readme';

/*
 * A person who pastes the blocks of extras/deploy/README.md into a terminal, without a cluster and without GitHub. The server is a folder with the
 * branches that CI writes. Git and `check-release.sh` are real. `kubectl`, `kind`, `docker`, `helm` and the two scripts that start clusters
 * are false: they write down each call, and the scripts refuse what the real ones refuse.
 */
export type Environment = 'dev' | 'prod';
export type Call = {program: string; args: string; code: number};
export type Pasted = {output: string; calls: Call[]};

/** zsh where there is one: a new Mac has it, and it does not take what Bash takes. */
export const SHELLS = [...['/bin/zsh', '/usr/bin/zsh'].filter((file) => existsSync(file)).slice(0, 1), '/bin/bash'];
export const PASSWORD = 'false-password-of-argocd';
export const GITHUB_REFUSES = 'Changes must be made through a pull request';

const REAL_GIT = ['/usr/bin/git', '/bin/git'].find((file) => existsSync(file));
const RECORD = 'printf "%s\\t%s\\t%s\\n" "$(basename "$0")" "$*" "$code" >>"$CALLS"\nexit "$code"';
const FALSE_ENVIRONMENT = `code=0
case "$1 $2" in
  "create dev" | "create prod")
    if ! ${REAL_GIT} --git-dir="$SERVER" rev-parse --verify --quiet "refs/heads/deployed/$2" >/dev/null; then
      echo "There is no branch deployed/$2 yet. Nothing was changed." >&2; code=1
    else touch "$STARTED/$2"; fi ;;
  "agents dev" | "agents prod" | "delete dev" | "delete prod")
    [ -e "$STARTED/$2" ] || { echo "There is no cluster northgate-$2." >&2; code=1; } ;;
  *) echo "Usage" >&2; code=2 ;;
esac
${RECORD}`;
const FALSE_PROGRAM = `code=0
case "$*" in *argocd-initial-admin-secret*) printf %s ${PASSWORD} | base64 ;; esac
${RECORD}`;
// Of GitHub: no push into release. It writes down whether the refused commit would have changed a file.
const RULE = `#!/bin/bash
while read -r old new ref; do
  if [ "$ref" = refs/heads/release ] && [ "\${old//0/}" != "" ]; then
    git diff --quiet "$old" "$new" && echo same >>"$REFUSED" || echo different >>"$REFUSED"
    echo "${GITHUB_REFUSES}" >&2; exit 1
  fi
done`;

export const digest = (branch: string, version: string) => `sha256:${Buffer.from(`${branch} ${version}`).toString('hex').padEnd(64, '0').slice(0, 64)}`;

/** The file of images that CI writes. Each of the three tags has the commit. */
function images(branch: string, version: string): string {
  return `images:\n${['api', 'keycloak', 'web'].map((name) =>
    `  - name: northgate-${name}\n    newTag: ${branch}-${version}\n    digest: ${digest(branch, version)}\n`).join('')}`;
}

export class Terminal {
  readonly folder = realpathSync(mkdtempSync(join(tmpdir(), 'northgate-readme-')));
  private readonly work = join(this.folder, 'work');
  private readonly server = join(this.folder, 'server');
  private readonly calls = join(this.folder, 'calls');
  private readonly started = join(this.folder, 'started');
  private readonly env: NodeJS.ProcessEnv = {
    ...Object.fromEntries(Object.entries(gitEnvironment()).filter(([name]) => !/^(HARNESS_|NORTHGATE_|BASH_ENV$|ENV$|ZDOTDIR$|KUBECONFIG$)/.test(name))),
    // Nothing of the person, and no real program that starts something.
    HOME: this.folder, PATH: `${join(this.folder, 'tools')}:/usr/bin:/bin`, GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_NOSYSTEM: '1',
    GIT_TERMINAL_PROMPT: '0', GIT_PAGER: 'cat', LC_ALL: 'C',
    GIT_AUTHOR_NAME: 'Test', GIT_AUTHOR_EMAIL: 'test@example.com', GIT_COMMITTER_NAME: 'Test', GIT_COMMITTER_EMAIL: 'test@example.com',
    CALLS: this.calls, SERVER: this.server, STARTED: this.started, REFUSED: join(this.folder, 'refused'),
  };

  /** `main` with one commit, which is in `release`, and the clone of a person that knows only this. */
  async create(): Promise<this> {
    for (const folder of ['tools', 'work', 'started']) {
      mkdirSync(join(this.folder, folder));
    }
    for (const file of ['calls', 'refused']) {
      writeFileSync(join(this.folder, file), '');
    }
    for (const name of ['kubectl', 'kind', 'docker', 'helm', 'gh', 'curl', 'open']) {
      this.program(join(this.folder, 'tools', name), FALSE_PROGRAM);
    }
    this.program(join(this.folder, 'tools/git'), `code=0\n${REAL_GIT} "$@" || code=$?\n${RECORD}`);
    await this.git('init', '--quiet', '--template=', '--initial-branch=main');
    mkdirSync(join(this.work, 'extras/deploy'), {recursive: true});
    // The real one, with only its own exit code written down and not the ones of each Git inside.
    cpSync(join(ROOT, 'extras/deploy/check-release.sh'), join(this.work, 'extras/deploy/real-check-release.sh'));
    this.program(join(this.work, 'extras/deploy/check-release.sh'),
      `code=0\nPATH=/usr/bin:/bin "$(dirname "$0")/real-check-release.sh" "$@" || code=$?\n${RECORD}`);
    this.program(join(this.work, 'extras/deploy/environment.sh'), FALSE_ENVIRONMENT);
    this.program(join(this.work, 'extras/deploy/cluster.sh'), FALSE_PROGRAM);
    const example = images('example', 'none');
    await this.commit('S01: The first version', {
      'README.md': 'Text\n', 'app.txt': '1\n', 'extras/deploy/base/api.yaml': 'version: 1\n',
      'extras/deploy/overlays/dev/images/kustomization.yaml': example, 'extras/deploy/overlays/prod/images/kustomization.yaml': example,
    });
    await this.git('branch', 'release');
    await this.git('clone', '--quiet', '--template=', '--bare', '.', this.server);
    mkdirSync(join(this.server, 'hooks'));
    writeFileSync(join(this.server, 'hooks/pre-receive'), RULE, {mode: 0o755});
    await this.git('remote', 'add', 'origin', this.server);
    await this.git('fetch', '--quiet', 'origin');
    return this;
  }

  delete(): void {
    rmSync(this.folder, {recursive: true, force: true});
  }

  private program(file: string, text: string): void {
    writeFileSync(file, `#!/bin/bash\n${text}\n`);
    chmodSync(file, 0o755);
  }

  private async git(...args: string[]): Promise<string> {
    const {code, stdout, output} = await execute(REAL_GIT!, args, {cwd: this.work, env: this.env});
    expect(code, `git ${args.join(' ')}: ${output}`).toBe(0);
    return stdout.trim();
  }

  onServer(...args: string[]): Promise<string> {
    return this.git(`--git-dir=${this.server}`, ...args);
  }

  private async commit(message: string, files: Record<string, string>): Promise<string> {
    for (const [name, text] of Object.entries(files)) {
      mkdirSync(dirname(join(this.work, name)), {recursive: true});
      writeFileSync(join(this.work, name), text);
    }
    await this.git('add', '--all');
    await this.git('commit', '--quiet', '--message', message);
    return this.git('rev-parse', 'HEAD');
  }

  /** What happens on GitHub, so the clone of the person does not know it: a merge into `main`, and then its job `deploy`. */
  async mergeIntoMain(number: number): Promise<string> {
    const commit = await this.commit(`S0${number}: Version ${number}`, {'app.txt': `${number}\n`, 'extras/deploy/base/api.yaml': `version: ${number}\n`});
    await this.send('main', commit);
    await this.deploy('dev', commit);
    return commit;
  }

  /** A person merges `main` into `release`, and its job `deploy` runs. */
  async mergeIntoRelease(): Promise<string> {
    const commit = await this.onServer('commit-tree', 'main^{tree}', '-p', 'release', '-p', 'main', '-m', 'Merge main into release');
    await this.onServer('update-ref', 'refs/heads/release', commit);
    await this.deploy('prod', commit);
    return commit;
  }

  /** Writes only the folder `extras/deploy/` of the version, as `deploy/`, with the images. `wrong` is what a mistake of the job would add. */
  async deploy(environment: Environment, version: string, wrong: Record<string, string> = {}): Promise<string> {
    const env = {...this.env, GIT_INDEX_FILE: join(this.folder, 'index'), GIT_DIR: this.server};
    rmSync(env.GIT_INDEX_FILE, {force: true});
    const run = async (args: string[], input?: string) => {
      const {code, stdout, output} = await execute(REAL_GIT!, args, {cwd: this.folder, env, input});
      expect(code, `git ${args.join(' ')}: ${output}`).toBe(0);
      return stdout.trim();
    };
    await run(['update-index', '--index-info'], `${await run(['ls-tree', '-r', `${version}:extras`, '--', 'deploy'])}\n`);
    const branch = environment === 'dev' ? 'main' : 'release';
    const files = {[`deploy/overlays/${environment}/images/kustomization.yaml`]: images(branch, version), ...wrong};
    for (const [name, text] of Object.entries(files)) {
      const blob = await run(['hash-object', '-w', '--stdin'], text);
      await run(['update-index', '--add', '--cacheinfo', `100644,${blob},${name}`]);
    }
    const tip = await run(['for-each-ref', '--format=%(objectname)', `refs/heads/deployed/${environment}`]);
    const commit = await run(['commit-tree', await run(['write-tree']), ...(tip ? ['-p', tip] : []), '-m', `Deploy ${version}`]);
    await run(['update-ref', `refs/heads/deployed/${environment}`, commit]);
    return commit;
  }

  private async send(branch: string, commit: string): Promise<void> {
    await this.onServer('fetch', '--quiet', this.work, commit);
    await this.onServer('update-ref', `refs/heads/${branch}`, commit);
  }

  start(...environments: Environment[]): void {
    environments.forEach((environment) => writeFileSync(join(this.started, environment), ''));
  }

  /** The person changes a file, as a step asks. */
  edit(): void {
    writeFileSync(join(this.work, 'README.md'), 'Another text\n');
  }

  /** `same` for each refused push into `release` that has no change. */
  refused(): string[] {
    return readFileSync(join(this.folder, 'refused'), 'utf8').split('\n').filter(Boolean);
  }

  branches(): Promise<string> {
    return this.onServer('for-each-ref', '--format=%(refname) %(objectname)');
  }

  /** In a new terminal, in the root folder, line by line. Without the settings of a person, except an alias that many have. */
  async paste(block: string, shell = SHELLS[0]): Promise<Pasted> {
    writeFileSync(this.calls, '');
    const zsh = shell.endsWith('zsh');
    // Interactive, because only there zsh takes a # as a word and an alias as a command.
    const input = `${zsh ? 'PS1= PS2= RPS1=\nunsetopt prompt_sp prompt_cr\nalias k=kubectl\n' : ''}${block}\n`;
    const {output} = await execute(shell, zsh ? ['-f', '-i'] : ['--norc', '--noprofile', '-s'], {cwd: this.work, env: this.env, input});
    const calls = readFileSync(this.calls, 'utf8').split('\n').filter(Boolean).map((line) => {
      const [program, args, code] = line.split('\t');
      // Two ways to write the same.
      return {program, args: args.replace(/--namespace[ =]/g, '-n '), code: Number(code)};
    });
    return {output, calls};
  }

  /** The folder as it is now, to go back to it after a block that changes something. */
  remember(): () => void {
    const names = ['work', 'server', 'started'];
    names.forEach((name) => cpSync(join(this.folder, name), join(this.folder, `${name}.before`), {recursive: true}));
    return () => names.forEach((name) => {
      rmSync(join(this.folder, name), {recursive: true, force: true});
      cpSync(join(this.folder, `${name}.before`), join(this.folder, name), {recursive: true});
    });
  }
}

/** What the shell itself says when it does not understand a line. */
export function shellErrors(output: string): string[] {
  return output.split('\n').filter((line) => /^(zsh|bash|\/bin\/bash)(: line \d+)?: |command not found|parse error|syntax error/.test(line)
    && !/no job control/.test(line));
}
