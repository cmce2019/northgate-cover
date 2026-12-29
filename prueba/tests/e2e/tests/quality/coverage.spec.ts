import {existsSync, readdirSync, readFileSync} from 'node:fs';
import {createRequire} from 'node:module';
import {join, resolve} from 'node:path';
import {expect, test} from '@playwright/test';
import {execute} from '../checkout';
import {git, gitEnvironment} from '../readme/readme';
import {BACKEND, FRONTEND, PAGE_TESTS, Project, TESTS} from './project';

/*
 * The two reports that Sonar and a reviewer read. `./verify.sh` runs the backend and the frontend before these tests, so the first two tests
 * read what this run left. The others run the real tools in a copy where nearly nothing is tested.
 */
const ROOT = resolve(__dirname, '../../../../..');
const JAVA_REPORT = `${TESTS}/target/site/jacoco-aggregate/jacoco.xml`;
const PAGE_REPORT = `${FRONTEND}/coverage/frontend/lcov.info`;
/** What PIT leaves: a folder for each package. */
const MUTATIONS = `${TESTS}/target/pit-reports`;
const APP = `${FRONTEND}/src/app/`;
const PROJECTS = ['application', 'bootstrap', 'domain', 'infrastructure', 'migrations', 'persistence', 'presentation'];

/** A report of this run. Without it, the message says what to do. */
function reportOf(part: string, file: string): string {
  expect(existsSync(join(ROOT, file)), `${file} is missing: run ./verify.sh ${part} first, which has to leave it`).toBe(true);
  return readFileSync(join(ROOT, file), 'utf8');
}

type Measured = {classes: string[]; covered: number};

/** By project: its classes, as `com/northgate/...`, and its lines that a test ran. */
function measuredProjects(xml: string): Record<string, Measured> {
  const groups = Array.from(xml.matchAll(/<group name="([^"]*)">(.*?)<\/group>/gs), ([, name, content]): [string, Measured] => {
    // The last counter of a group is the one of the whole project.
    const lines = Array.from(content.matchAll(/<counter type="LINE" missed="\d+" covered="(\d+)"\/>/g), ([, covered]) => Number(covered));
    return [name, {classes: Array.from(content.matchAll(/<class name="([^"]*)"/g), ([, one]) => one), covered: lines.at(-1) ?? 0}];
  });
  return Object.fromEntries(groups);
}

/** By file, as `src/app/...`: how often each of its lines ran. */
function measuredFiles(lcov: string): Record<string, number[]> {
  return Object.fromEntries(lcov.split('end_of_record').filter((record) => record.includes('SF:')).map((record) =>
    [/^SF:(.*)$/m.exec(record)![1], Array.from(record.matchAll(/^DA:\d+,(\d+)/gm), ([, times]) => Number(times))]));
}

type TypeScript = {transpileModule(source: string, options: object): {outputText: string}};

/** Only types and imports leave nothing in JavaScript. */
function hasCode(typescript: TypeScript, source: string): boolean {
  const newest = 99;
  const {outputText} = typescript.transpileModule(source, {compilerOptions: {target: newest, module: newest, removeComments: true}});
  return outputText.replaceAll(/^import\s[^;]*;$/gm, '').replaceAll(/^export \{\};$/gm, '').trim() !== '';
}

test('E14_AC1 ./verify.sh backend leaves the coverage of the classes of the seven projects', () => {
  const projects = measuredProjects(reportOf('backend', JAVA_REPORT));
  expect(new Set(Object.keys(projects))).toEqual(new Set(PROJECTS));
  for (const [name, {classes, covered}] of Object.entries(projects)) {
    const own = classes.filter((one) => existsSync(join(ROOT, BACKEND, name, 'src/main/java', `${one.replace(/\$.*$/, '')}.java`)));
    expect.soft(own.length, `classes of ${name}`).toBeGreaterThan(0);
    // The tests run the whole application, so each project has lines that ran. 0 is a report without the results of the tests.
    expect.soft(covered, `lines of ${name} that a test ran`).toBeGreaterThan(0);
  }
});

test('E14_AC1 the mutations are still only in the classes of the domain, also with more dependencies for the coverage', () => {
  reportOf('backend', JAVA_REPORT);
  reportOf('backend', `${MUTATIONS}/index.html`);
  const packages = readdirSync(join(ROOT, MUTATIONS), {withFileTypes: true}).filter((entry) => entry.isDirectory()).map(({name}) => name);
  expect(packages.length, 'packages with mutations').toBeGreaterThan(0);
  const others = packages.filter((name) => !existsSync(join(ROOT, BACKEND, 'domain/src/main/java', name.replaceAll('.', '/'))));
  expect(others, 'PIT mutates the classes of every direct dependency that its filter names').toEqual([]);
});

test('E14_AC1 ./verify.sh frontend leaves the coverage of every file with code, also one without a test, but not of api', async () => {
  const measured = Object.keys(measuredFiles(reportOf('frontend', PAGE_REPORT)));
  const typescript = createRequire(join(ROOT, FRONTEND, 'package.json'))('typescript') as TypeScript;
  const files = (await git('ls-files', '--full-name', '--cached', '--others', '--exclude-standard', '--', APP)).split('\n')
    .filter((file) => file.endsWith('.ts') && !file.endsWith('.spec.ts') && !file.startsWith(`${APP}api/`) && existsSync(join(ROOT, file)))
    .filter((file) => hasCode(typescript, readFileSync(join(ROOT, file), 'utf8')));
  expect(files.length).toBeGreaterThan(0);
  expect(new Set(measured)).toEqual(new Set(files.map((file) => file.slice(`${FRONTEND}/`.length))));
});

test('E14_AC1 Git ignores both reports, and not the files next to them', async () => {
  for (const [file, ignored] of [[JAVA_REPORT, true], [PAGE_REPORT, true], [`${TESTS}/pom.xml`, false], [`${FRONTEND}/angular.json`, false]] as const) {
    const {code} = await execute('git', ['check-ignore', '--quiet', '--no-index', file], {cwd: ROOT, env: gitEnvironment()});
    expect.soft(code === 0, file).toBe(ignored);
  }
});

test('E14_AC1 the tool that measures the page has exactly the version of Vitest', () => {
  const {packages} = JSON.parse(readFileSync(join(ROOT, FRONTEND, 'package-lock.json'), 'utf8')) as {packages: Record<string, {version: string}>};
  expect(packages['node_modules/@vitest/coverage-v8']?.version).toBe(packages['node_modules/vitest'].version);
});

test.describe('in a copy where nearly nothing is tested', () => {
  test.describe.configure({timeout: 10 * 60_000});

  let project: Project;
  test.beforeAll(() => {
    project = new Project();
  });
  test.afterAll(() => project.delete());

  test('E14_AC1 a coverage near zero does not fail the tests of the page, and a new file is measured, but not one of api', async () => {
    project.installFrontend();
    const specs = (await git('ls-files', '--full-name', '--', PAGE_TESTS)).split('\n').filter((file) => file.endsWith('.spec.ts'));
    expect(specs.length, `unit tests in ${PAGE_TESTS}`).toBeGreaterThan(0);
    project.remove(...specs);
    project.write(`${APP}shared/tested-example.ts`, 'export function twice(value: number): number {\n  return value * 2;\n}\n');
    project.write(`${PAGE_TESTS}/shared/tested-example.spec.ts`, `import { twice } from '../../../src/frontend/src/app/shared/tested-example';

it('doubles', () => {
  expect(twice(2)).toBe(4);
});
`);
    const example = `export function half(value: number): number {\n  return value / 2;\n}\n`;
    project.write(`${APP}shared/example-without-test.ts`, example);
    project.write(`${APP}api/generated-example.ts`, example);

    const result = await project.in(FRONTEND, 'npm', 'test');
    expect(result.code, result.output).toBe(0);
    expect(result.output.replaceAll(/\u001b\[[0-9;]*m/g, '')).toMatch(/Tests\s+1 passed/);
    const files = measuredFiles(project.read(PAGE_REPORT));
    expect(files['src/app/shared/tested-example.ts']).toEqual([1]);
    expect(files['src/app/shared/example-without-test.ts']).toEqual([0]);
    expect(Object.keys(files).filter((file) => file.startsWith('src/app/api/') || file.endsWith('.spec.ts'))).toEqual([]);
  });

  test('E14_AC1 a coverage near zero does not fail ./verify.sh backend, and ./verify.sh architecture measures nothing', async () => {
    project.removeJavaTests();
    project.write(`${TESTS}/unit/com/northgate/shared/MeasuredExampleTest.java`, `package com.northgate.shared;

import static org.junit.jupiter.api.Assertions.assertEquals;

import org.junit.jupiter.api.Test;

class MeasuredExampleTest {

    @Test
    void this_one_is_run() {
        assertEquals(4, MeasuredExample.twice(2));
    }
}
`);
    project.write(`${BACKEND}/domain/src/main/java/com/northgate/shared/MeasuredExample.java`, `package com.northgate.shared;

final class MeasuredExample {

    private MeasuredExample() {}

    static int twice(int value) {
        return value * 2;
    }
}
`);
    // As in verify.sh, without the mutations: they need the tests that this copy does not have.
    const measured = await project.in(BACKEND, './mvnw', '-B', '-ntp', '-Pquality', '-DskipPitest', 'clean', 'test');
    expect(measured.code, measured.output).toBe(0);
    // Maven names each goal that it runs. This one is a limit, also when it finds no class to compare.
    expect(measured.output).not.toMatch(/jacoco:[\d.]+:check/);
    const projects = measuredProjects(project.read(JAVA_REPORT));
    expect(new Set(Object.keys(projects))).toEqual(new Set(PROJECTS));
    expect(Object.fromEntries(Object.entries(projects).map(([name, {covered}]) => [name, covered])))
      .toEqual({...Object.fromEntries(PROJECTS.map((name) => [name, 0])), domain: 1});

    const architecture = await project.verify('architecture');
    expect(architecture.code, architecture.output).toBe(0);
    expect(architecture.output).not.toContain('jacoco');
    expect(existsSync(join(project.path, JAVA_REPORT)), 'a report after ./verify.sh architecture').toBe(false);
  });
});
