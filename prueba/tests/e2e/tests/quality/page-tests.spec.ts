import {constants, cpSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, readlinkSync, realpathSync, rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join, posix} from 'node:path';
import {expect, test} from '@playwright/test';
import {execute, type Result} from '../checkout';
import {git, gitEnvironment, part, readme, ROOT, statements} from '../readme/readme';
import {filesOfPageTests, FRONTEND, PAGE_TESTS, pageTestsBesideTheCode, Project} from './project';
import before from './page-tests.json';

/*
 * The unit tests of the page moved to the folder of the tests (S63), and none was lost on the way or stopped running.
 *
 * `page-tests.json` is what `npm test` said on 2026-12-28, before the move: the name of each of the 525 tests by its file, and for each file of
 * the product its lines that a test ran and all its lines. It is written by hand from then on: a story that removes or renames a test of the page
 * changes it here, where a reviewer sees it. A new test needs no line.
 */
const TESTS_BEFORE: Record<string, string[]> = before.tests;
const LINES_BEFORE: Record<string, number[]> = before.lines;
const LINK = `${PAGE_TESTS}/node_modules`;
/** As the link is written: from its folder to the packages of the page. */
const PACKAGES = '../../src/frontend/node_modules';

test.describe.configure({timeout: 10 * 60_000});

const relative = (files: string[]) => files.map((file) => posix.relative(PAGE_TESTS, file));
const plainText = (text: string) => text.replaceAll(/\u001b\[[0-9;]*m/g, '');

/** Each entry of `wanted` that `found` does not have as often. */
function missing(wanted: string[], found: string[]): string[] {
  const left = [...found];
  return wanted.filter((one) => {
    const index = left.indexOf(one);
    if (index >= 0) {
      left.splice(index, 1);
    }
    return index < 0;
  });
}

test('S63_AC1 every unit test of the page that was beside the code runs in the folder of the tests, and covers the same lines', async () => {
  // The list itself: nobody shortens it without changing these numbers too.
  expect(Object.keys(TESTS_BEFORE)).toHaveLength(35);
  expect(Object.values(TESTS_BEFORE).flat()).toHaveLength(525);
  expect(Object.keys(LINES_BEFORE)).toHaveLength(62);
  expect(Object.values(LINES_BEFORE).reduce(([ran, all], [one, other]) => [ran + one, all + other], [0, 0])).toEqual([1773, 1816]);

  expect.soft(pageTestsBesideTheCode(ROOT), 'still beside the code').toEqual([]);
  const files = relative(filesOfPageTests(ROOT)).filter((file) => file.endsWith('.ts'));
  expect(missing([...Object.keys(TESTS_BEFORE), 'test-setup.ts', 'testing/in-sight.ts'], files), `not in ${PAGE_TESTS}/`).toEqual([]);
  // With another ending a test would not run, and nobody would say so.
  const specs = files.filter((file) => file.endsWith('.spec.ts'));
  expect(files.filter((file) => !specs.includes(file) && file !== 'test-setup.ts' && !file.startsWith('testing/')), 'not a *.spec.ts').toEqual([]);

  const project = new Project();
  try {
    project.installFrontend();
    const report = 'unit-tests.json';
    const result = await project.in(FRONTEND, 'npm', 'test', '--', '--reporters=default', '--reporters=json', `--output-file=${report}`);
    expect(result.code, result.output).toBe(0);
    type Report = {testResults: {name: string; assertionResults: {fullName: string; status: string}[]}[]};
    const {testResults} = JSON.parse(project.read(`${FRONTEND}/${report}`)) as Report;
    const folder = join(project.path, PAGE_TESTS);
    const passed = Object.fromEntries(testResults.map(({name, assertionResults}) =>
      [posix.relative(folder, name), assertionResults.filter(({status}) => status === 'passed').map(({fullName}) => fullName)]));
    // Every file of the folder and no other one, such as a test of a package behind the link.
    expect(new Set(Object.keys(passed))).toEqual(new Set(specs));
    expect(Object.entries(TESTS_BEFORE).flatMap(([file, names]) => missing(names, passed[file] ?? []).map((name) => `${file}: ${name}`)),
      'tests from before the move that did not pass').toEqual([]);

    const lines = Object.fromEntries(project.read(`${FRONTEND}/coverage/frontend/lcov.info`).split('end_of_record')
      .filter((record) => record.includes('SF:')).map((record) => {
        const times = Array.from(record.matchAll(/^DA:\d+,(\d+)/gm), ([, one]) => Number(one));
        return [/^SF:(.*)$/m.exec(record)![1], [times.filter((one) => one > 0).length, times.length]];
      }));
    expect(missing(Object.keys(LINES_BEFORE), Object.keys(lines)), 'files that the coverage no longer has').toEqual([]);
    // A file with another number of lines was changed by a later story, and its old number says nothing.
    const fewer = Object.entries(LINES_BEFORE).filter(([file, [ran, all]]) => lines[file][1] === all && lines[file][0] < ran);
    expect(fewer.map(([file, [ran]]) => `${file}: ${lines[file][0]} lines, not ${ran}`), 'less coverage than before the move').toEqual([]);
  } finally {
    project.delete();
  }
});

/** What Git would check out, in a new folder: the staged files, without anything that is only on this disk. */
async function freshClone(): Promise<string> {
  const folder = realpathSync(mkdtempSync(join(tmpdir(), 'northgate-clone-')));
  const options = {cwd: ROOT, env: gitEnvironment()};
  const files = await execute('git', ['ls-files', '-z', '--', 'prueba'], options);
  const {code, output} = await execute('git', ['checkout-index', '-z', '--stdin', `--prefix=${folder}/`], {...options, input: files.stdout});
  expect(code, output).toBe(0);
  return folder;
}

test('S63_AC3 a fresh clone runs and checks the unit tests of the page after npm ci alone, also after a second one and without node_modules', async () => {
  const clone = await freshClone();
  try {
    const page = join(clone, FRONTEND);
    const link = join(clone, LINK);
    const inPage = (...args: string[]): Promise<Result> => execute('npm', args, {
      // The packages were downloaded for ./verify.sh already. The network is only asked for one that is missing.
      cwd: page, env: {...gitEnvironment(), NO_COLOR: '1', FORCE_COLOR: undefined, npm_config_prefer_offline: 'true', npm_config_audit: 'false', npm_config_fund: 'false'},
    });
    const expectWorks = async (when: string) => {
      expect(lstatSync(link).isSymbolicLink(), `${when}: a link`).toBe(true);
      expect(readlinkSync(link), when).toBe(PACKAGES);
      expect(realpathSync(link), when).toBe(join(page, 'node_modules'));
      const tested = await inPage('test', '--', '--no-coverage', '--include', '../../../tests/frontend/shared/day.pipe.spec.ts');
      expect(tested.code, `${when}\n${tested.output}`).toBe(0);
      expect(plainText(tested.output), when).toMatch(/Test Files\s+1 passed/);
      const linted = await inPage('run', 'lint');
      expect(linted.code, `${when}\n${linted.output}`).toBe(0);
    };

    // Git brought the link and no package.
    expect(lstatSync(link, {throwIfNoEntry: false})?.isSymbolicLink(), `${LINK} is a link in Git`).toBe(true);
    expect(existsSync(link), 'the link leads nowhere yet').toBe(false);
    for (const when of ['after npm ci', 'after a second npm ci', 'after npm ci without node_modules']) {
      if (when.endsWith('without node_modules')) {
        rmSync(join(page, 'node_modules'), {recursive: true});
      }
      const installed = await inPage('ci');
      expect(installed.code, `${when}\n${installed.output}`).toBe(0);
      await expectWorks(when);
    }
  } finally {
    rmSync(clone, {recursive: true, force: true});
  }
});

/** The files that the Dockerfile takes from the folder of the page. */
function takenByTheImage(): string[] {
  const instructions = readFileSync(join(ROOT, FRONTEND, 'Dockerfile'), 'utf8').split('\n').filter((line) => /^COPY (?!--from)/.test(line));
  return [...new Set(instructions.flatMap((line) => line.trim().split(/\s+/).slice(1, -1)))];
}

test('S63_AC4 the image of the page is built from the page alone, and no unit test comes near it', async () => {
  const sources = takenByTheImage();
  expect(sources).toEqual(expect.arrayContaining(['package.json', 'angular.json', 'src', 'public']));
  const files = (await git('ls-files', '--full-name', '--', ...sources.map((source) => join(ROOT, FRONTEND, source)))).split('\n').filter((file) => file !== '');
  expect(files).toContain(`${FRONTEND}/src/main.ts`);
  expect(files.filter((file) => /\.spec\.ts$|\/test-setup\.ts$|\/testing\//.test(file)), 'unit tests that Docker copies').toEqual([]);

  // As in the image: without the folder of the tests, which the settings of the page name now.
  const folder = realpathSync(mkdtempSync(join(tmpdir(), 'northgate-image-')));
  try {
    const page = join(folder, 'app');
    mkdirSync(page);
    sources.forEach((source) => cpSync(join(ROOT, FRONTEND, source), join(page, source), {recursive: true}));
    cpSync(join(ROOT, FRONTEND, 'node_modules'), join(page, 'node_modules'), {recursive: true, verbatimSymlinks: true, mode: constants.COPYFILE_FICLONE});
    const built = await execute('npm', ['run', 'build', '--', '--stats-json'], {cwd: page});
    expect(built.code, built.output).toBe(0);
    expect(existsSync(join(page, 'dist/browser/index.html'))).toBe(true);
    const {outputs} = JSON.parse(readFileSync(join(page, 'dist/browser-stats.json'), 'utf8')) as {outputs: Record<string, {inputs: Record<string, unknown>}>};
    const inputs = Object.values(outputs).flatMap((output) => Object.keys(output.inputs));
    expect(inputs.some((input) => input.endsWith('src/app/app.ts'))).toBe(true);
    expect(inputs.filter((input) => /\.spec\.ts$|test-setup|in-sight\.ts$/.test(input) && !input.endsWith('src/app/shared/in-sight.ts'))).toEqual([]);
  } finally {
    rmSync(folder, {recursive: true, force: true});
  }
});

test('S63_AC5 the README says where the unit tests of the page are, that they need a link in Git, and what Windows needs', () => {
  const rowOf = (heading: string, folder: string) => statements(part(readme(), heading)).filter((row) => row.startsWith(`| \`${folder}\` |`));
  const [page, ...others] = rowOf('What each folder contains', `${FRONTEND}/`);
  expect(others).toEqual([]);
  expect.soft(page, 'the page has no tests any more').not.toMatch(/\btests?\b/i);
  const [tests] = rowOf('What each folder contains', 'prueba/tests/');
  expect.soft(tests, 'all tests are there, and not only the other ones').toMatch(/\bAll tests\b/);
  expect.soft(tests).not.toMatch(/\bother\b/i);

  expect.soft(rowOf('Run the tests', `${FRONTEND}/src/`), 'the old place').toEqual([]);
  const [unit = ''] = rowOf('Run the tests', `${PAGE_TESTS}/`);
  expect.soft(unit).toMatch(/\bUnit tests\b.*\bAngular\b/);
  const sentences = unit.split(/(?<=\.)\s/);
  expect.soft(unit, 'the packages are a link in Git').toMatch(/\blink\b/);
  expect.soft(sentences.filter((one) => /\bWindows\b/.test(one) && one.includes('core.symlinks')), 'what Git needs on Windows').toHaveLength(1);

  const [staged, ...more] = statements(part(readme(), 'Git hooks')).filter((text) => /\bstaged Angular files\b/.test(text));
  expect(more).toEqual([]);
  const angular = staged?.slice(staged.indexOf('staged Angular files')) ?? '';
  expect.soft(angular).toContain('`prueba/src/`');
  expect.soft(angular).toContain(`\`${PAGE_TESTS}/\``);
});

test('S63_AC5 the rules for tests and the ones for the page apply to every unit test of the page', () => {
  const pathsOf = (rule: string) => {
    const [, head] = /^---\n([\s\S]*?)\n---\n/.exec(readFileSync(join(ROOT, '.claude/rules', rule), 'utf8'))!;
    return Array.from(head.matchAll(/^\s+- "([^"]+)"$/gm), ([, path]) => path);
  };
  const applies = (rule: string, file: string) => pathsOf(rule).some((pattern) => posix.matchesGlob(file, pattern));
  // The opposite: not every rule is for every file.
  expect(applies('frontend.md', 'prueba/tests/unit/com/northgate/shared/ExampleTest.java')).toBe(false);
  expect(applies('testing.md', `${FRONTEND}/src/app/app.ts`)).toBe(false);

  const files = filesOfPageTests(ROOT).filter((file) => file.endsWith('.ts'));
  expect(files.length, `files in ${PAGE_TESTS}/`).toBeGreaterThan(25);
  for (const rule of ['testing.md', 'frontend.md']) {
    expect.soft(files.filter((file) => !applies(rule, file)), `${rule} does not apply`).toEqual([]);
  }
});
