import {readFileSync} from 'node:fs';
import {basename, join} from 'node:path';
import {expect, test} from '@playwright/test';
import {execute, type Result} from '../checkout';
import {FRONTEND, PAGE_TESTS, Project} from './project';

/*
 * The files of the unit tests of the page share one page of jsdom, so what one of them leaves behind can break the next one.
 * These tests run the real `ng test` in a copy. It has its own node_modules, because Vite may write there.
 */
const EXAMPLES = `${PAGE_TESTS}/shared/leftovers`;
/** The same folder for `--include`, which counts from `src/` of the page. */
const FROM_THE_PAGE = '../../../tests/frontend';
const ORDER = 'order.config.mts';
const REPORT = 'unit-tests.json';

// A run takes 3 to 9 s. A busy computer needs much longer for the copy and the build.
test.describe.configure({timeout: 10 * 60_000});

type Report = {testResults: {name: string; startTime: number; assertionResults: {title: string; status: string}[]}[]};
type Run = Result & {files: {name: string; tests: {title: string; status: string}[]}[]};

let project: Project;

test.beforeAll(() => {
  project = new Project();
  project.installFrontend();
});

test.afterEach(() => project.remove(EXAMPLES, `${FRONTEND}/${ORDER}`, `${FRONTEND}/${REPORT}`));

test.afterAll(() => project.delete());

/** One process, and the files in the order of `names`. Vitest chooses both by itself, and differently on each computer. */
const inOrder = (names: string[]) => `import { defineConfig } from 'vitest/config';

const names = ${JSON.stringify(names)};
const place = ({ moduleId }: { moduleId: string }) => {
  const found = names.findIndex((name) => moduleId.endsWith('/' + name));
  if (found < 0) throw new Error('This file has no place: ' + moduleId);
  return found;
};
class InOrder {
  async shard(files: any[]) { return files; }
  async sort(files: any[]) { return [...files].sort((one, other) => place(one) - place(other)); }
}
export default defineConfig({ test: { maxWorkers: 1, sequence: { sequencer: InOrder as any } } });
`;

/** Runs only these files. One file runs with the settings of the project alone. The answer has the files as they ran. */
async function unitTests(...names: string[]): Promise<Run> {
  const together = names.length > 1 ? ['--isolate=false', '--runner-config', ORDER] : [];
  if (together.length > 0) {
    project.write(`${FRONTEND}/${ORDER}`, inOrder(names));
  }
  project.remove(`${FRONTEND}/${REPORT}`);
  const result = await execute('npx', [
    'ng', 'test', '--watch=false', '--no-coverage', ...together, ...names.flatMap((name) => ['--include', `${FROM_THE_PAGE}/**/${name}`]),
    '--reporters=default', '--reporters=json', `--output-file=${REPORT}`,
  ], {cwd: join(project.path, FRONTEND), env: {...process.env, FORCE_COLOR: undefined, NO_COLOR: '1'}});
  let report: Report;
  try {
    report = JSON.parse(readFileSync(join(project.path, FRONTEND, REPORT), 'utf8'));
  } catch (cause) {
    throw new Error(`ng test wrote no report:\n${result.output}`, {cause});
  }
  const files = report.testResults.toSorted((one, other) => one.startTime - other.startTime).map(({name, assertionResults}) => (
    {name: basename(name), tests: assertionResults.map(({title, status}) => ({title, status}))}));
  return {...result, files};
}

/** The files that a person reads after `FAIL`, each once. */
const failedFiles = ({output}: Run) => [...new Set([...output.matchAll(/^\s*FAIL\s.*?([\w.-]+\.spec\.ts)/gm)].map(([, name]) => name))];

const namesOf = ({files}: Run) => files.map(({name}) => name);

test('S52_AC1 a file of unit tests that leaves a frame or a false clock behind fails with its name, also as the only or the last file', async () => {
  const frame = (beforeTheRealClock: string, drawn: boolean) => `it('asks for a frame', () => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
  let drawn = false;
  requestAnimationFrame(() => (drawn = true));
  ${beforeTheRealClock}
  vi.useRealTimers();
  expect(drawn).toBe(${drawn});
});
`;
  project.write(`${EXAMPLES}/leaves-a-frame.spec.ts`, frame('', false));
  project.write(`${EXAMPLES}/leaves-the-clock.spec.ts`, `it('takes the clock', () => {
  vi.useFakeTimers();
  expect(vi.isFakeTimers()).toBe(true);
});
`);
  project.write(`${EXAMPLES}/leaves-nothing.spec.ts`, frame('vi.runAllTimers();', true));

  // The opposite first: the same frame, drawn before the real clock is back, is no fault.
  const clean = await unitTests('leaves-nothing.spec.ts');
  expect(namesOf(clean), clean.output).toEqual(['leaves-nothing.spec.ts']);
  expect(failedFiles(clean), clean.output).toEqual([]);
  expect(clean.code, clean.output).toBe(0);

  const examples: [names: string[], guilty: string, message: string][] = [
    [['leaves-a-frame.spec.ts'], 'leaves-a-frame.spec.ts', 'the page still draws'],
    [['leaves-the-clock.spec.ts'], 'leaves-the-clock.spec.ts', 'the clock of the tests is real again'],
    [['leaves-nothing.spec.ts', 'leaves-a-frame.spec.ts'], 'leaves-a-frame.spec.ts', 'the page still draws'],
  ];
  for (const [names, guilty, message] of examples) {
    const run = await unitTests(...names);
    expect(namesOf(run), run.output).toEqual(names);
    expect.soft(failedFiles(run), `${names.join(', then ')}: the file that the run names\n${run.output}`).toEqual([guilty]);
    expect.soft(run.output, `${names.join(', then ')}: what it left`).toContain(message);
    expect.soft(run.code, `${names.join(', then ')}: the end of the run`).toBe(1);
  }
});

test('S52_AC2 the lists draw their cells in the same process after the tests of a policy that another agent changes', async () => {
  // The last two show that the files share one page: the second finds what the first one left. In a page of its own nothing could go wrong.
  project.write(`${EXAMPLES}/leaves-a-mark.spec.ts`, `it('leaves a mark', () => {
  (globalThis as any).northgateMark = 'left by another file';
});
`);
  project.write(`${EXAMPLES}/finds-the-mark.spec.ts`, `it('finds the mark', () => {
  expect((globalThis as any).northgateMark).toBe('left by another file');
});
`);
  const names = ['policy-updates.spec.ts', 'data-grid.spec.ts', 'leaves-a-mark.spec.ts', 'finds-the-mark.spec.ts'];

  const run = await unitTests(...names);
  expect(namesOf(run), run.output).toEqual(names);
  const notPassed = run.files.flatMap(({name, tests}) => tests.filter(({status}) => status !== 'passed').map(({title, status}) => `${name} ${status}: ${title}`));
  expect(notPassed, `the tests that did not pass\n${run.output}`).toEqual([]);
  // As many as on the day of the fault, so none was removed instead of corrected.
  const [updates, grid] = run.files.map(({tests}) => tests.length);
  expect(updates).toBeGreaterThanOrEqual(40);
  expect(grid).toBeGreaterThanOrEqual(6);
  expect(failedFiles(run), run.output).toEqual([]);
  expect(run.code, run.output).toBe(0);
});
