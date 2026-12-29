import {mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {dirname, join, resolve} from 'node:path';
import {expect, test} from '@playwright/test';
import {execute} from '../checkout';
import {filesOfPageTests, FRONTEND, PAGE_TESTS, pageTestsBesideTheCode} from './project';

/*
 * What a program can see of the unit tests of the page: that none of them checks how the code is written, or a class of the library.
 * That each one fails when its logic is wrong is proven once, by the reviewer of S45. `unit-tests.spec.ts` has the Java ones.
 */
const ROOT = resolve(__dirname, '../../../../..');

/** The rules of the hook that agents get when they write a test, on every line and not only on the new ones. It writes no `__pycache__`. */
const ALL_LINES = `
import sys
sys.dont_write_bytecode = True
sys.path.insert(0, sys.argv[1])
import pathlib, unit_tests
unit_tests.new_lines = lambda tree, name: list(enumerate((tree / name).read_text(encoding="utf-8").splitlines(), 1))
print(unit_tests.problems(pathlib.Path(sys.argv[2]), sys.argv[3:], "finish"))
`;

/** What the hook says about the files of a tree. Its first two lines explain the rule. */
async function structureIn(tree: string, files: string[]): Promise<string[]> {
  const {code, stdout, output} = await execute('python3', ['-c', ALL_LINES, join(ROOT, '.claude/hooks'), tree, ...files]);
  expect(code, output).toBe(0);
  return stdout.trim() === '' ? [] : stdout.trim().split('\n').slice(2);
}

/** Every line with a class of Angular Material, which another version of the library may call differently. */
const libraryClassesIn = (tree: string, files: string[]) => files.flatMap((file) =>
  readFileSync(join(tree, file), 'utf8').split('\n').flatMap((line, index) => (line.includes('mat-mdc-') ? [`${file}:${index + 1} ${line.trim()}`] : [])));

const byName = (one: string, other: string) => one < other ? -1 : 1;
const pageUnitTests = (tree: string) => filesOfPageTests(tree).filter((file) => file.endsWith('.spec.ts')).sort(byName);

test('S45_AC1 no unit test of the page reads files, uses private members or names a class of the library, also not in an old line', async () => {
  // The same search finds an example of each, and nothing in a right one. Without this, a search that finds nothing would prove nothing.
  const tree = mkdtempSync(join(tmpdir(), 'northgate-page-unit-tests-'));
  try {
    const examples: [name: string, line: string, structure: string, library: boolean][] = [
      ['a-file', "import { readFileSync } from 'node:fs';", 'reads files of the project', false],
      ['b-raw', "const source = await import('./policy-page.html?raw');", 'reads files of the project', false],
      ['c-glob', "const sources = import.meta.glob('./*.ts');", 'reads files of the project', false],
      ['d-any', 'expect((page as any).loading()).toBe(false);', 'uses private members', false],
      ['e-brackets', "page['load']();", 'uses private members', false],
      ['f-library', "expect(link?.classList).toContain('mat-mdc-outlined-button');", '', true],
      ['g-behaviour', "expect(link?.textContent?.trim()).toBe('New quote');", '', false],
    ];
    const fileOf = (name: string) => `${PAGE_TESTS}/features/policies/list/${name}.spec.ts`;
    for (const [name, line] of examples) {
      mkdirSync(dirname(join(tree, fileOf(name))), {recursive: true});
      writeFileSync(join(tree, fileOf(name)), `it('${name}', async () => {\n  ${line}\n});\n`);
    }
    // The packages have tests too, behind the link. A test that is still beside the code is found, and code is not.
    const packages = join(tree, FRONTEND, 'node_modules');
    mkdirSync(packages, {recursive: true});
    writeFileSync(join(packages, 'package.spec.ts'), examples[0][1]);
    symlinkSync('../../src/frontend/node_modules', join(tree, PAGE_TESTS, 'node_modules'));
    const beside = ['app/app.spec.ts', 'test-setup.ts', 'testing/in-sight.ts'].map((file) => `${FRONTEND}/src/${file}`);
    for (const file of [...beside, `${FRONTEND}/src/app/app.ts`]) {
      mkdirSync(dirname(join(tree, file)), {recursive: true});
      writeFileSync(join(tree, file), '');
    }
    expect(pageTestsBesideTheCode(tree).sort(byName)).toEqual([...beside].sort(byName));

    const files = pageUnitTests(tree);
    expect(files).toEqual(examples.map(([name]) => fileOf(name)));
    expect(await structureIn(tree, files)).toEqual(
      examples.filter(([, , structure]) => structure !== '').map(([name, line, structure]) => `${fileOf(name)}:2 ${structure}: ${line}`));
    expect(libraryClassesIn(tree, files)).toEqual(
      examples.filter(([, , , library]) => library).map(([name, line]) => `${fileOf(name)}:2 ${line}`));
  } finally {
    rmSync(tree, {recursive: true, force: true});
  }

  expect.soft(pageTestsBesideTheCode(ROOT), `beside the code nothing runs or checks them: move them to ${PAGE_TESTS}/`).toEqual([]);
  const real = pageUnitTests(ROOT);
  expect(real.length).toBeGreaterThan(25);
  expect.soft(await structureIn(ROOT, real), 'what .claude/hooks/unit_tests.py finds').toEqual([]);
  expect.soft(libraryClassesIn(ROOT, real), 'a class of the library: assert what the person sees').toEqual([]);
});
