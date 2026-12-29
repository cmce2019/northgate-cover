import {accessSync, constants, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, renameSync, writeFileSync} from 'node:fs';
import {join} from 'node:path';
import {expect, test} from '@playwright/test';
import {execute, type Result} from '../checkout';
import {BACKEND, FRONTEND, PAGE_TESTS, Project, TESTS} from './project';

/*
 * The hooks in a repository of their own in a temporary folder, made from the files of this checkout. This repository and
 * its configuration are never used, and nothing is pushed: the test of pre-push runs the hook as Git does.
 */
const JAVA = `${BACKEND}/domain/src/main/java/com/northgate/shared/Example.java`;
const JAVA_TEST = `${TESTS}/unit/com/northgate/shared/ExampleTest.java`;
const WEB = `${BACKEND}/presentation/src/main/java/com/northgate/app/validation/Example.java`;
const WEB_TEST = `${TESTS}/unit/com/northgate/app/validation/ExampleTest.java`;
const INTEGRATION_TEST = `${TESTS}/integration/com/northgate/shared/ExampleTest.java`;
const SHARED = `${FRONTEND}/src/app/shared`;
const GOOD_JAVA = `package com.northgate.shared;

final class Example {

    int one() {
        return 1;
    }
}
`;
const BAD_JAVA = GOOD_JAVA.replace('    int one() {', '  int one( ) {');
const GOOD_TS = `export const label = 'label';\n`;
const BAD_TS = `export const label = "label"\n`;
const PAGE_TEST = `${PAGE_TESTS}/shared/example.spec.ts`;
const GOOD_PAGE_TEST = `it('adds', () => {\n  expect(1 + 1).toBe(2);\n});\n`;
const BAD_PAGE_TEST = GOOD_PAGE_TEST.replace('  expect', '    expect');
const PAGE_TEST_WITH_ANY = GOOD_PAGE_TEST.replace('  expect(1 + 1)', '  const sum: any = 1 + 1;\n  expect(sum)');

test.describe.configure({timeout: 5 * 60_000});

let project: Project;
let first: string;

test.beforeAll(async () => {
  project = new Project();
  project.installFrontend();
  await git('init', '--quiet');
  await git('add', '--all');
  await git('commit', '--quiet', '-m', 'Base');
  first = await git('rev-parse', 'HEAD');
});

test.beforeEach(async () => {
  await git('reset', '--quiet', '--hard', first);
  await git('clean', '--quiet', '-fd');
});

test.afterAll(() => project.delete());

const REJECTED: [string, string, string][] = [
  ['a Java file with another format', JAVA, BAD_JAVA],
  ['a Java test with another format', JAVA_TEST, BAD_JAVA.replace('class Example', 'class ExampleTest')],
  ['a TypeScript file with another format', `${SHARED}/example.ts`, BAD_TS],
  ['a file with another format and a space in its path', `${SHARED}/two words/example.ts`, BAD_TS],
  ['a template with another format', `${SHARED}/example.html`, '<p   >Text</p>\n'],
  ['a style sheet with another format', `${SHARED}/example.css`, 'p{color:red}\n'],
  ['a TypeScript file that breaks a lint rule', `${SHARED}/example.ts`, 'export const label: any = 1;\n'],
  ['a template that breaks a lint rule', `${SHARED}/example.html`, '<img src="example.png" />\n'],
  ['an import that is not allowed', `${SHARED}/example.ts`, `export { Navigation } from '../core/layout/navigation';\n`],
];

const inWeb = (text: string) => text.replace('com.northgate.shared', 'com.northgate.app.validation');
const REJECTED_IN_PRESENTATION: [string, string, string][] = [
  ['S21_AC5 a Java file of presentation with another format', WEB, inWeb(BAD_JAVA)],
  ['S21_AC5 a Java test of presentation with another format', WEB_TEST, inWeb(BAD_JAVA.replace('class Example', 'class ExampleTest'))],
];

for (const [name, file, text] of [
  ...REJECTED.map(([name, file, text]) => [`E12_AC7 ${name}`, file, text]),
  ...REJECTED_IN_PRESENTATION,
  ['S37_AC8 a Java test of integration with another format', INTEGRATION_TEST, BAD_JAVA.replace('class Example', 'class ExampleTest')],
  ['S63_AC2 a unit test of the page with another format', PAGE_TEST, BAD_PAGE_TEST],
  ['S63_AC2 a unit test of the page with any', PAGE_TEST, PAGE_TEST_WITH_ANY],
  ['S63_AC2 a helper directly in the folder of the unit tests of the page with any', `${PAGE_TESTS}/two words.ts`, 'export const label: any = 1;\n'],
  ['S63_AC2 a template beside the unit tests of the page with another format', `${PAGE_TESTS}/shared/example.html`, '<p   >Text</p>\n'],
  ['S63_AC2 a style sheet beside the unit tests of the page with another format', `${PAGE_TESTS}/shared/example.css`, 'p{color:red}\n'],
  ['S63_AC2 a template beside the unit tests of the page that breaks a lint rule', `${PAGE_TESTS}/shared/example.html`, '<img src="example.png" />\n'],
]) {
  test(`${name} is rejected and nothing changes`, async () => {
    project.write(file, text);
    await git('add', file);
    const before = await state();

    const result = await commit();
    expect(result.code, result.output).not.toBe(0);
    expect(result.output).toContain(file.split('/').at(-1));
    expect(await git('rev-parse', 'HEAD')).toBe(first);
    expect(await state()).toEqual(before);
    expect(project.read(file)).toBe(text);
  });
}

test('E12_AC7 correct Java and Angular files are accepted, and the temporary folder is deleted', async () => {
  project.write(JAVA, GOOD_JAVA);
  project.write(`${SHARED}/example.ts`, GOOD_TS);
  project.write(`${SHARED}/example.html`, '<p>Text</p>\n');
  project.write(`${SHARED}/example.css`, 'p {\n  color: red;\n}\n');
  await git('add', '--all');

  const temporary = await watchTemporaryFolders();
  await expectAccepted(await commit([], temporary.env));
  expect(temporary.left()).toEqual([]);
});

test('S21_AC5 correct Java files in two projects are accepted', async () => {
  project.write(JAVA, GOOD_JAVA);
  project.write(WEB, inWeb(GOOD_JAVA));
  await git('add', '--all');
  await expectAccepted(await commit());
});

test('E12_AC7 the temporary folder is deleted after a rejection too', async () => {
  project.write(JAVA, BAD_JAVA);
  project.write(`${SHARED}/example.ts`, BAD_TS);
  await git('add', '--all');

  const temporary = await watchTemporaryFolders();
  const result = await commit([], temporary.env);
  expect(result.code, result.output).not.toBe(0);
  expect(temporary.left()).toEqual([]);
});

test('E12_AC7 changes that are not staged do not block the commit and stay as they are', async () => {
  const other = `${SHARED}/not-staged.ts`;
  project.write(JAVA, GOOD_JAVA);
  project.write(`${SHARED}/example.ts`, GOOD_TS);
  await git('add', '--all');
  project.write(JAVA, BAD_JAVA);
  project.write(`${SHARED}/example.ts`, BAD_TS);
  project.write(other, BAD_TS);

  await expectAccepted(await commit());
  expect(project.read(JAVA)).toBe(BAD_JAVA);
  expect(project.read(`${SHARED}/example.ts`)).toBe(BAD_TS);
  expect(project.read(other)).toBe(BAD_TS);
  expect(await git('show', `HEAD:${JAVA}`)).toBe(GOOD_JAVA.trim());
});

for (const [file, good, bad] of [[JAVA, GOOD_JAVA, BAD_JAVA], [`${SHARED}/example.ts`, GOOD_TS, BAD_TS]]) {
  test(`E12_AC7 a correction that is not staged does not hide the error in ${file.split('/').at(-1)}`, async () => {
    project.write(file, bad);
    await git('add', file);
    project.write(file, good);

    const result = await commit();
    expect(result.code, result.output).not.toBe(0);
    expect(result.output).toContain(file.split('/').at(-1));
    expect(project.read(file)).toBe(good);
  });
}

test('E12_AC7 a commit of all changes in another worktree is checked too', async () => {
  const worktree = join(project.tools, 'worktree');
  await git('worktree', 'add', '--quiet', '--detach', worktree, first);
  try {
    const file = `${BACKEND}/domain/src/main/java/com/northgate/shared/Money.java`;
    writeFileSync(join(worktree, file), `${readFileSync(join(worktree, file), 'utf8')}\n\n\n`);
    // With --all, Git gives the hook an index of its own.
    const result = await gitResult(['-c', 'core.hooksPath=.githooks', 'commit', '--all', '-m', 'Example'], {}, worktree);
    expect(result.code, result.output).not.toBe(0);
    expect(result.output).toContain('Money.java');
  } finally {
    await git('worktree', 'remove', '--force', worktree);
  }
});

test('S63_AC2 correct files beside the unit tests of the page are accepted, and a commit with a wrong file on each side names both', async () => {
  // Alone, because the lint rules do not read a style sheet.
  project.write(`${PAGE_TESTS}/shared/example.css`, 'p {\n  color: red;\n}\n');
  await git('add', '--all');
  await expectAccepted(await commit());

  await git('reset', '--quiet', '--soft', first);
  project.write(PAGE_TEST, GOOD_PAGE_TEST);
  project.write(`${PAGE_TESTS}/shared/example.html`, '<p>Text</p>\n');
  project.write(`${SHARED}/example.ts`, GOOD_TS);
  await git('add', '--all');
  await expectAccepted(await commit());

  await git('reset', '--quiet', '--hard', first);
  project.write(PAGE_TEST, BAD_PAGE_TEST);
  project.write(`${SHARED}/other.ts`, BAD_TS);
  await git('add', '--all');
  // The correction is not staged, so it must not hide the error.
  project.write(PAGE_TEST, GOOD_PAGE_TEST);
  const result = await commit();
  expect(result.code, result.output).not.toBe(0);
  expect(result.output).toContain('shared/example.spec.ts');
  expect(result.output).toContain('shared/other.ts');
});

test('S63_AC2 without node_modules a unit test of the page is rejected and the message says npm ci', async () => {
  // The opposite first: with the packages it is accepted.
  project.write(PAGE_TEST, GOOD_PAGE_TEST);
  await git('add', '--all');
  await expectAccepted(await commit());
  await git('reset', '--quiet', '--soft', first);

  const installed = join(project.path, FRONTEND, 'node_modules');
  const aside = join(project.tools, 'node_modules');
  renameSync(installed, aside);
  try {
    const result = await commit();
    expect(result.code, result.output).not.toBe(0);
    expect(result.output).toContain('npm ci');
  } finally {
    renameSync(aside, installed);
  }
});

/** A hook of the agents, as Claude Code starts it: after an edit of this file, or when a developer wants to finish. */
function agentHook(name: string, mode: 'edit' | 'finish', file: string): Promise<Result> {
  const transcript = join(project.tools, 'transcript.jsonl');
  writeFileSync(transcript, '{}\n');
  const event = mode === 'edit' ? {cwd: project.path, tool_input: {file_path: join(project.path, file)}}
    : {agent_type: 'dev-harness:developer', agent_transcript_path: transcript};
  return execute('python3', ['-B', join(project.path, '.claude/hooks', name), mode], {
    cwd: project.path, env: {...cleanEnv(), CLAUDE_PROJECT_DIR: project.path}, input: JSON.stringify(event),
  });
}

const REFUSED_BY_THE_AGENT_HOOKS: [name: string, hook: string, file: string, wrong: string, right: string, says: string][] = [
  ['a unit test of the page with another format', 'angular_quality.py', PAGE_TEST, BAD_PAGE_TEST, GOOD_PAGE_TEST, 'Wrong format'],
  ['a unit test of the page with any', 'angular_quality.py', PAGE_TEST, PAGE_TEST_WITH_ANY, GOOD_PAGE_TEST, 'no-explicit-any'],
  ['a unit test of the page that uses a private member', 'unit_tests.py', PAGE_TEST,
    GOOD_PAGE_TEST.replace('  expect', `  page['load']();\n  expect`), GOOD_PAGE_TEST, 'uses private members'],
];

for (const mode of ['edit', 'finish'] as const) {
  for (const [name, hook, file, wrong, right, says] of REFUSED_BY_THE_AGENT_HOOKS) {
    test(`S63_AC2 the hook of the agents (${mode}) refuses ${name}, names it, and accepts the right one`, async () => {
      project.write(file, wrong);
      const refused = await agentHook(hook, mode, file);
      expect(refused.output).toContain(says);
      expect(refused.output).toContain('shared/example.spec.ts');
      expect(refused.code, refused.output).toBe(2);

      project.write(file, right);
      for (const each of ['angular_quality.py', 'unit_tests.py']) {
        const accepted = await agentHook(each, mode, file);
        expect(accepted.output, each).toBe('');
        expect(accepted.code, each).toBe(0);
      }
    });
  }
}

test('S63_AC2 the hook of the agents names a wrong file of the page and a wrong unit test of it, and each one alone', async () => {
  const file = `${SHARED}/example.ts`;
  const expectRefused = async (named: string[], notNamed: string[]) => {
    const {code, output} = await agentHook('angular_quality.py', 'finish', file);
    expect(code, output).toBe(2);
    named.forEach((name) => expect(output).toContain(name));
    notNamed.forEach((name) => expect(output).not.toContain(name));
  };
  project.write(file, BAD_TS);
  project.write(PAGE_TEST, BAD_PAGE_TEST);
  await expectRefused(['shared/example.ts', 'shared/example.spec.ts'], []);
  project.write(file, GOOD_TS);
  await expectRefused(['shared/example.spec.ts'], ['shared/example.ts']);
  project.write(file, BAD_TS);
  project.write(PAGE_TEST, GOOD_PAGE_TEST);
  await expectRefused(['shared/example.ts'], ['shared/example.spec.ts']);
});

test('E12_AC7 removed files are not checked', async () => {
  await git('rm', '--quiet', `${BACKEND}/domain/src/main/java/com/northgate/shared/Money.java`, `${FRONTEND}/src/app/app.ts`);
  await expectAccepted(await commit());
});

test('E12_AC7 S37_AC8 generated code and the tests of the verifier are not checked', async () => {
  const schema = `${FRONTEND}/src/app/api/schema.ts`;
  project.write(schema, `${project.read(schema)}export type Example   = any\n`);
  project.write(`${TESTS}/integration/com/northgate/acceptance/Example.java`, BAD_JAVA);
  project.write(`${TESTS}/integration/com/northgate/acceptance/policy/Example.java`, BAD_JAVA);
  project.write(`${TESTS}/architecture/com/northgate/architecture/Example.java`, BAD_JAVA);
  project.write('prueba/tests/e2e/tests/example.ts', BAD_TS);
  await git('add', '--all');
  await expectAccepted(await commit());
});

test('E12_AC7 without node_modules an Angular file is rejected and the message says npm ci', async () => {
  const installed = join(project.path, FRONTEND, 'node_modules');
  const aside = join(project.tools, 'node_modules');
  project.write(`${SHARED}/example.ts`, GOOD_TS);
  await git('add', '--all');
  if (existsSync(installed)) {
    renameSync(installed, aside);
  }
  try {
    const result = await commit();
    expect(result.code, result.output).not.toBe(0);
    expect(result.output).toContain('npm ci');
  } finally {
    if (existsSync(aside)) {
      renameSync(aside, installed);
    }
  }
});

test('E12_AC8 a commit with only documents passes in less than 1 second', async () => {
  const times: number[] = [];
  // The best of three: other tests use the same processor.
  for (let time = 1; time <= 3; time++) {
    project.write('prueba/especificacion/example.md', `# Example ${time}\n`);
    await git('add', '--all');
    const started = performance.now();
    const result = await commit();
    times.push(performance.now() - started);
    expect(result.code, result.output).toBe(0);
  }
  expect(Math.min(...times)).toBeLessThan(1000);
});

test('E12_AC8 a commit with tests that fail or do not compile yet is accepted', async () => {
  project.write(JAVA_TEST, `package com.northgate.shared;

import static org.junit.jupiter.api.Assertions.assertEquals;

import org.junit.jupiter.api.Test;

class ExampleTest {

    @Test
    void fails_because_the_code_does_not_exist() {
        assertEquals(2, new NotWrittenYet().two());
    }
}
`);
  project.write(`${SHARED}/example.spec.ts`, `import { two } from './not-written-yet';

describe('two', () => {
  it('fails because the code does not exist', () => {
    expect(two()).toBe(2);
  });
});
`);
  await git('add', '--all');
  await expectAccepted(await commit());
});

for (const code of [0, 3]) {
  test(`E12_AC9 pre-push runs verify.sh and ${code === 0 ? 'passes' : 'fails'} with it`, async () => {
    const seen = join(project.tools, `pre-push-${code}`);
    mkdirSync(seen);
    // Git runs the hook in the worktree that pushes, so verify.sh is the one of that worktree.
    const worktree = join(project.tools, `push-${code}`);
    await git('worktree', 'add', '--quiet', '--detach', worktree, first);
    try {
      project.writeScript(join(worktree, 'verify.sh'), `echo run >> "${seen}/runs"
echo "$#" > "${seen}/arguments"
env | grep '^GIT_' > "${seen}/variables"
cat > "${seen}/input"
exit ${code}`);
      const gitDir = await git('-C', worktree, 'rev-parse', '--absolute-git-dir');
      const hook = join(worktree, '.githooks/pre-push');
      accessSync(hook, constants.X_OK);
      const zeros = '0'.repeat(40);
      // Input, arguments and variables as Git gives them. The remote does not exist.
      const result = await execute('/bin/bash', ['-c',
        `printf 'refs/heads/main ${first} refs/heads/main ${zeros}\\n' | .githooks/pre-push nowhere /nowhere`], {
        cwd: worktree,
        env: {...cleanEnv(), GIT_DIR: gitDir, GIT_WORK_TREE: worktree, GIT_INDEX_FILE: join(gitDir, 'index'), GIT_PREFIX: ''},
      });
      expect(result.code, result.output).toBe(code);
      const read = (name: string) => readFileSync(join(seen, name), 'utf8');
      expect(read('runs')).toBe('run\n');
      expect(read('arguments')).toBe('0\n');
      expect(read('variables')).not.toMatch(/^GIT_(DIR|WORK_TREE|INDEX_FILE|PREFIX)=/m);
      expect(read('input')).toBe('');
    } finally {
      await git('worktree', 'remove', '--force', worktree);
    }
  });
}

test('E12_AC9 the README says how to activate the hooks', () => {
  expect(project.read('README.md')).toContain('git config core.hooksPath .githooks');
});

/** Without the variables that would make Git use another repository or the configuration of the person. */
function cleanEnv(): NodeJS.ProcessEnv {
  const env = Object.fromEntries(Object.entries(process.env).filter(([name]) => !name.startsWith('GIT_')));
  return {
    ...env,
    GIT_CONFIG_GLOBAL: '/dev/null',
    GIT_CONFIG_NOSYSTEM: '1',
    GIT_AUTHOR_NAME: 'Test',
    GIT_AUTHOR_EMAIL: 'test@example.com',
    GIT_COMMITTER_NAME: 'Test',
    GIT_COMMITTER_EMAIL: 'test@example.com',
  };
}

function gitResult(args: string[], env: NodeJS.ProcessEnv = {}, cwd = project.path): Promise<Result> {
  return execute('git', args, {cwd, env: {...cleanEnv(), ...env}});
}

async function git(...args: string[]): Promise<string> {
  const result = await gitResult(args);
  if (result.code !== 0) {
    throw new Error(`git ${args.join(' ')}: ${result.output}`);
  }
  return result.stdout.trim();
}

/** Commits with the hooks active for this command only. */
function commit(args: string[] = [], env: NodeJS.ProcessEnv = {}): Promise<Result> {
  // Git skips a hook that it cannot run.
  accessSync(join(project.path, '.githooks/pre-commit'), constants.X_OK);
  return gitResult(['-c', 'core.hooksPath=.githooks', 'commit', '-m', 'Example', ...args], env);
}

/** Finds what a hook leaves behind, in TMPDIR or where mktemp made it: on macOS "mktemp -d" does not use TMPDIR. */
async function watchTemporaryFolders(): Promise<{env: NodeJS.ProcessEnv; left: () => string[]}> {
  const folder = mkdtempSync(join(project.tools, 'tmp-'));
  const made = `${folder}.made`;
  writeFileSync(made, '');
  const mktemp = (await execute('/bin/sh', ['-c', 'command -v mktemp'])).stdout.trim();
  const tools = mkdtempSync(join(project.tools, 'bin-'));
  project.writeScript(join(tools, 'mktemp'), `path=$("${mktemp}" "$@") || exit
echo "$path" >> "${made}"
echo "$path"`);
  return {
    env: {TMPDIR: folder, PATH: `${tools}:${process.env.PATH}`},
    left: () => [
      ...readFileSync(made, 'utf8').split('\n').filter((path) => path !== '' && existsSync(path)),
      // Node keeps a cache of its own there, for every program.
      ...readdirSync(folder).filter((name) => name !== 'node-compile-cache'),
    ],
  };
}

async function expectAccepted(result: Result): Promise<void> {
  expect(result.code, result.output).toBe(0);
  expect(await git('rev-parse', 'HEAD^')).toBe(first);
}

/** The index and the changes in the checkout. */
async function state(): Promise<string[]> {
  return [await git('ls-files', '--stage'), await git('status', '--porcelain'), await git('diff')];
}
