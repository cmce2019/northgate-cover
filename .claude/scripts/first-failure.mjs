#!/usr/bin/env node
// Before the code of a story exists: does EACH of its new tests fail? harness.json calls this when HARNESS_FIRST_FAILURE is set.
// Exit 1: proven, each one failed or is declared. Exit 0: refused, with the names. For the harness 0 means "the check passes already".
// Everything that is no answer is refused too: no result, an application that did not start, a mistake in this script.
//
// A test that cannot fail before the code is declared in prueba/especificacion/stories/<ID>.md:
//   ## Tests that do not fail before the code
//   | Tests | How many | Today | Why |
//   | `any part of its line in the list below` | 1 | passed, skipped or did not run | the reason |
// A row may stand for several tests. The number is exact, so a test that comes later is not covered in silence.
import {spawnSync} from 'node:child_process';
import {existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, symlinkSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {basename, join} from 'node:path';

const E2E = 'prueba/tests/e2e';
const HEADING = 'Tests that do not fail before the code';
const NOT_FAILED = ['passed', 'skipped', 'did not run'];
const id = process.env.HARNESS_STORY ?? '';
const withId = new RegExp(`(^|[^A-Za-z0-9])${id}_`);
// These failures say something about the machine or the copy of the application, and nothing about the story.
const port = 18080 + Number(process.env.HARNESS_SLOT || 0);
const MACHINE = new RegExp(`REFUSED\\b.*:${port}\\b|ERR_NETWORK_CHANGED|browserType\\.launch|Cannot connect to the Docker daemon`
  + '|valid Docker environment|Container(Launch|Fetch)Exception');

class Refused extends Error {}

function run(command, args, options = {}) {
  return spawnSync(command, args, {encoding: 'utf8', maxBuffer: 2 ** 30, ...options});
}

function git(...args) {
  const {status, stdout} = run('git', args);
  return status === 0 ? stdout.trim() : '';
}

// The first line that says something, without colours.
function reason(text) {
  const lines = text.replace(/\x1b\[[0-9;]*m/g, '').split('\n').map((line) => line.trim()).filter(Boolean);
  return (lines.find((line) => MACHINE.test(line)) ?? lines[0] ?? '').slice(0, 200);
}

// `details` is only searched for a problem of the machine, such as a container below the error of Spring.
function failure(text, details = '') {
  const why = reason(MACHINE.test(details) ? details : text);
  return MACHINE.test(why) ? {result: 'did not run', why: `the machine or the application: ${why}`} : {result: 'failed', why};
}

// Browser tests: what Playwright lists, and what each test did.

function browserTests({suites}) {
  const inside = (suite, titles) => [
    ...(suite.specs ?? []).flatMap((spec) => spec.tests.map((test) => (
      {file: spec.file, title: [...titles, spec.title].join(' › '), test}))),
    ...(suite.suites ?? []).flatMap((inner) => inside(inner, [...titles, inner.title])),
  ];
  return suites.flatMap((file) => inside(file, [])).filter(({title}) => withId.test(title))
    .map(({file, title, test}) => ({name: title, line: `${file} › ${title}`, ...outcome(test)}));
}

function outcome({status, expectedStatus, results}) {
  const last = results.at(-1);
  if (!last || last.status === 'interrupted') return {result: 'did not run'};
  // After a failed test of a serial group, or a failed beforeAll, Playwright calls the others skipped too.
  if (last.status === 'skipped') return {result: expectedStatus === 'skipped' ? 'skipped' : 'did not run'};
  if (status === 'unexpected' && last.status !== 'passed') return failure(last.errors.map(({message}) => message).join('\n'));
  return {result: 'passed'};
}

function listBrowserTests(root) {
  const {stdout} = run('npx', ['playwright', 'test', '--no-deps', '--list', '--reporter=json', '-g', `${id}_`],
    {cwd: join(root, E2E), env: {...process.env, BASE_URL: 'http://localhost'}});
  if (!stdout.startsWith('{')) throw new Error('Playwright cannot list the browser tests.');
  const list = JSON.parse(stdout);
  const wrong = list.errors.filter(({message}) => !message.includes('No tests found'));
  if (wrong.length) throw new Error(wrong.map(({message}) => reason(message)).join('\n'));
  return browserTests(list);
}

// Java tests: the methods in the source, and the cases that ran in the XML of surefire. A method with parameters has several.

function javaMethods(commit) {
  const found = run('git', ['grep', '-oE', 'void [A-Za-z0-9_]+', ...commit, '--', 'prueba/tests/*.java']).stdout;
  return found.split('\n').map((line) => /([^/:]+)\.java:void (\w+)$/.exec(line)).filter((match) => match && withId.test(match[2]))
    .map(([, file, method]) => ({name: method, line: `${file}.${method}`}));
}

function javaResults(since) {
  const folder = 'prueba/tests/target/surefire-reports';
  const reports = existsSync(folder) ? readdirSync(folder).filter((file) => /^TEST-.*\.xml$/.test(file)) : [];
  const text = (xml) => xml.replace(/&#(\d+);/g, (_, code) => String.fromCodePoint(code))
    .replace(/&(lt|gt|quot|apos|amp);/g, (_, name) => ({lt: '<', gt: '>', quot: '"', apos: "'", amp: '&'})[name]);
  // A report of an earlier run stays in the folder.
  return reports.map((file) => join(folder, file)).filter((file) => statSync(file).mtimeMs >= since).flatMap((file) => {
    // The output of a test can have any text, also "<failure".
    const xml = readFileSync(file, 'utf8').replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, (_, raw) => raw.replaceAll('<', '&lt;'));
    return [...xml.matchAll(/<testcase\b([^>]*?)(?:\/>|>([\s\S]*?)<\/testcase>)/g)].map(([, attributes, content = '']) => {
      const value = (name, from) => text(new RegExp(`\\b${name}="([^"]*)"`).exec(from)?.[1] ?? '');
      const name = value('name', attributes);
      const testClass = value('classname', attributes).split('.').at(-1).split('$')[0];
      const wrong = /<(failure|error)\b[^>]*(?:\/>|>[\s\S]*?<\/\1>)/.exec(content)?.[0];
      return {name: /^\w*/.exec(name)[0], line: `${testClass}.${name}`,
        ...(wrong ? failure(value('message', wrong) || value('type', wrong), text(wrong))
          : {result: /<skipped\b/.test(content) ? 'skipped' : 'passed'})};
    });
  });
}

// What main has already. A name that is there is not new, also in another file, and its result counts neither way.

function namesOnMain(folder) {
  // The harness may give the commit. On another computer there is no branch main.
  const given = /^[0-9a-f]{40}$/.exec(process.env.HARNESS_FIRST_FAILURE ?? '')?.[0];
  const base = given ?? (git('merge-base', 'main', 'HEAD') || git('merge-base', 'origin/main', 'HEAD'));
  if (!base || !git('rev-parse', '--verify', '--quiet', `${base}^{commit}`)) {
    console.log(`main is not known here, so every test with ${id}_ counts as new.`);
    return new Set();
  }
  console.log(`Compared with main at ${base.slice(0, 8)}.`);
  const names = javaMethods([base]).map(({name}) => name);
  if (git('grep', '-l', `${id}_`, base, '--', `${E2E}/tests/*.ts`)) {
    // Playwright has to list them: titles are also made in loops and helpers.
    const copy = join(folder, 'main');
    git('clone', '-q', '--shared', '--no-checkout', '.', copy);
    git('-C', copy, '-c', 'core.hooksPath=/dev/null', 'checkout', '-q', '--detach', base);
    symlinkSync(join(process.cwd(), E2E, 'node_modules'), join(copy, E2E, 'node_modules'));
    names.push(...listBrowserTests(copy).map(({name}) => name));
  }
  return new Set(names);
}

// The table of the story

function declarations(file) {
  const text = existsSync(file) ? readFileSync(file, 'utf8') : '';
  const section = text.split(/^## /m).find((part) => part.split('\n')[0].trim() === HEADING) ?? '';
  const rows = section.split('\n').filter((line) => line.startsWith('|')).slice(2);
  return rows.map((row) => {
    const [tests = '', count = '', today = '', why = ''] = row.split(/(?<!\\)\|/).slice(1).map((cell) => cell.trim().replaceAll('\\|', '|'));
    const part = /^`(.+)`$/.exec(tests)?.[1];
    if (!part || !/^[1-9]\d*$/.test(count) || !NOT_FAILED.includes(today) || !/\w{3}/.test(why) || why.startsWith('<')) {
      throw new Refused(`This row of ${file} needs \`a part of the name\`, a number, "${NOT_FAILED.join('", "')}", and a reason:\n  ${row}`);
    }
    return {part, count: Number(count), today, why, row};
  });
}

function check(folder) {
  // On another computer the packages of the page can be missing, and a test that starts ESLint would fail for that reason.
  const {setup} = JSON.parse(readFileSync('harness.json', 'utf8')).commands;
  if (run('sh', ['-c', setup], {stdio: 'inherit'}).status !== 0) throw new Refused('`setup` of harness.json failed.');

  const started = Date.now() - 1000;
  // Without HARNESS_FIRST_FAILURE, so that nothing stops at the first failure. The exit code says nothing about each test.
  const {HARNESS_FIRST_FAILURE: _, ...env} = process.env;
  run('bash', ['.claude/scripts/story-tests.sh', id], {stdio: 'inherit', env: {...env, STORY_RESULTS: folder}});

  console.log(`\n== The new tests of ${id}, before its code`);
  const hasBrowserTests = git('grep', '-l', `${id}_`, '--', `${E2E}/tests/*.ts`) !== '';
  const listed = [...javaMethods([]), ...(hasBrowserTests ? listBrowserTests('.') : [])];
  const reports = readdirSync(folder).map((file) => JSON.parse(readFileSync(join(folder, file), 'utf8')));
  const ran = [...javaResults(started), ...reports.flatMap(browserTests)];
  // The list decides which tests there are. A test with parameters stands in it once, and each of its cases counts.
  const all = listed.flatMap((test) => {
    const cases = ran.filter(({line}) => line === test.line || (line.startsWith(test.line) && /^[([{]/.test(line.slice(test.line.length))));
    return cases.length ? cases : [{...test, result: 'did not run'}];
  });
  const onMain = namesOnMain(folder);
  const tests = all.filter(({name}) => !onMain.has(name));
  const file = `prueba/especificacion/stories/${id}.md`;
  const problems = [];
  for (const {part, count, today, why, row} of declarations(file)) {
    const named = tests.filter(({line}) => line.includes(part));
    const covered = named.filter(({result}) => result === today);
    if (covered.length !== count) {
      const now = named.map(({result, line}) => `\n    ${result}: ${line}`).join('') || '\n    no new test has this name';
      problems.push(`This row says ${count}, and it is ${covered.length}:\n  ${row}${now}`);
    }
    covered.forEach((test) => { test.declared = why; });
  }

  const show = (title, some, more) => {
    if (some.length) console.log(`\n${title}: ${some.length}`);
    for (const test of some) console.log(`  ${test.result}: ${test.line}${more(test) ? `\n      ${more(test)}` : ''}`);
  };
  const failed = tests.filter(({result}) => result === 'failed');
  const declared = tests.filter((test) => test.declared);
  const open = tests.filter((test) => test.result !== 'failed' && !test.declared);
  show('Not new, main has a test with this name. They count neither way', all.filter(({name}) => onMain.has(name)), () => '');
  show('Failed, as they should', failed, ({why}) => why);
  show(`Declared in ${basename(file)}, NOT proven`, declared, (test) => test.declared);
  show('NOT PROVEN and not declared', open, ({why}) => why);

  if (!tests.length) throw new Refused(`No new test has ${id}_ in its name.`);
  if (open.length && !ran.length) problems.push('No test ran at all. Look above for the reason: the code does not compile, or the application did not start.');
  if (open.length) {
    // One row for the cases of a Java method: `Class.method(`.
    const rows = {};
    for (const {line, result} of open) {
      const part = (/^\w+\.\w+\(/.exec(line)?.[0] ?? line).replaceAll('|', '\\|');
      (rows[part + result] ??= {part, result, count: 0}).count += 1;
    }
    problems.push(`${open.length} of ${tests.length} new tests did not fail. Correct them, or the story declares them in ${file}:\n\n`
      + `## ${HEADING}\n\n| Tests | How many | Today | Why |\n|---|---|---|---|\n`
      + Object.values(rows).map(({part, result, count}) => `| \`${part}\` | ${count} | ${result} | <why> |`).join('\n'));
  }
  if (problems.length) throw new Refused(problems.join('\n\n'));
  console.log(`\n== PROVEN: ${failed.length} of ${tests.length} new tests failed. Declared and not proven: ${declared.length}`);
}

const folder = mkdtempSync(join(tmpdir(), 'first-failure-'));
let proven = false;
try {
  if (!/^[A-Z]+[0-9]+$/.test(id)) throw new Refused('HARNESS_STORY has to be the ID of a story.');
  process.chdir(git('rev-parse', '--show-toplevel'));
  check(folder);
  proven = true;
} catch (error) {
  console.log(`\n== REFUSED, there is no proof. ${error instanceof Refused ? error.message : `The tests cannot be judged:\n${error.stack}`}`);
} finally {
  rmSync(folder, {recursive: true, force: true});
}
process.exitCode = proven ? 1 : 0;
