import {existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {basename, dirname, join, resolve} from 'node:path';
import {expect, test} from '@playwright/test';
import {execute} from '../checkout';
import {TESTS} from './project';

/*
 * What a program can see of the Java unit tests: that none of them checks how the code is written, and what PIT found when it broke the
 * code. `./verify.sh` runs the backend before these tests, so the reports are the ones of this run.
 */
const ROOT = resolve(__dirname, '../../../../..');
const UNIT = `${TESTS}/unit`;
/** `mutations.xml` of one part of S43. */
const reportFile = (part: string) => `${TESTS}/target/pit/${part}/mutations.xml`;

/** The rules of the hook that agents get when they write a test, on every line and not only on the new ones. It writes no `__pycache__`. */
const ALL_LINES = `
import sys
sys.dont_write_bytecode = True
sys.path.insert(0, sys.argv[1])
import pathlib, unit_tests
unit_tests.new_lines = lambda tree, name: list(enumerate((tree / name).read_text(encoding="utf-8").splitlines(), 1))
print(unit_tests.problems(pathlib.Path(sys.argv[2]), sys.argv[3:], "finish"))
`;

async function structureIn(tree: string, files: string[]): Promise<string> {
  const {code, stdout, output} = await execute('python3', ['-c', ALL_LINES, join(ROOT, '.claude/hooks'), tree, ...files]);
  expect(code, output).toBe(0);
  return stdout.trim();
}

const javaUnitTests = () => readdirSync(join(ROOT, UNIT), {recursive: true, encoding: 'utf8'}).filter((file) => file.endsWith('.java'))
  .map((file) => `${UNIT}/${file}`).sort();

test('S43_AC1 no Java unit test looks at annotations, inside a class or at files, also not in an old line', async () => {
  const files = javaUnitTests();
  expect(files.length).toBeGreaterThan(35);
  expect(await structureIn(ROOT, files)).toBe('');

  // The same search finds an example of each. Without this, a search that finds nothing would prove nothing.
  const tree = mkdtempSync(join(tmpdir(), 'northgate-unit-tests-'));
  try {
    const examples: [name: string, line: string, problem: string][] = [
      ['AnnotationTest', 'assertThat(Quote.class.isAnnotationPresent(Deprecated.class)).isFalse();', 'looks at annotations'],
      ['InsideTest', 'assertThat(Quote.class.getDeclaredFields()).hasSize(3);', 'looks inside a class'],
      ['FilesTest', 'assertThat(Files.readString(Path.of("Quote.java"))).contains("save");', 'reads files of the project'],
      ['BehaviourTest', 'assertThat(quote.status(TODAY)).isEqualTo(QuoteStatus.READY);', ''],
    ];
    for (const [name, line, problem] of examples) {
      const file = `${UNIT}/com/northgate/quoting/model/${name}.java`;
      mkdirSync(dirname(join(tree, file)), {recursive: true});
      writeFileSync(join(tree, file), `class ${name} {\n    ${line}\n}\n`);
      const found = await structureIn(tree, [file]);
      expect.soft(found.split('\n').at(-1), name).toBe(problem && `${file}:2 ${problem}: ${line}`);
    }
  } finally {
    rmSync(tree, {recursive: true, force: true});
  }
});

/** What the first table of S43 removes, and the hook does not know. */
const REMOVED: [text: RegExp, files: RegExp, why: string][] = [
  [/jakarta\.validation\.constraints/, /\.java$/, 'names an annotation instead of the field and the code that the client gets'],
  [/rejects_a_null_amount/, /\/MoneyTest\.java$/, 'passes without the check of null'],
  [/an_unknown_policy_is_not_found/, /\/model\/PolicyTest\.java$/, 'reads the constants of an error that it creates'],
  [/a_changed_policy_is_an_outdated_one/, /\/model\/EndorsementTest\.java$/, 'reads the constants of an error that it creates'],
  [/a_missing_quote_has_its_code/, /\/model\/QuoteTest\.java$/, 'reads the constants of an error that it creates'],
];

const removedIn = (files: Record<string, string>) => Object.entries(files).flatMap(([file, text]) =>
  REMOVED.filter(([removed, where]) => where.test(file) && removed.test(text)).map(([, , why]) => `${basename(file)} ${why}`));

test('S43_AC1 the tests that name an annotation or read a constant are gone', () => {
  const files = Object.fromEntries(javaUnitTests().map((file) => [file, readFileSync(join(ROOT, file), 'utf8')]));
  // The files where they were still exist, with their other tests.
  for (const name of ['request/ReviewQuoteRequestTest', 'shared/MoneyTest', 'policy/model/PolicyTest', 'policy/model/EndorsementTest', 'quoting/model/QuoteTest']) {
    expect.soft(Object.entries(files).filter(([file]) => file.endsWith(`/${name}.java`)).map(([, text]) => /@(Parameterized)?Test\b/.test(text)), name)
      .toEqual([true]);
  }
  expect(removedIn(files)).toEqual([]);
  expect(removedIn({'a/OtherTest.java': '"{jakarta.validation.constraints.Size.message}"', 'a/MoneyTest.java': 'void E03_AC5_rejects_a_null_amount() {'}))
    .toEqual(['OtherTest.java names an annotation instead of the field and the code that the client gets', 'MoneyTest.java passes without the check of null']);
});

type Mutation = {type: string; status: string; detected: boolean; description: string};

/** The `mutations.xml` of PIT. */
function mutationsOf(xml: string): Mutation[] {
  const text = (body: string, name: string) => new RegExp(`<${name}>([^<]*)</${name}>`).exec(body)?.[1] ?? '';
  return Array.from(xml.matchAll(/<mutation ([^>]*)>(.*?)<\/mutation>/gs), ([, attributes, body]) => ({
    type: text(body, 'mutatedClass'), description: text(body, 'description'),
    status: /\bstatus=['"](\w+)['"]/.exec(attributes)?.[1] ?? '', detected: /\bdetected=['"]true['"]/.test(attributes),
  }));
}

function reportOf(part: string): Mutation[] {
  const file = reportFile(part);
  expect(existsSync(join(ROOT, file)), `${file} is missing: run ./verify.sh backend first, which has to leave it`).toBe(true);
  return mutationsOf(readFileSync(join(ROOT, file), 'utf8'));
}

const simpleName = (type: string) => type.split('.').at(-1)!.replace(/\$.*$/, '');
/** Each mutation that removes a call to `save`, by class, with what became of it. */
const removedSaves = (mutations: Mutation[]) => mutations.filter(({description}) => /^removed call to [\w/$]+::save$/.test(description))
  .map(({type, status}) => `${simpleName(type)} ${status}`).sort();

test('S43_AC2 a test fails for each use case that does not save', () => {
  const saves = removedSaves(reportOf('use-cases'));
  expect(saves.filter((save) => /^(ConvertQuote|ReviewQuote) /.test(save))).toEqual(['ConvertQuote KILLED', 'ReviewQuote KILLED']);
  expect(saves.filter((save) => !save.endsWith(' KILLED')), 'a test stays green without this save').toEqual([]);
});

test('S43_AC2 a save that no test misses is found in a report of PIT', () => {
  const mutation = (status: string, type: string, description: string) => `<mutation detected='${status === 'KILLED'}' status='${status}' numberOfTestsRun='1'>`
    + `<sourceFile>A.java</sourceFile><mutatedClass>com.northgate.${type}</mutatedClass><description>${description}</description></mutation>\n`;
  const save = 'removed call to com/northgate/quoting/repository/QuoteRepository::save';
  const xml = `<?xml version="1.0" encoding="UTF-8"?>\n<mutations partial="true">\n${mutation('SURVIVED', 'quoting.service.ConvertQuote', save)}`
    + mutation('KILLED', 'quoting.service.ReviewQuote', save) + mutation('NO_COVERAGE', 'quoting.service.CreateQuote', save)
    + mutation('SURVIVED', 'quoting.service.GetQuote', 'replaced return value with null for com/northgate/quoting/service/GetQuote::saved')
    + '</mutations>\n';
  expect(removedSaves(mutationsOf(xml))).toEqual(['ConvertQuote SURVIVED', 'CreateQuote NO_COVERAGE', 'ReviewQuote KILLED']);
});

/** One class of each package that a part mutates, and what the names of all its classes are. */
const PARTS: Record<string, {types: RegExp; has: string[]}> = {
  money: {types: /^com\.northgate\.shared\.Money$/, has: ['Money']},
  'use-cases': {types: /^com\.northgate\.(policy|quoting)\.service\.[\w$]+$/, has: ['ChangeTransactions', 'IssueTransactions', 'ConvertQuote', 'ReviewQuote']},
  'problem-advice': {types: /^com\.northgate\.app\.error\.ProblemAdvice(\$\w+)?$/, has: ['ProblemAdvice']},
};

for (const [part, {types, has}] of Object.entries(PARTS)) {
  test(`S43_AC4 the tests of ${part} notice at least 85% of its mutations, and no other class helps`, () => {
    const mutations = reportOf(part);
    expect(mutations.map(({type}) => simpleName(type))).toEqual(expect.arrayContaining(has));
    expect(mutations.map(({type}) => type).filter((type) => !types.test(type))).toEqual([]);
    const survived = mutations.filter(({detected}) => !detected).map(({type, status, description}) => `${simpleName(type)} ${status}: ${description}`);
    // PIT rounds to whole numbers.
    expect(Math.round(100 * (1 - survived.length / mutations.length)), survived.join('\n')).toBeGreaterThanOrEqual(85);
  });
}
