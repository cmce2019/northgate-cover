import {existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {delimiter, dirname, join} from 'node:path';
import {expect, test} from '@playwright/test';
import {execute, type Result} from '../checkout';
import {DEPLOY, passwordCommand} from './manifests';

/*
 * The commands of "Roll back" in extras/deploy/README.md, as a person pastes them, in repositories of the test. A false git takes only the push:
 * it changes the folder that is the server here, refuses what GitHub refuses, and deletes the branch when nothing is before the `:`.
 */
const REAL_GIT = ['/usr/bin/git', '/bin/git'].find((file) => existsSync(file));
const FALSE_PUSH = `[ "$1" = push ] || exec ${REAL_GIT} "$@"
echo "$*" >>"$PUSHES"
[ $# -eq 3 ] && [ "$2" = origin ] || { echo "The false push does not know: $*" >&2; exit 64; }
case $3 in *:refs/heads/?*) ;; *) echo "error: src refspec $3 does not match any" >&2; exit 1 ;; esac
new=\${3%%:*} branch=\${3#*:}
[ -n "$new" ] || { git --git-dir="$SERVER" update-ref -d "$branch"; echo " - [deleted] $branch" >&2; exit; }
git --git-dir="$SERVER" fetch --quiet "$PWD" "$new" || exit 1
old=$(git --git-dir="$SERVER" rev-parse --verify --quiet "$branch")
git --git-dir="$SERVER" merge-base --is-ancestor "$old" "$new" || { echo "! [rejected] $new -> $branch (non-fast-forward)" >&2; exit 1; }
git --git-dir="$SERVER" update-ref "$branch" "$new" "$old"`;

/** The shells of a person: the one of a new Mac is zsh. */
const SHELLS = ['/bin/bash', ...['/bin/zsh', '/usr/bin/zsh'].filter((file) => existsSync(file)).slice(0, 1)];

let folder: string;
let [work, server, pushes] = ['', '', ''];

test.beforeEach(async () => {
  folder = realpathSync(mkdtempSync(join(tmpdir(), 'northgate-')));
  [work, server, pushes] = ['work', 'server', 'pushes.txt'].map((name) => join(folder, name));
  mkdirSync(join(folder, 'tools'));
  writeFileSync(join(folder, 'tools/git'), `#!/bin/bash\n${FALSE_PUSH}\n`, {mode: 0o755});
  writeFileSync(pushes, '');
  mkdirSync(work);
  await git('init', '--quiet', '--initial-branch=main');
});
test.afterEach(() => rmSync(folder, {recursive: true, force: true}));

function sh(command: string, shell = '/bin/bash', env: NodeJS.ProcessEnv = {}): Promise<Result> {
  // zsh without the configuration of the person.
  return execute(shell, [...(shell.endsWith('zsh') ? ['-f'] : []), '-c', command], {cwd: work, env: {
    ...process.env, PATH: [join(folder, 'tools'), process.env.PATH].join(delimiter), SERVER: server, PUSHES: pushes,
    GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_NOSYSTEM: '1', GIT_PAGER: 'cat',
    GIT_AUTHOR_NAME: 'Test', GIT_AUTHOR_EMAIL: 'test@example.com', GIT_COMMITTER_NAME: 'Test', GIT_COMMITTER_EMAIL: 'test@example.com', ...env,
  }});
}

async function git(...args: string[]): Promise<string> {
  const {code, stdout, output} = await sh(`git ${args.map((arg) => `'${arg}'`).join(' ')}`);
  expect(code, output).toBe(0);
  return stdout.trim();
}

const onServer = (...args: string[]) => git(`--git-dir=${server}`, ...args);

async function commit(message: string, files: Record<string, string>): Promise<void> {
  for (const [name, text] of Object.entries(files)) {
    mkdirSync(dirname(join(work, name)), {recursive: true});
    writeFileSync(join(work, name), text);
  }
  await git('add', '--all');
  await git('commit', '--quiet', '--message', message);
}

/** Takes main into release, as a pull request does, and puts that version into deployed/prod, as the job of CI does: only extras/deploy, as deploy. */
async function publish(version: string): Promise<string> {
  const merge = await git('commit-tree', 'main^{tree}', ...(await has('release') ? ['-p', 'release'] : []), '-p', 'main', '-m', `Release ${version}`);
  await git('update-ref', 'refs/heads/release', merge);
  const tree = await sh('git ls-tree release:extras deploy | git mktree');
  const deployed = await git('commit-tree', tree.stdout.trim(), ...(await has('deployed/prod') ? ['-p', 'deployed/prod'] : []), '-m', `Version ${version}`);
  await git('update-ref', 'refs/heads/deployed/prod', deployed);
  return deployed;
}

const has = async (branch: string): Promise<boolean> => (await sh(`git rev-parse --verify --quiet refs/heads/${branch}`)).code === 0;

/** Two versions on the server, and a person who has the first one of both only in main. */
async function twoVersions(): Promise<[string, string]> {
  await commit('First', {'extras/deploy/images.yaml': 'images: 1\n', 'app.txt': 'one\n'});
  const first = await publish('1');
  await commit('Second', {'extras/deploy/images.yaml': 'images: 2\n', 'app.txt': 'two\n', 'migration.sql': 'new\n'});
  const second = await publish('2');
  await git('clone', '--quiet', '--bare', work, server);
  // The person has no branch of the versions, only the ones of the server.
  await git('update-ref', '-d', 'refs/heads/deployed/prod');
  await git('remote', 'add', 'origin', server);
  return [first, second];
}

/** The part of extras/deploy/README.md below a heading. */
function section(title: RegExp): string {
  const parts = readFileSync(join(DEPLOY, 'README.md'), 'utf8').split(/^(?=#{2,} )/m).filter((part) => title.test(part.split('\n')[0]));
  expect(parts, `one part with the heading ${title}`).toHaveLength(1);
  return parts[0];
}

/** The commands of a block, without its comments. */
const commandsIn = (block: string): string[] =>
  block.replace(/\\\n\s*/g, ' ').split('\n').filter((line) => line.trim() !== '' && !line.trim().startsWith('#'));

/** The three commands for production: ask the server, show the versions, put one back. */
function commands(): [string, string, string] {
  const block = /```(?:bash|sh|shell)?\n([\s\S]*?)```/.exec(section(/roll back/i))?.[1] ?? '';
  const lines = commandsIn(block);
  expect(lines).toHaveLength(3);
  expect(lines[2], 'the place for the version').toContain('<commit>');
  return lines as [string, string, string];
}

const refs = (...names: string[]) => Promise.all(names.map((name) => onServer('rev-parse', name)));

/** Every branch of the server with its commit. */
const branches = () => onServer('for-each-ref', '--format=%(refname) %(objectname)');

for (const shell of SHELLS) {
  test(`E09_AC3 the commands of "Roll back" put the version before back into deployed/prod in ${shell}, and the next release has all of main`, async () => {
    const [first, second] = await twoVersions();
    const [ask, show, back] = commands();
    const [main, release] = await refs('main', 'release');
    expect((await sh(ask, shell)).code).toBe(0);
    // One line for each version, the newest first. A person copies its first word.
    const versions = await sh(show, shell);
    expect(versions.code, versions.output).toBe(0);
    const lines = versions.stdout.trim().split('\n');
    expect(lines.map((line) => /Version \d/.exec(line)?.[0])).toEqual(['Version 2', 'Version 1']);
    const before = lines[1].split(' ')[0];
    expect(first.startsWith(before)).toBe(true);
    const result = await sh(back.replaceAll('<commit>', before), shell);
    expect(result.code, result.output).toBe(0);

    expect(await onServer('show', 'deployed/prod:deploy/images.yaml')).toBe('images: 1');
    expect(await onServer('ls-tree', '--name-only', 'deployed/prod')).toBe('deploy');
    // It is one more version, so the branch only moves forward.
    expect(await onServer('rev-parse', 'deployed/prod^')).toBe(second);
    expect(readFileSync(pushes, 'utf8')).not.toMatch(/force|\+/);
    expect(await refs('main', 'release')).toEqual([main, release]);
    expect(await git('status', '--porcelain')).toBe('');

    // What was taken back has not left main or release. With a revert in release, this merge would leave it out and say nothing.
    await commit('Correction', {'correction.txt': 'corrected\n'});
    await git('checkout', '--quiet', 'release');
    await git('merge', '--quiet', '--no-ff', '--message', 'Release 3', 'main');
    expect(await git('ls-tree', '-r', '--name-only', 'release')).toBe(['app.txt', 'correction.txt', 'extras/deploy/images.yaml', 'migration.sql'].join('\n'));
    expect(await git('rev-parse', 'release^{tree}')).toBe(await git('rev-parse', 'main^{tree}'));
  });

  test(`E09_AC3 a rollback in ${shell} that comes after a newer version is refused and changes nothing, and the same commands work after that`, async () => {
    const [first] = await twoVersions();
    const [ask, , back] = commands();
    const rollback = back.replaceAll('<commit>', first.slice(0, 7));
    expect((await sh(ask, shell)).code).toBe(0);
    const third = await onServer('commit-tree', 'deployed/prod^{tree}', '-p', 'deployed/prod', '-m', 'Version 3');
    await onServer('update-ref', 'refs/heads/deployed/prod', third);
    const before = await refs('main', 'release', 'deployed/prod');
    const refused = await sh(rollback, shell);
    expect(refused.code).not.toBe(0);
    expect(refused.output).toContain('rejected');
    expect(await refs('main', 'release', 'deployed/prod')).toEqual(before);

    expect((await sh(ask, shell)).code).toBe(0);
    const result = await sh(rollback, shell);
    expect(result.code, result.output).toBe(0);
    expect(await onServer('rev-parse', 'deployed/prod^')).toBe(third);
    expect(await onServer('show', 'deployed/prod:deploy/images.yaml')).toBe('images: 1');
  });

  // A push with nothing before the `:` deletes the branch, and the list of versions with it.
  for (const [name, version, env] of [
    ['a commit that nobody knows', 'deadbee', {}],
    ['<commit> left in place', '<commit>', {}],
    ['a Git without a name and an email', undefined, {
      GIT_AUTHOR_NAME: undefined, GIT_AUTHOR_EMAIL: undefined, GIT_COMMITTER_NAME: undefined, GIT_COMMITTER_EMAIL: undefined, EMAIL: undefined,
      GIT_CONFIG_COUNT: '1', GIT_CONFIG_KEY_0: 'user.useConfigOnly', GIT_CONFIG_VALUE_0: 'true',
    }],
  ] as [string, string | undefined, NodeJS.ProcessEnv][]) {
    test(`E09_AC3 a rollback in ${shell} with ${name} ends with an error, pushes nothing and leaves every branch of the server`, async () => {
      const [first, second] = await twoVersions();
      const [ask, , back] = commands();
      expect((await sh(ask, shell)).code).toBe(0);
      const before = await branches();
      expect(before).toContain(`refs/heads/deployed/prod ${second}`);
      // The shell can still have the value of an earlier rollback.
      const failed = await sh(back.replaceAll('<commit>', version ?? first), shell, {...env, commit: first});
      expect(failed.output).toMatch(/fatal:/);
      expect(await branches(), 'the branches of the server').toBe(before);
      expect(readFileSync(pushes, 'utf8'), 'what was pushed').toBe('');
      expect(failed.code, failed.output).not.toBe(0);

      // With the reason gone, the same command works.
      const result = await sh(back.replaceAll('<commit>', first), shell);
      expect(result.code, result.output).toBe(0);
      expect(await onServer('rev-parse', 'deployed/prod^')).toBe(second);
      expect(await onServer('show', 'deployed/prod:deploy/images.yaml')).toBe('images: 1');
    });
  }
}

test('E09_AC3 the text of the push begins with "${commit}:", because zsh reads the :r of $commit:refs as an order', () => {
  // Also seen where there is no zsh.
  expect(commands()[2]).toMatch(/ git push origin "\$\{commit\}:refs\/heads\/deployed\/prod"$/);
});

test('E09_AC3 "Roll back" says first to cancel a run of release and to wait until it has ended, and only then come the commands', () => {
  // A run that was cancelled can have written its version just before it ended, so an earlier `git fetch` does not show it.
  const text = section(/roll back/i).replace(/\s+/g, ' ');
  const places = [/\bcancel\b[^.]*\brelease\b/i, /\bwait\b[^.]*\bended\b/i, /git fetch origin/].map((words) => text.search(words));
  expect(places.every((place) => place >= 0), `the three steps in: ${text}`).toBe(true);
  expect(places).toEqual([...places].sort((a, b) => a - b));
  expect(text, 'the run of the version that was taken back').toMatch(/\b(not|never) repeat\b[^.]*\brun\b/i);
});

test('E22_AC5 "Roll back" has one block of commands for production and one for development, and neither names the branch of the other', () => {
  // The text before the first block, the first block, the text between them, the second block and the text after it.
  const [, production, between, development, ...after] = section(/roll back/i).split(/^```.*\n/m);
  expect(after, 'only the text after the second block').toHaveLength(1);
  const commandsFor = (branch: string) => [
    'git fetch origin',
    `git log --format='%h %ad %s' origin/${branch}`,
    `commit=$(git commit-tree '<commit>^{tree}' -p origin/${branch} -m 'Roll back to <commit>') && git push origin "\${commit}:refs/heads/${branch}"`,
  ];
  // The tests of E09 above execute the first block. Three names in the second one are the only difference.
  expect(commandsIn(production)).toEqual(commandsFor('deployed/prod'));
  expect(commandsIn(development)).toEqual(commandsFor('deployed/dev'));
  // Also in no comment, because a person pastes the whole block.
  expect(production).not.toMatch(/\bdev\b/);
  expect(development).not.toMatch(/\bprod\b/);
  // A person sees which one it is, and stops the run that would put its version there again.
  expect(between, 'a line in bold before the second block').toMatch(/^\*\*[^*\n]*\bdev(elopment)?\b/im);
  expect((between + after[0]).replace(/\s+/g, ' '), 'the run that writes deployed/dev').toMatch(/\bcancel\b[^.]*\bmain\b/i);
});

test('E09_AC1 the README says that an environment works with no proxy and no certificate of this machine, wherever they are set', () => {
  // One row of a table, one point of a list or one paragraph.
  const parts = readFileSync(join(DEPLOY, 'README.md'), 'utf8').split(/\n(?=\n|\||\s*- )/).map((part) => part.replace(/\s+/g, ' ')).filter((part) => /\bproxy\b/i.test(part));
  expect(parts.some((part) => /certificate/i.test(part) && /Argo CD/.test(part)), parts.join('\n')).toBe(true);
  expect(parts.join('\n')).toContain('HTTPS_PROXY');
  // The question for the branch does not get the variable, so create ends at once.
  expect(parts.filter((part) => /10 minutes/.test(part))).toEqual([]);
});

test('E09_AC7 E09_AC8 the README has the parts that a failure names, and opens the page of Argo CD only from this machine', () => {
  expect(section(/when something goes wrong/i)).toContain('create');
  const readme = readFileSync(join(DEPLOY, 'README.md'), 'utf8');
  expect(readme).toMatch(/kubectl [^\n`]*port-forward[^\n`]*argocd/);
  expect(readme).not.toMatch(/port-forward[^\n`]*(--address|0\.0\.0\.0)/);
  // argocd.spec.ts executes it.
  passwordCommand();
});
