import {expect, test} from '@playwright/test';
import {evaluate} from './workflows';

/*
 * What an expression of a workflow means, for the tests that run without GitHub. Each value was worked out from the rules of GitHub, and not
 * taken from the code. What the tests cannot judge must be an error: a wrong value would let a wrong workflow pass.
 */
const GITHUB = {
  ref: 'refs/heads/main', ref_name: 'main', head_ref: '', sha: 'abc', event_name: 'push', run_number: 7, 'made-up': 'dash',
  event: {number: 12, repository: {private: false, 'default-branch': 'main'}, pull_request: {draft: true}},
};
const CONTEXTS = {runner: {temp: '/temp', os: 'Linux'}, steps: {join: {outputs: {api: 'sha256:1', 'web-2': 'sha256:2'}}}};

function answerTo(expression: string): {value?: string; error?: string} {
  try {
    return {value: evaluate(`\${{ ${expression} }}`, GITHUB, CONTEXTS)};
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
    ['github.nothing', ''], ['github.nothing.below.it', ''], ['steps.other.outputs.api', ''], ['github.ref.length', ''], ['github.constructor', ''],
    [`github.nothing == ''`, 'true'], [`github.nothing || 'b'`, 'b'],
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
    [`format('{0}:{1}', github.ref, github.sha)`, 'refs/heads/main:abc'], [`format('{1}{0}{1}', 'a', 'b')`, 'bab'], [`format('a')`, 'a'],
    [`format('{0}', github.event.number)`, '12'], [`format('{0}', format('<{0}>', 'a' && 'b'))`, '<b>'],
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
  expect(evaluate('no expression, eval(1)', GITHUB)).toBe('no expression, eval(1)');
});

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
  // GitHub makes numbers of them, and JavaScript does not.
  'a comparison of two kinds of values': [
    [`true == 'true'`, '=='], [`github.event.repository.private == ''`, '=='], [`github.event.number != '12'`, '!='], [`!'a' == 'a'`, '=='],
    ['github.nothing == false', '=='],
  ],
  // For GitHub they are equal.
  'a comparison of two texts that differ only in their capitals': [
    [`'Main' == 'main'`, '=='], [`github.ref != 'refs/heads/MAIN'`, '!='],
  ],
};

for (const [kind, all] of Object.entries(UNKNOWN)) {
  test(`S44_AC9 an expression that the tests cannot judge is an error that names it: ${kind}`, () => {
    for (const [expression, named] of all) {
      const {value, error = `no error, but the value "${value}"`} = answerTo(expression);
      // The expression is the end of the message. The name must also be before it, because in the expression it is in any case.
      expect.soft(error.endsWith(`: ${expression}`), `${expression}\n${error}`).toBe(true);
      expect.soft(error.slice(0, error.length - expression.length), expression).toContain(named);
    }
  });
}
