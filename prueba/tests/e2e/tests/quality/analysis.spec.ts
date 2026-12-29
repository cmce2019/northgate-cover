import {existsSync, readFileSync, readlinkSync, statSync} from 'node:fs';
import {basename, join, resolve} from 'node:path';
import {expect, test} from '@playwright/test';
import {CLASSES, JAVA_REPORT, PAGE_REPORT, SCAN} from '../ci/sonar';
import {parsed, readWorkflow, VERIFY, type Step, type Workflow} from '../ci/workflows';
import {git} from '../readme/readme';
import {filesOfPageTests, PAGE_TESTS} from './project';

/*
 * What Sonar analyses, without a scanner and without Sonar: the patterns of `sonar-project.properties` with the files of Git, and the
 * search for anything else that could send an analysis. Each check is also proven with the real files and one thing broken in them.
 */
const ROOT = resolve(__dirname, '../../../../..');
const PROPERTIES = 'sonar-project.properties';
const WORKFLOW = `.github/workflows/${VERIFY}`;
/** This file: its examples are wrong on purpose. */
const EXAMPLES = `prueba/tests/e2e/tests/quality/${basename(__filename)}`;

type Settings = Record<string, string>;

function settingsOf(text: string): Settings {
  const lines = text.replaceAll(/\\\r?\n\s*/g, '').split(/\r?\n/).map((line) => line.trim()).filter((line) => line !== '' && !/^[#!]/.test(line));
  return Object.fromEntries(lines.map((line) => {
    const [, key, value] = /^([^=:\s]+)\s*[=:]?\s*(.*)$/.exec(line)!;
    return [key, value];
  }));
}

const listOf = (settings: Settings, key: string) => (settings[key] ?? '').split(',').map((one) => one.trim()).filter((one) => one !== '');

/** A pattern of Sonar: two stars are any number of folders, one star is anything inside a name. */
function matches(pattern: string, path: string): boolean {
  const source = pattern.split(/(\*\*\/|\*\*|\*|\?)/).map((part) => {
    const signs: Record<string, string> = {'**/': '(?:.*/)?', '**': '.*', '*': '[^/]*', '?': '[^/]'};
    return signs[part] ?? part.replaceAll(/[.+^${}()|[\]\\]/g, String.raw`\$&`);
  }).join('');
  return new RegExp(`^${source}$`).test(path);
}

type Kind = 'source' | 'test' | 'both' | 'left out';

/** As the scanner: a file is below one of the folders, in no exclusion, and in one inclusion if there are any. */
function kindOf(settings: Settings, path: string): Kind {
  const isIn = (folders: string, included: string, excluded: string) => {
    const inclusions = listOf(settings, included);
    return listOf(settings, folders).some((folder) => folder === '.' || path === folder || path.startsWith(`${folder.replace(/\/$/, '')}/`))
      && (inclusions.length === 0 || inclusions.some((pattern) => matches(pattern, path)))
      && !listOf(settings, excluded).some((pattern) => matches(pattern, path));
  };
  const source = isIn('sonar.sources', 'sonar.inclusions', 'sonar.exclusions');
  const tested = isIn('sonar.tests', 'sonar.test.inclusions', 'sonar.test.exclusions');
  if (source && tested) {
    return 'both';
  }
  if (source) {
    return 'source';
  }
  return tested ? 'test' : 'left out';
}

/** What each file is, by the story. `undefined`: the story says nothing about it. */
function expectedKind(path: string): Kind | undefined {
  if (!/^prueba\/(src|tests)\/.*\.(java|ts|html|css)$/.test(path)) {
    return undefined;
  }
  if (path.startsWith('prueba/src/frontend/src/app/api/')) {
    return 'left out';
  }
  if (path.startsWith('prueba/tests/')) {
    return /\.(java|ts)$/.test(path) ? 'test' : 'left out';
  }
  // Since S63 a unit test of the page is in prueba/tests/. One that is still beside the code is no code of the product.
  return /\.spec\.ts$|^prueba\/src\/frontend\/src\/(testing\/|test-setup\.ts$)/.test(path) ? 'left out' : 'source';
}

/** Settings that leave out more, or make a red job of a failed gate. */
const NOT_ALLOWED = /^sonar\.(projectKey|organization|token|login|password|host\.url|modules|inclusions|test\.exclusions|qualitygate\.wait|.+\.(ex|in)clusions|issue\..*|.*\.skip|skip.*)$/;

/** E14_AC3 */
function analysisProblems(settings: Settings, paths: string[]): string[] {
  const problems = paths.flatMap((path) => {
    const [is, wanted] = [kindOf(settings, path), expectedKind(path)];
    return wanted === undefined || is === wanted ? [] : [`${path} is ${is}, not ${wanted}`];
  });
  const wanted: Settings = {
    'sonar.java.source': '25', 'sonar.java.binaries': CLASSES,
    'sonar.coverage.jacoco.xmlReportPaths': JAVA_REPORT, 'sonar.javascript.lcov.reportPaths': PAGE_REPORT,
  };
  problems.push(...Object.entries(wanted).filter(([key, value]) => settings[key] !== value).map(([key, value]) => `${key} is ${settings[key]}, not ${value}`));
  problems.push(...Object.keys(settings).filter((key) => key !== 'sonar.test.inclusions' && NOT_ALLOWED.test(key)).map((key) => `${key} is set`));
  return problems;
}

async function filesOfGit(): Promise<string[]> {
  const paths = await git('ls-files', '-z', '--full-name', '--cached', '--others', '--exclude-standard', '--', ROOT);
  return paths.split('\0').filter((path) => path !== '' && statSync(join(ROOT, path), {throwIfNoEntry: false})?.isFile());
}

function realSettings(): Settings {
  expect(existsSync(join(ROOT, PROPERTIES)), `${PROPERTIES} in the root`).toBe(true);
  return settingsOf(readFileSync(join(ROOT, PROPERTIES), 'utf8'));
}

test('E14_AC3 every Java, TypeScript, HTML and CSS file is a source, a test, or left out on purpose, and never two of them', async () => {
  const [settings, paths] = [realSettings(), await filesOfGit()];
  // Without a file of each kind, the comparison would prove nothing.
  const wanted = paths.map(expectedKind);
  for (const kind of ['source', 'test', 'left out'] as const) {
    expect(wanted, `a file that is ${kind}`).toContain(kind);
  }
  expect(analysisProblems(settings, paths)).toEqual([]);
});

test('E14_AC3 the reports and the classes are where the settings say, and Java has the version of the backend', () => {
  const settings = realSettings();
  const [, version] = /<java\.version>([^<]+)</.exec(readFileSync(join(ROOT, 'prueba/src/backend/pom.xml'), 'utf8'))!;
  expect(settings['sonar.java.source']).toBe(version);
  for (const [key, part] of [['sonar.coverage.jacoco.xmlReportPaths', 'backend'], ['sonar.javascript.lcov.reportPaths', 'frontend']]) {
    expect(existsSync(join(ROOT, settings[key])), `${settings[key]} is missing: run ./verify.sh ${part} first, which has to leave it`).toBe(true);
  }
});

test('E14_AC3 a setting that counts a file twice, wrongly or not at all is found', async () => {
  const [right, ofGit] = [realSettings(), await filesOfGit()];
  const API = 'prueba/src/frontend/src/app/api/schema.ts';
  const SETUP = 'prueba/tests/frontend/test-setup.ts';
  const SPEC = 'prueba/tests/frontend/shared/amount.pipe.spec.ts';
  // Where they were before S63. Somebody can put one there again.
  const OLD_SETUP = 'prueba/src/frontend/src/test-setup.ts';
  const OLD_SPEC = 'prueba/src/frontend/src/app/shared/amount.pipe.spec.ts';
  const APPLICATION = 'prueba/src/backend/bootstrap/src/main/java/com/northgate/app/NorthgateApplication.java';
  const THIS = EXAMPLES;
  expect(ofGit).toEqual(expect.arrayContaining([API, SETUP, SPEC, APPLICATION, THIS]));
  const paths = [...ofGit, OLD_SETUP, OLD_SPEC];
  expect(analysisProblems(right, paths)).toEqual([]);
  const without = (key: string, pattern: string) => ({[key]: listOf(right, key).filter((one) => one !== pattern).join()});
  const broken: [name: string, change: Settings, problem: string][] = [
    ['the generated code is analysed', without('sonar.exclusions', '**/src/app/api/**'), `${API} is source, not left out`],
    ['a test beside the code is a source', without('sonar.exclusions', '**/*.spec.ts'), `${OLD_SPEC} is source, not left out`],
    ['a test of the page is also a source', {'sonar.sources': 'prueba/src,prueba/tests/frontend', 'sonar.exclusions': '**/src/app/api/**'}, `${SPEC} is both, not test`],
    ['a test of the page is nothing', {'sonar.tests': 'prueba/src/frontend/src,prueba/tests/e2e'}, `${SPEC} is left out, not test`],
    ['the setup of the tests is nothing', {'sonar.test.inclusions': '**/*.spec.ts,**/src/test-setup.ts'}, `${SETUP} is left out, not test`],
    ['the setup of the tests is a source', {'sonar.exclusions': '**/*.spec.ts,**/src/app/api/**'}, `${OLD_SETUP} is source, not left out`],
    ['every file of the page is also a test', {'sonar.tests': 'prueba', 'sonar.test.inclusions': ''}, 'prueba/src/frontend/src/main.ts is both, not source'],
    ['no Java', {'sonar.sources': 'prueba/src/frontend/src'}, `${APPLICATION} is left out, not source`],
    ['the tests are sources', {'sonar.sources': 'prueba', 'sonar.tests': 'prueba/src/frontend/src'}, 'prueba/tests/e2e/playwright.config.ts is source, not test'],
    ['the browser tests are nothing', without('sonar.test.inclusions', 'prueba/tests/**/*.ts'), 'prueba/tests/e2e/playwright.config.ts is left out, not test'],
    ['only some coverage', {'sonar.coverage.exclusions': '**/*.java'}, 'sonar.coverage.exclusions is set'],
    ['findings that nobody sees', {'sonar.issue.ignore.multicriteria': 'e1'}, 'sonar.issue.ignore.multicriteria is set'],
    ['a red job for a failed gate', {'sonar.qualitygate.wait': 'true'}, 'sonar.qualitygate.wait is set'],
    ['another report of the page', {'sonar.javascript.lcov.reportPaths': 'coverage/lcov.info'}, 'sonar.javascript.lcov.reportPaths is coverage/lcov.info'],
    ['another report of Java', {'sonar.coverage.jacoco.xmlReportPaths': 'target/site/jacoco/jacoco.xml'}, 'sonar.coverage.jacoco.xmlReportPaths is target'],
    ['the classes of one project', {'sonar.java.binaries': 'prueba/src/backend/domain/target/classes'}, 'sonar.java.binaries is prueba/src/backend/domain'],
  ];
  for (const [name, change, problem] of broken) {
    expect.soft(analysisProblems({...right, ...change}, paths), name).toEqual(expect.arrayContaining([expect.stringContaining(problem)]));
  }
});

/** What a step does more than to use an action, or an action that gives a program of Node: with packages the link leads somewhere. */
const installs = (steps: Step[]) => steps.filter(({run, uses}) => run !== undefined || /^actions\/(?:setup-node|cache)\b/.test(uses ?? ''));

test('S63_AC4 each unit test of the page is a test for Sonar and never a source, and no package is there', async () => {
  const [settings, paths] = [realSettings(), await filesOfGit()];
  const ours = filesOfPageTests(ROOT).filter((path) => path.endsWith('.ts'));
  expect(ours).toEqual(expect.arrayContaining(['app.spec.ts', 'test-setup.ts', 'testing/in-sight.ts'].map((file) => `${PAGE_TESTS}/${file}`)));
  expect(paths).toEqual(expect.arrayContaining(ours));
  expect(ours.map((path) => `${path} is ${kindOf(settings, path)}`)).toEqual(ours.map((path) => `${path} is test`));

  // 120000 is a link. With a folder there Git would have the packages, and Sonar would read them.
  const link = `${PAGE_TESTS}/node_modules`;
  const inGit = (await git('ls-files', '--stage', '--full-name', '--', join(ROOT, link))).trim().split('\n');
  expect(inGit.map((line) => line.replace(/ .*\t/, ' '))).toEqual([`120000 ${link}`]);
  expect(readlinkSync(join(ROOT, link))).toBe('../../src/frontend/node_modules');

  const {jobs} = parsed(readWorkflow(VERIFY)).toJS() as Workflow;
  const steps = jobs.sonar.steps ?? [];
  expect(steps.length).toBeGreaterThan(0);
  expect(installs(steps)).toEqual([]);
  // The same look at the job that does install.
  expect(installs(jobs.verify.steps ?? []).some(({run}) => run?.includes('npm ci'))).toBe(true);
});

/** What each file outside the Java and the page is, by S47. `undefined`: S47 says nothing about it. */
function expectedOutside(path: string): Kind | undefined {
  if (!path.startsWith('prueba/')) {
    return /^(extras\/infra\/|\.github\/|run\.sh$)/.test(path) ? 'source' : 'left out';
  }
  return /^prueba\/tests\/.*(\.sh|\.sql|Dockerfile)$/.test(path) ? 'left out' : undefined;
}

/** S47_AC1 */
function outsideProblems(settings: Settings, paths: string[]): string[] {
  return paths.flatMap((path) => {
    const [is, wanted] = [kindOf(settings, path), expectedOutside(path)];
    return is === 'both' || (wanted !== undefined && is !== wanted) ? [`${path} is ${is}, not ${wanted ?? 'one of the two'}`] : [];
  });
}

test('S47_AC1 infra, .github and run.sh are sources, the other scripts and folders are left out, and a setting that says otherwise is found', async () => {
  const [real, paths] = [realSettings(), await filesOfGit()];
  // Without these files, the comparison would prove nothing.
  expect(paths).toEqual(expect.arrayContaining([
    'extras/infra/bootstrap/main.tf', 'extras/infra/Dockerfile', 'extras/infra/check.sh', WORKFLOW, 'run.sh',
    'verify.sh', 'extras/deploy/cluster.sh', '.claude/scripts/story-tests.sh',
    'prueba/tests/e2e/tests/before-layers.sql', 'prueba/tests/e2e/tests/terraform/steps.sh', 'prueba/tests/e2e/tests/terraform/steps.Dockerfile',
  ]));
  expect.soft(outsideProblems(real, paths), PROPERTIES).toEqual([]);
  // Another setting can hide files that the lists name: `sonar.scanner.excludeHiddenFiles` leaves out .github.
  expect.soft(Object.keys(real).sort((one, other) => one.localeCompare(other)), 'the settings').toEqual([
    'sonar.coverage.jacoco.xmlReportPaths', 'sonar.exclusions', 'sonar.java.binaries', 'sonar.java.source', 'sonar.javascript.lcov.reportPaths',
    'sonar.sources', 'sonar.test.inclusions', 'sonar.tests',
  ]);

  const right: Settings = {...real, 'sonar.sources': 'prueba/src,extras/infra,.github,run.sh'};
  const inFolder = (folder: string) => paths.filter((path) => path.startsWith(folder));
  const missing: [sources: string, lost: string[]][] = [
    ['prueba/src,.github,run.sh', inFolder('extras/infra/')],
    ['prueba/src,extras/infra,run.sh', inFolder('.github/')],
    ['prueba/src,extras/infra,.github', ['run.sh']],
  ];
  for (const [sources, lost] of missing) {
    expect.soft(outsideProblems({...right, 'sonar.sources': sources}, paths), sources).toEqual(lost.map((path) => `${path} is left out, not source`));
  }
  expect.soft(outsideProblems({...right, 'sonar.sources': '.'}, paths), 'everything').toEqual(expect.arrayContaining([
    'verify.sh is source, not left out', 'extras/deploy/cluster.sh is source, not left out', '.claude/scripts/story-tests.sh is source, not left out',
    'prueba/tests/e2e/tests/terraform/steps.sh is source, not left out', 'prueba/tests/e2e/playwright.config.ts is both, not one of the two',
  ]));
  const twice = {'sonar.tests': `${right['sonar.tests']},extras/infra`, 'sonar.test.inclusions': `${right['sonar.test.inclusions']},extras/infra/**`};
  expect.soft(outsideProblems({...right, ...twice}, paths), 'infra is also a test').toEqual(inFolder('extras/infra/').map((path) => `${path} is both, not source`));
});

/** What starts a scanner, and what names the project. */
const SENDS_OR_NAMES = [
  /sonar-scanner/i, /sonarqube-scanner/i, /@sonar\/scan/i, /sonar:sonar/i, /sonar-maven-plugin/i, /org\.sonarsource\.scanner/i, /sonarsource\/sonar-scanner-cli/i,
  /sonarqube-scan-action/i, /sonarcloud-github-action/i, /sonarqube-auth-action/i,
  /sonar\.login/i, /sonar\.token/i, /sonar\.projectKey\s*[=:]/i, /sonar\.organization\s*[=:]/i,
];
/** As Sonar writes a token of a person, a project, everything or a badge. */
const TOKEN = /\bsq[upab]_[0-9a-f]{40}\b/;
/** The verifier's description of the job, which names the two actions and the two settings. */
const RULES_OF_THE_JOB = ['prueba/tests/e2e/tests/ci/sonar.ts', 'prueba/tests/e2e/tests/ci/sonar.spec.ts'];
const isDocument = (path: string) => path.startsWith('prueba/especificacion/') || path.endsWith('.md');

/** E14_AC6: by file, what a person must remove. */
function senders(files: Record<string, string>): string[] {
  return Object.entries(files).flatMap(([path, text]) => {
    const found = path === WORKFLOW || path === EXAMPLES || RULES_OF_THE_JOB.includes(path) || isDocument(path) ? []
      : SENDS_OR_NAMES.flatMap((pattern) => pattern.exec(text)?.[0] ?? []);
    return [...found, ...(TOKEN.test(text) ? ['a token'] : [])].map((one) => `${path} has ${one}`);
  });
}

test('E14_AC6 only the job sonar sends an analysis, and no file has a token, the key of the project or the organization', async () => {
  const files = Object.fromEntries((await filesOfGit()).map((path) => [path, readFileSync(join(ROOT, path), 'latin1')]));
  // The one place that does it. Without it, a search that finds nothing would prove nothing.
  expect(readWorkflow(VERIFY).split(`${SCAN}@`)).toHaveLength(2);
  expect(senders(files)).toEqual([]);

  const token = `squ_${'0123456789'.repeat(4)}`;
  const examples: [path: string, text: string, problem: string][] = [
    ['verify.sh', 'npx sonar-scanner', 'sonar-scanner'], ['prueba/src/frontend/package.json', '{"scripts": {"sonar": "sonarqube-scanner"}}', 'sonarqube-scanner'],
    ['prueba/src/frontend/package.json', '{"devDependencies": {"@sonar/scan": "4.0.0"}}', '@sonar/scan'],
    ['prueba/src/backend/pom.xml', '<artifactId>sonar-maven-plugin</artifactId>', 'sonar-maven-plugin'],
    ['.githooks/pre-commit', './mvnw sonar:sonar', 'sonar:sonar'], ['prueba/tests/e2e/tests/quality/other.spec.ts', "['-Dsonar.token=x']", 'sonar.token'],
    ['.github/workflows/other.yaml', `uses: ${SCAN}@v9`, 'sonarqube-scan-action'], [PROPERTIES, 'sonar.login=x', 'sonar.login'],
    [PROPERTIES, 'sonar.projectKey=some', 'sonar.projectKey='], [PROPERTIES, 'sonar.projectKey : some', 'sonar.projectKey :'],
    [PROPERTIES, 'sonar.organization = some', 'sonar.organization ='], ['compose.yaml', `TOKEN: ${token}`, 'a token'],
    [WORKFLOW, `SONAR_TOKEN: ${token}`, 'a token'], ['README.md', `Use ${token}`, 'a token'],
  ];
  for (const [path, text, problem] of examples) {
    expect.soft(senders({[path]: text}), text).toEqual([`${path} has ${problem}`]);
  }
});
