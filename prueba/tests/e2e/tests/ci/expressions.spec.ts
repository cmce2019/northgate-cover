import {expect, test} from '@playwright/test';
import {evaluate} from './workflows';

/*
 * What an expression of a workflow means, for the tests that run without GitHub. Each value was worked out from the rules of GitHub, and not
 * taken from the code. What the tests cannot judge must be an error: a wrong value would let a wrong workflow pass.
 */
const GITHUB = {
  ref: 'refs/heads/main', ref_name: 'main', head_ref: '', sha: 'abc', event_name: 'push', run_number: 7, 'made-up': 'dash',
  event: {number: 12, repository: {private: false, 'default-branch': 'main'}, pull_request: {draft: true}, commits: [{id: 'a'}], milestone: null, note: 'v{1}'},
};
const CONTEXTS = {runner: {temp: '/temp', os: 'Linux'}, steps: {join: {outputs: {api: 'sha256:1', 'web-2': 'sha256:2'}}}};

function answerTo(expression: string, contexts: Record<string, unknown> = CONTEXTS): {value?: string; error?: string} {
  try {
    return {value: evaluate(`\${{ ${expression} }}`, GITHUB, contexts)};
  } catch (error) {
    return {error: (error as Error).message};
  }
}

/** By the row of "The expressions of the workflow" in the story. */
const VALUES: Record<string, [expression: string, value: string][]> = {
  'texts, true and false': [
    [`'text'`, 'text'], [`''`, ''], [`'it''s'`, `it's`], [`''''`, `'`], [`'a && b || !(c) == 1'`, 'a && b || !(c) == 1'], ['true', 'true'], ['false', 'false'],
  ],
  'names, also with a digit, _ and -, and empty when one of them is missing': [
    ['github.event.repository.private', 'false'], ['steps.join.outputs.api', 'sha256:1'], ['steps.join.outputs.web-2', 'sha256:2'],
    ['github.event.repository.default-branch', 'main'], ['github.made-up', 'dash'], ['github.run_number', '7'], ['runner.temp', '/temp'],
    ['github.event.nothing', ''], ['github.event.nothing.below.it', ''], ['steps.other.outputs.api', ''], ['github.ref.length', ''],
    ['github.event.constructor', ''], [`github.event.nothing || 'b'`, 'b'],
    ['github.event.milestone', ''], [`github.event.milestone == ''`, 'true'], [`github.event.nothing == ''`, 'true'],
    [`'' != github.event.nothing`, 'false'], ['github.event.nothing == steps.other.outputs.api', 'true'],
    ['github.event.nothing != github.event.other', 'false'], [`github.head_ref == github.event.nothing`, 'true'],
  ],
  '! and the comparisons': [
    ['!true', 'false'], ['!false', 'true'], ['!!true', 'true'], [`!''`, 'true'], [`!'false'`, 'false'], ['!github.event.repository.private', 'true'],
    [`'a' == 'a'`, 'true'], [`'a' == 'b'`, 'false'], [`'a' != 'b'`, 'true'], [`'a' != 'a'`, 'false'], ['true == false', 'false'], ['true != false', 'true'],
    [`github.ref=='refs/heads/main'`, 'true'],
  ],
  '&& and || give one of their two values': [
    [`'a' && 'b'`, 'b'], [`'' && 'b'`, ''], [`false && 'b'`, 'false'], [`'a' || 'b'`, 'a'], [`'' || 'b'`, 'b'], [`false || ''`, ''],
    [`github.event.pull_request && 'a' || 'b'`, 'a'], [`github.event.issue && 'a' || 'b'`, 'b'],
  ],
  'the order: brackets, !, comparisons, &&, ||': [
    [`'a' || 'b' && 'c'`, 'a'], [`('a' || 'b') && 'c'`, 'c'], [`'' && 'a' || 'b'`, 'b'], [`'' && ('a' || 'b')`, ''],
    ['!true || true', 'true'], ['!(true || true)', 'false'], ['!false == true', 'true'], ['!(false == true)', 'true'], ['!true == true', 'false'],
    [`'x' == 'x' && 'y'`, 'y'], [`'y' && 'x' == 'x'`, 'true'], [`false || 'x' != 'x'`, 'false'], [`(('a'))`, 'a'], ['true == true == false', 'false'],
  ],
  'format and startsWith': [
    [`format('{0}:{1}', github.ref, github.sha)`, 'refs/heads/main:abc'], [`format('{1}{0}{1}', 'a', 'b')`, 'bab'],
    [`format('{0}', github.event.number)`, '12'], [`format('{0}', format('<{0}>', 'a' && 'b'))`, '<b>'],
    [`format('<{0}>', github.event.nothing)`, '<>'], [`format('{0}', '{1}')`, '{1}'], [`format('{0}{1}', github.event.note, '{0}')`, 'v{1}{0}'],
    [`format('{0}', 'a', 'b')`, 'a'], [`format('{10}{1}', '0', '1', '2', '3', '4', '5', '6', '7', '8', '9', 'x')`, 'x1'],
    [`startsWith(github.event.nothing, 'a')`, 'false'], [`startsWith('a', github.event.nothing)`, 'true'], [`startsWith('ab', 'abc')`, 'false'],
    [`startsWith('Main', 'Ma')`, 'true'],
    [`startsWith(github.ref, 'refs/heads/')`, 'true'], [`startsWith(github.ref, 'refs/tags/')`, 'false'], [`!startsWith('ab', 'b')`, 'true'],
  ],
};

for (const [row, values] of Object.entries(VALUES)) {
  test(`S44_AC9 an expression of the workflow has its value: ${row}`, () => {
    for (const [expression, value] of values) {
      expect.soft(answerTo(expression), expression).toEqual({value});
    }
  });
}

test('S44_AC9 the expressions of a text are replaced, and the rest of it stays', () => {
  expect(evaluate(`verify-\${{ github.ref_name }}-\${{github.sha}} && 'x'`, GITHUB)).toBe(`verify-main-abc && 'x'`);
  expect(evaluate('no expression, (1)', GITHUB)).toBe('no expression, (1)');
});

/** The error has the expression at its end. The name must also be before it, because in the expression it is in any case. */
function expectRefused(expression: string, named: string, contexts?: Record<string, unknown>): void {
  const {value, error = `no error, but the value "${value}"`} = answerTo(expression, contexts);
  expect.soft(error.endsWith(`: ${expression}`), `${expression}\n${error}`).toBe(true);
  expect.soft(error.slice(0, error.length - expression.length), expression).toContain(named);
}

/** With what the error has to name, in addition to the whole expression. */
const UNKNOWN: Record<string, [expression: string, named: string][]> = {
  'another function': [
    [`contains(github.ref, 'main')`, 'contains'], [`endsWith('a', 'a')`, 'endsWith'], ['toJSON(github)', 'toJSON'], ['always()', 'always'],
    [`github.ref.startsWith('r')`, 'github.ref.startsWith'], ['process.cwd()', 'process'],
  ],
  'another context': [['secrets.TOKEN', 'secrets'], ['env.TAG', 'env'], ['nothing', 'nothing'], ['constructor.name', 'constructor']],
  'a number': [['1', '1'], ['github.event.number == 12', '12'], ['-1', '-'], [`format('{0}', 0x1f)`, '0x1f']],
  'a list': [['github.event.commits[0]', '['], [`github['ref']`, '['], ['github.event.commits.*.id', '*'], ['github.*', '*']],
  'other signs': [[`'a' < 'b'`, '<'], [`true ? 'a' : 'b'`, '?'], [`'a' + 'b'`, '+'], [`"a"`, '"'], [`'a' === 'a'`, '='], ['true & true', '&'], ['`a`', '`']],
  'what is not complete': [
    [`(true && 'a'`, 'end'], [`format('a'`, 'end'], ['true &&', 'end'], [`'a' ==`, 'end'], ['!', 'end'], [`'text`, `'`], ['', 'end'], ['()', ')'],
  ],
  'a text after the end': [[`'a' 'b'`, `'b'`], ['true false', 'false'], ['true)', ')'], [`github.ref 'b'`, `'b'`]],
  // Nothing unknown hides behind a condition, so both sides are always read.
  'what a condition would skip': [
    ['false && secrets.TOKEN', 'secrets'], ['true || contains()', 'contains'], [`true || 'a' == true`, '=='], [`'' && ('a' 'b')`, `'b'`],
  ],
  // GitHub makes numbers of them, and JavaScript does not. For GitHub a missing name is equal to '0'.
  'a comparison of two kinds of values': [
    [`true == 'true'`, '=='], [`github.event.repository.private == ''`, '=='], [`github.event.number != '12'`, '!='], [`!'a' == 'a'`, '=='],
    ['github.event.nothing == false', '=='], [`github.event.nothing == '0'`, '=='], [`'a' != github.event.nothing`, '!='],
    ['github.event.number == github.event.nothing', '=='], [`github.event.pull_request != ''`, '!='], ['github.event == github.event', '=='],
    ['github.event.milestone == github.event.pull_request', '=='],
  ],
  // For GitHub they are equal.
  'a comparison of two texts where only the capitals decide': [
    [`'Main' == 'main'`, '=='], [`github.ref != 'refs/heads/MAIN'`, '!='], [`startsWith(github.ref, 'Refs/')`, 'startsWith'],
    [`startsWith('MAIN', 'main')`, 'startsWith'],
  ],
  // GitHub finds them.
  'a name that exists only with other capitals': [
    [`Format('{0}', 'a')`, 'Format'], [`startswith('a', 'a')`, 'startswith'], ['GitHub.ref', 'GitHub.ref'], ['Steps.join.outputs.api', 'Steps.join.outputs.api'],
    ['github.Ref', 'github.Ref'], ['github.event.Number', 'github.event.Number'], ['steps.join.Outputs.api', 'steps.join.Outputs.api'],
    ['github.event.repository.PRIVATE', 'github.event.repository.PRIVATE'],
  ],
  'a format that GitHub refuses or reads in another way': [
    [`format('a')`, 'format'], [`format('{0}')`, 'format'], [`format('{1}', 'a')`, 'format'], [`format('{0}{2}', 'a', 'b')`, 'format'],
    [`format('{{', 'a')`, 'format'], [`format('}}', 'a')`, 'format'], [`format('{{0}}', 'a')`, 'format'], [`format('{0:x}', 'a')`, 'format'],
    [`format('{', 'a')`, 'format'], [`format('{0}}', 'a')`, 'format'], [`format('{}', 'a')`, 'format'], [`format('{a}', 'a')`, 'format'],
    [`format('{{0}0}', 'a')`, 'format'],
  ],
  'startsWith with one value or three': [[`startsWith('a')`, 'startsWith'], [`startsWith('a', 'a', 'a')`, 'startsWith']],
  // They are never empty in GitHub, so the test has to give them.
  'a first name of github or runner that the test does not give': [
    ['github.actor', 'github.actor'], [`github.actor == ''`, 'github.actor'], ['github.nothing.below.it', 'github.nothing.below.it'],
    ['github.constructor', 'github.constructor'], [`runner.arch || 'X64'`, 'runner.arch'], [`true || github.actor`, 'github.actor'],
  ],
  'an object or a list as a text, and a property of a list': [
    ['github', 'github'], ['github.event', 'github.event'], ['github.event.commits', 'github.event.commits'],
    [`github.event.pull_request || 'a'`, 'github.event.pull_request'], [`format('{0}', github.event)`, 'github.event'],
    [`startsWith(github.event.commits, 'a')`, 'github.event.commits'], ['github.event.commits.length', 'github.event.commits.length'],
    [`github.event.commits.id == ''`, 'github.event.commits.id'],
  ],
};

for (const [kind, all] of Object.entries(UNKNOWN)) {
  test(`S44_AC9 an expression that the tests cannot judge is an error that names it: ${kind}`, () => {
    for (const [expression, named] of all) {
      expectRefused(expression, named);
    }
  });
}

const STATES = ['success', 'failure', 'always', 'cancelled'];
/** A run in which only these of the four functions are true. */
const run = (...isTrue: string[]) => Object.fromEntries(STATES.map((name) => [name, () => isTrue.includes(name)]));

test('S44_AC9 success, failure, always and cancelled have the value that the test gives', () => {
  for (const name of STATES) {
    const others = STATES.filter((other) => other !== name);
    expect.soft(answerTo(`${name}()`, run(name)), `only ${name}`).toEqual({value: 'true'});
    expect.soft(answerTo(`${name}()`, run(...others)), `all but ${name}`).toEqual({value: 'false'});
  }
  const rows: [expression: string, isTrue: string[], value: string][] = [
    ['!failure() && always()', ['always'], 'true'], ['!failure() && always()', ['always', 'failure'], 'false'], ['!failure() && always()', [], 'false'],
    [`always( ) && github.ref == 'refs/heads/main'`, ['always'], 'true'], [`always() && github.ref == 'refs/heads/release'`, ['always'], 'false'],
    ['success() == cancelled()', [], 'true'], [`format('{0}', failure())`, ['failure'], 'true'],
  ];
  for (const [expression, isTrue, value] of rows) {
    expect.soft(answerTo(expression, run(...isTrue)), `${expression} with ${isTrue}`).toEqual({value});
  }
});

test('S44_AC9 a function of the state with a value, without brackets, with other capitals or not given, and any other given function, is an error', () => {
  const all = run('success', 'always');
  // The same contexts give a value when the call is right.
  expect(answerTo('success()', all)).toEqual({value: 'true'});
  const rows: [expression: string, named: string][] = [
    [`success('a')`, 'success'], [`failure('')`, 'failure'], ['always(true)', 'always'], ['cancelled(success())', 'cancelled'],
    [`true || success('a')`, 'success'], ['success(', 'end'], ['success', 'success'], [`success == ''`, 'success'], ['!cancelled', 'cancelled'],
    [`format('{0}', always)`, 'always'], ['success.name', 'success.name'], ['Always()', 'Always'], ['SUCCESS()', 'SUCCESS'],
  ];
  for (const [expression, named] of rows) {
    expectRefused(expression, named, all);
  }
  const hashFiles = () => 'abc';
  expectRefused('hashFiles()', 'hashFiles', {...all, hashFiles});
  expectRefused(`hashFiles('pom.xml')`, 'hashFiles', {...all, hashFiles});
  expectRefused('hashFiles', 'hashFiles', {...all, hashFiles});
  // The three others are given, or something with the same name that is no function.
  expectRefused('cancelled()', 'cancelled', {success: all.success, failure: all.failure, always: all.always});
  expectRefused('cancelled()', 'cancelled', {...all, cancelled: true});
});
