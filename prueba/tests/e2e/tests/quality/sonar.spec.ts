import {existsSync, readdirSync, readFileSync, statSync} from 'node:fs';
import {join, relative, resolve} from 'node:path';
import {expect, test} from '@playwright/test';
import {execute} from '../checkout';
import {filesInGit} from '../terraform/repository';
import {filesOfPageTests, PAGE_TESTS} from './project';

/*
 * What Sonar found and S44 and S46 corrected does not come back. It only reads files, and starts nothing but ESLint. Each check is also proven with
 * a wrong example: one that finds nothing in it would prove nothing about the right files.
 */
const ROOT = resolve(__dirname, '../../../../..');
const TESTS = 'prueba/tests/e2e/tests';
const FRONTEND = 'prueba/src/frontend';
const SPECIFICATION = 'prueba/especificacion/';
/** This file: its examples are wrong on purpose. */
const EXAMPLES = relative(ROOT, __filename);

const read = (file: string): string => readFileSync(join(ROOT, file), 'utf8');

/** Every `.ts` file of the browser tests, of the page and of its unit tests, also one that is not in Git yet. */
function typeScript(): string[] {
  const files = [TESTS, `${FRONTEND}/src`].flatMap((folder) => readdirSync(join(ROOT, folder), {recursive: true, encoding: 'utf8'})
    .map((name) => `${folder}/${name}`));
  return [...files, ...filesOfPageTests(ROOT)].filter((name) => name.endsWith('.ts'));
}

/** `file:line` of each place, with the line where it starts. */
function places(files: Record<string, string>, pattern: RegExp): string[] {
  return Object.entries(files).flatMap(([file, text]) =>
    [...text.matchAll(pattern)].map(({index}) => `${file}:${text.slice(0, index).split('\n').length}`));
}

const textsOf = (files: string[]): Record<string, string> => Object.fromEntries(files.map((file) => [file, read(file)]));

/** Brackets with nothing or only a comment between them, also when the call goes on in the next line. */
const SORT_WITHOUT_ORDER = /\.\s*(?:sort|toSorted)\s*\((?:\s|\/\*.*?\*\/|\/\/.*\n)*\)/g;
/** `$eval` of Playwright, `evaluate`, `waitForFunction` and `exposeFunction` get a function and not a text, so they are right. */
const CODE_FROM_TEXT = /\bnew\s+Function\b|(?<![\w$])(?:Function|eval)\s*\(/g;

test('S44_AC1 every sort of the tests and the page says how it compares, and one that does not is found with its file and line', () => {
  const wrong = {
    'sort.ts': 'const names = [\'b\', \'a\'];\nnames.sort();\n',
    'sorted.ts': 'const names = [\'b\', \'a\'].toSorted();\n',
    'next-line.ts': 'const names = [\'b\', \'a\']\n  .map(String)\n  .sort(\n  );\n',
    'perhaps.ts': '\n\nconst names = tags?.sort() ?? [];\n',
    'comment.ts': 'names.sort(/* by name */);\n',
  };
  expect(places(wrong, SORT_WITHOUT_ORDER)).toEqual(['sort.ts:2', 'sorted.ts:1', 'next-line.ts:3', 'perhaps.ts:3', 'comment.ts:1']);
  const right = {'right.ts': 'names.sort((one, other) => other - one);\nnames.toSorted(byName);\nnames.sort(\n  byName,\n);\nsort();\n'};
  expect(places(right, SORT_WITHOUT_ORDER)).toEqual([]);

  // Sonar does not ask for it in the files *.spec.ts.
  const files = typeScript().filter((file) => !file.endsWith('.spec.ts'));
  expect(files).toEqual(expect.arrayContaining([
    `${TESTS}/login/login.ts`, `${FRONTEND}/src/app/shared/narrow.ts`, `${PAGE_TESTS}/test-setup.ts`, `${PAGE_TESTS}/testing/in-sight.ts`,
  ]));
  expect(places(textsOf(files), SORT_WITHOUT_ORDER)).toEqual([]);
});

test('S44_AC2 the search for the password makes its file with mktemp, and names no file in /tmp', () => {
  const text = read(`${TESTS}/backend-user.ts`);
  expect(/\bmktemp\b/.test(text), 'mktemp in backend-user.ts').toBe(true);
  expect(places({'backend-user.ts': text}, /\/tmp\//g)).toEqual([]);
});

/** The instructions of a Dockerfile, each in one line and without comments. */
function instructions(dockerfile: string): string[] {
  return dockerfile.replace(/^\s*#.*\n/gm, '').replace(/\\\n/g, ' ').split('\n').map((line) => line.trim().replace(/\s+/g, ' ')).filter(Boolean);
}

/** What is wrong in how the image of `extras/infra/check.sh` gets the folders that have files of Terraform. */
function copyProblems(dockerfile: string, folders: string[]): string[] {
  const copies = instructions(dockerfile).filter((line) => /^(COPY|ADD) /i.test(line))
    .map((line) => ({line, words: line.split(' ').slice(1).filter((word) => !word.startsWith('--')).map((word) => word.replace(/(?<=.)\/$/, ''))}));
  return [
    ...copies.filter(({words}) => words.slice(0, -1).some((source) => /^(\.|\/|\.?\/?\*+)$/.test(source))).map(({line}) => `takes everything: ${line}`),
    ...folders.filter((folder) => !copies.some(({words}) => words.length === 2 && words.every((word) => word.replace(/^\.\//, '') === folder)))
      .map((folder) => `not copied: ${folder}`),
  ];
}

test('S44_AC3 the image that checks extras/infra/ copies each folder with Terraform by its name, and not everything', () => {
  const versions = 'FROM terraform\nCOPY aks/versions.tf aks/.terraform.lock.hcl aks/\n';
  const three = `${versions}COPY bootstrap bootstrap\nCOPY container-apps/ container-apps/\n# The last one.\nCOPY aks \\\n  aks\n`;
  expect(copyProblems(three, ['bootstrap', 'container-apps', 'aks'])).toEqual([]);
  expect(copyProblems(three, ['bootstrap', 'container-apps', 'aks', 'network'])).toEqual(['not copied: network']);
  expect(copyProblems(versions, ['aks']), 'only its versions').toEqual(['not copied: aks']);
  expect(copyProblems('FROM terraform\n# COPY aks aks\n', ['aks'])).toEqual(['not copied: aks']);
  for (const everything of ['COPY . .', 'COPY ./ /infra/', 'COPY --chown=1000 . .', 'ADD . .', 'COPY * ./']) {
    expect(copyProblems(`${three}${everything}\n`, ['aks']), everything).toEqual([`takes everything: ${everything}`]);
  }

  const files = readdirSync(join(ROOT, 'extras/infra'), {recursive: true, encoding: 'utf8'});
  const folders = [...new Set(files.filter((file) => /^[^/.]+\/.*\.tf$/.test(file) && !file.includes('/.terraform/')).map((file) => file.split('/')[0]))];
  expect(folders).toEqual(expect.arrayContaining(['bootstrap', 'container-apps', 'aks']));
  expect(copyProblems(read('extras/infra/Dockerfile'), folders)).toEqual([]);
});

/** The user that the last stage of a Dockerfile names, and nothing if it only gets the one of its base image. */
function userOf(dockerfile: string): string | undefined {
  const all = instructions(dockerfile);
  const last = all.slice(all.findLastIndex((line) => /^FROM /i.test(line)));
  return last.findLast((line) => /^USER /i.test(line))?.split(' ')[1];
}

test('S44_AC3 the image of Keycloak names its user, which is 1000', () => {
  expect(userOf('FROM a AS build\nUSER 1000\nFROM a\nENTRYPOINT ["b"]\n'), 'only in another stage').toBeUndefined();
  expect(userOf('FROM a\n# USER 1000\n'), 'only in a comment').toBeUndefined();
  expect(userOf('FROM a\nUSER 1000\nUSER root\n'), 'and then another one').toBe('root');
  expect(userOf('FROM a\nUSER root\nWORKDIR /b\nUSER 1000\n')).toBe('1000');

  expect(userOf(read('prueba/src/keycloak/Dockerfile'))).toBe('1000');
});

/** The conditions of a script with `[` or `test` in the place of `[[`, with their lines. */
function oldConditions(script: string): string[] {
  const start = String.raw`(?:^|[;|&(){}!\x60]|\b(?:if|elif|then|else|while|until|do)\b)[^\S\n]*`;
  return places({line: script.replace(/^[^\S\n]*#.*$/gm, '')}, new RegExp(String.raw`(?<=${start})(?:\[|test)(?=\s)`, 'gm'));
}

/** The lines of a function that use its first parameter, except the one that gives it a name. */
function unnamedParameter(script: string, name: string): string[] {
  const body = new RegExp(String.raw`^${name}\(\) \{\n([\s\S]*?)^\}`, 'm').exec(script)?.[1];
  if (body === undefined) {
    return [`there is no function ${name}`];
  }
  const lines = body.split('\n').map((line) => line.trim()).filter((line) => line !== '' && !line.startsWith('#'));
  const named = lines.filter((line) => /^local \w+="?\$\{?1\}?"?$/.test(line));
  return [
    ...(named.length === 1 ? [] : [`${named.length} names for $1`]),
    ...lines.filter((line) => !named.includes(line) && /\$(?:1|\{1\b)/.test(line)),
  ];
}

test('S44_AC4 run.sh has [[ for every condition, and one with [ or test is found with its line', () => {
  const wrong = `[ $# -le 1 ] || usage
if [ -n "$a" ]; then b; fi
if [[ -n $a ]] && [ -z "$b" ]; then c; fi
if ! [ -f "$a" ]; then
  while test -f "$a"; do b; done
fi
case $a in b) [ -f "$b" ] ;; esac

# An empty line before a comment keeps its number.
[ -f "$a" ]
`;
  expect(oldConditions(wrong)).toEqual([1, 2, 3, 4, 5, 7, 10].map((line) => `line:${line}`));
  const right = `# [ -f "$a" ] is not used here
[[ $# -le 1 ]] || usage
if ! grep -q '^[a-z]=' "$a" || [[ -z $b ]]; then
  echo "Usage: ./run.sh [stop|reset]" >&2
  c=\${a[0]} # a test of a list
fi
`;
  expect(oldConditions(right)).toEqual([]);

  expect(oldConditions(read('run.sh'))).toEqual([]);
});

test('S44_AC4 password_of of run.sh gives its parameter a name and uses only that', () => {
  const example = (...lines: string[]) => `a() {\n  b "$1"\n}\n\npassword_of() {\n${lines.map((line) => `  ${line}\n`).join('')}}\n`;
  expect(unnamedParameter(example('local variable=$1', 'sed -n "s/^$variable=//p" "$passwords"'), 'password_of')).toEqual([]);
  expect(unnamedParameter(example('sed -n "s/^$1=//p" "$passwords"'), 'password_of')).toEqual(['0 names for $1', 'sed -n "s/^$1=//p" "$passwords"']);
  expect(unnamedParameter(example('local variable=$1', 'echo "${1}"'), 'password_of')).toEqual(['echo "${1}"']);

  expect(unnamedParameter(read('run.sh'), 'password_of')).toEqual([]);
});

test('S44_AC5 the page reads numbers with Number.parseFloat', () => {
  const pattern = /(?<!\bNumber\.)\bparseFloat\s*\(/g;
  expect(places({'wrong.ts': '\nconst size = parseFloat(text) || Number.parseFloat(text);\n'}, pattern)).toEqual(['wrong.ts:2']);

  const texts = textsOf(['in-sight', 'narrow'].map((name) => `${FRONTEND}/src/app/shared/${name}.ts`));
  expect(places(texts, pattern)).toEqual([]);
  for (const [file, text] of Object.entries(texts)) {
    expect(text.includes('Number.parseFloat('), `Number.parseFloat in ${file}`).toBe(true);
  }
});

test('S44_AC5 no condition inside another chooses the cell of the grid', async () => {
  const folder = join(ROOT, FRONTEND);
  // Without the update check of npx: the version is the one of package-lock.json, which verify.sh installs first.
  const lint = (args: string[], input?: string) =>
    execute(join(folder, 'node_modules/.bin/eslint'), ['--no-color', '--rule', 'no-nested-ternary: error', ...args], {cwd: folder, input});
  expect(existsSync(join(folder, 'node_modules/.bin/eslint')), 'npm ci in prueba/src/frontend').toBe(true);
  const nested = 'export function kindOf(value: number): string {\n  return value > 1 ? \'many\' : value === 1 ? \'one\' : \'none\';\n}\n';
  const wrong = await lint(['--stdin', '--stdin-filename', 'src/app/shared/nested.ts'], nested);
  expect(wrong.output).toMatch(/^\s+2:\d+\s+error\s.*\sno-nested-ternary\s*$/m);
  expect(wrong.code).toBe(1);

  const {code, output} = await lint(['src/app/shared/data-grid/data-grid.ts']);
  expect(code, output).toBe(0);
});

test('S44_AC5 the measure of the page fills no list that it never reads, and writes a choice of two digits as [01]', () => {
  const text = read(`${TESTS}/interface/measure.ts`);
  expect(places({'measure.ts': text}, /viewportClips|\(0\|1\)/g)).toEqual([]);
  // The check of what only a screen reader gets is still there.
  expect(text.includes('[01]px'), '[01]px in measure.ts').toBe(true);
});

test('S44_AC6 no file of Git hides a finding from Sonar, except the documents that speak about it', async () => {
  const comment = /NOSONAR/gi;
  expect(places({'wrong.ts': 'const a = 1;\nconst b = eval(text); // NOSONAR\n'}, comment)).toEqual(['wrong.ts:2']);

  // Without the link to the packages of the page, which leads to a folder and has no text of ours.
  const files = (await filesInGit(ROOT)).filter((file) => statSync(join(ROOT, file), {throwIfNoEntry: false})?.isFile());
  expect(files).toEqual(expect.arrayContaining(['run.sh', `${SPECIFICATION}stories/S44.md`]));
  const looked = files.filter((file) => file !== EXAMPLES && !file.startsWith(SPECIFICATION));
  expect(places(textsOf(looked), comment)).toEqual([]);
});

test('S44_AC9 no test and no file of the page makes code from a text, and one that does is found with its file and line', () => {
  const wrong = {
    'new.spec.ts': 'const text = \'1\';\nconst one = new Function(`return ${text}`);\n',
    'call.ts': 'const one = Function(\'return 1\');\n',
    'eval.ts': '\n\nconst one = eval(\'1\');\n',
    'window.ts': 'window.eval(\'1\');\n',
  };
  expect(places(wrong, CODE_FROM_TEXT)).toEqual(['new.spec.ts:2', 'call.ts:1', 'eval.ts:3', 'window.ts:1']);
  const right = 'await page.evaluate(() => 1);\nawait page.waitForFunction(() => true);\nawait page.exposeFunction(\'a\', b);\nawait page.$eval(\'a\', b);\n';
  expect(places({'right.ts': right}, CODE_FROM_TEXT)).toEqual([]);

  const files = typeScript().filter((file) => file !== EXAMPLES);
  expect(files).toEqual(expect.arrayContaining([`${TESTS}/ci/workflows.ts`, `${TESTS}/ci/workflows.spec.ts`, `${FRONTEND}/src/app/shared/narrow.ts`]));
  expect(places(textsOf(files), CODE_FROM_TEXT)).toEqual([]);
});

test('S46_AC2 the browser tests and the page read numbers with Number.parseFloat, and one without Number. is found with its file and line', () => {
  const pattern = /(?<!\bNumber\.)\bparseFloat\b/g;
  const wrong = {
    'call.ts': '\nconst size = parseFloat(text) || Number.parseFloat(text);\n',
    'map.ts': 'const sizes = [\n  top, bottom,\n].map(parseFloat);\n',
    'window.ts': 'const size = window.parseFloat(text);\n',
  };
  expect(places(wrong, pattern)).toEqual(['call.ts:2', 'map.ts:3', 'window.ts:1']);
  const right = 'const sizes = [top, bottom].map(Number.parseFloat);\nconst size = Number.parseFloat(text);\n';
  expect(places({'right.ts': right}, pattern)).toEqual([]);

  // Sonar does not ask for it in the files *.spec.ts.
  const files = typeScript().filter((file) => !file.endsWith('.spec.ts'));
  expect(files).toEqual(expect.arrayContaining(
    [...['theme', 'pictures', 'focus'].map((name) => `${TESTS}/interface/${name}.ts`), `${FRONTEND}/src/app/shared/narrow.ts`]));
  expect(places(textsOf(files), pattern)).toEqual([]);
});

type ShellFunction = {name: string; line: number; body: string};

/** Each function of a script, with the line where it starts and its text up to the closing bracket. */
function functionsOf(script: string): ShellFunction[] {
  return [...script.matchAll(/^(\w+)\(\) *\{(.*\}$|[\s\S]*?^\})/gm)]
    .map(({1: name, 2: body, index}) => ({name, body, line: script.slice(0, index).split('\n').length}));
}

/** The `local` at the start of a function that only gives names to arguments. */
const NAMES = {
  // Only with quotes: the shell of the Terraform image is not Bash, and can divide a value with a space.
  sh: /^\s*local(?: +\w+="\$[1-9]")+ *(?=[;\n])/,
  bash: /^\s*local(?: +\w+="?\$[1-9]"?)+ *(?=[;\n])/,
};

/** `file:line function $N` for each use of an argument that is not in such a `local`. */
function argumentsWithoutName(file: string, script: string, names: RegExp): string[] {
  return functionsOf(script).flatMap(({name, line, body}) => {
    // The new lines stay, so that each use keeps its line.
    const uses = body.replace(names, (found) => found.replace(/[^\n]/g, '')).replace(/^[^\S\n]*#.*$/gm, '');
    return [...uses.matchAll(/\$\{?([1-9])/g)]
      .map(({1: number, index}) => `${file}:${line + uses.slice(0, index).split('\n').length - 1} ${name} $${number}`);
  });
}

test('S46_AC2 the functions of steps.sh and aks-steps.sh give each argument a name, and one that does not is found with its file and line', () => {
  const wrong = `fail() { echo "$*"; exit 1; }
one() { echo "$1" | b; }

two() { # resource, step
  a "\${2}"
  # $1 is only named here
  if "$2"; then b "$1"; fi
}
late() {
  a
  local name="$1"
}
again() { local name="$1"; a "$name" "$1"; }
open() { local name=$1; a "$name"; }
case "$1" in b) one c ;; esac
`;
  expect(argumentsWithoutName('wrong.sh', wrong, NAMES.sh)).toEqual([
    'wrong.sh:2 one $1', 'wrong.sh:5 two $2', 'wrong.sh:7 two $2', 'wrong.sh:7 two $1', 'wrong.sh:11 late $1', 'wrong.sh:13 again $1',
    'wrong.sh:14 open $1',
  ]);
  // Outside a function `$1` is the case, and that is right.
  const right = `same() { local is="$1" wanted="$2" why="$3"; [ "$is" = "$wanted" ] || fail "$why"; }
refused() {
  local resource="$1" step="$2"
  if "$step"; then fail "$resource"; fi
}
case "$1" in b) same c d e ;; esac
echo "CASE PASSED: $1"
`;
  expect(argumentsWithoutName('right.sh', right, NAMES.sh)).toEqual([]);

  const scripts = ['steps.sh', 'aks-steps.sh'].map((file) => ({file, text: read(`${TESTS}/terraform/${file}`)}));
  for (const {file, text} of scripts) {
    expect(functionsOf(text).map(({name}) => name), file).toEqual(expect.arrayContaining(['fail', 'same']));
  }
  expect(scripts.flatMap(({file, text}) => argumentsWithoutName(file, text, NAMES.sh))).toEqual([]);
});

const STORY_TESTS = '.claude/scripts/story-tests.sh';
const HISTORY = '.claude/skills/new-migration/history.sh';
const BROWSER_TEST = '.claude/skills/steady-browser-test/browser-test.sh';
const LOAD = '.claude/skills/fast-queries/load.sh';
/** Two conditions of story-tests.sh that nobody asked to change: Sonar does not name the first, and the second came after its list. */
const NOT_ASKED = ['if [ ${#free[@]} -gt 0 ]; then', 'if [ -n "${STORY_RESULTS:-}" ]; then'];

/** The lines of a script with `[` or `test` in the place of `[[`. */
function linesWithOldConditions(script: string): string[] {
  const lines = script.split('\n');
  return oldConditions(script).map((place) => lines[Number(place.split(':')[1]) - 1].trim());
}

test('S46_AC3 history.sh, browser-test.sh and story-tests.sh have [[ for each condition, except two that nobody asked to change', () => {
  expect(linesWithOldConditions('a=1\n  [ -n "$a" ] || b\nif [ -z "$a" ] && [ -f c ]; then d; fi\n[[ -n $a ]] || b\n'))
    .toEqual(['[ -n "$a" ] || b', 'if [ -z "$a" ] && [ -f c ]; then d; fi', 'if [ -z "$a" ] && [ -f c ]; then d; fi']);

  const found = [HISTORY, BROWSER_TEST, STORY_TESTS].flatMap((file) => linesWithOldConditions(read(file)).map((line) => ({file, line})));
  expect(found.filter(({file, line}) => file !== STORY_TESTS || !NOT_ASKED.includes(line))).toEqual([]);
});

test('S46_AC3 service and load of load.sh give each argument a name, and use only that', () => {
  expect(argumentsWithoutName('wrong.sh', 'load() {\n  a "$1" \\\n    "$3"\n}\n', NAMES.bash)).toEqual(['wrong.sh:2 load $1', 'wrong.sh:3 load $3']);
  expect(argumentsWithoutName('right.sh', 'load() {\n  local kind=$1 time=$2\n  a "$kind" "$time"\n}\n', NAMES.bash)).toEqual([]);

  const script = read(LOAD);
  expect(functionsOf(script).map(({name}) => name)).toEqual(expect.arrayContaining(['service', 'load']));
  expect(argumentsWithoutName(LOAD, script, NAMES.bash)).toEqual([]);
});

/** Each `case` that is in one line. */
const shortCases = (script: string): string[] => script.match(/\bcase .* in .* esac\b/g) ?? [];
/** `*)` after `in` or `;;`. In `*[!0-9]*)` it is only the end of another pattern. */
const hasDefault = (text: string): boolean => /(?: in|;;) \*\)/.test(text);

test('S46_AC3 the case of browser-test.sh and the one of load.sh say what happens with every other value', () => {
  expect(hasDefault('case $1 in \'\' | *[!0-9]* | 0) usage ;; esac')).toBe(false);
  expect(hasDefault('case "$a" in *[!0-9]*) exit 2 ;; esac')).toBe(false);
  expect(hasDefault('case $1 in 0) usage ;; *) ;; esac')).toBe(true);

  const cases = [BROWSER_TEST, LOAD].map((file) => ({file, all: shortCases(read(file))}));
  expect(cases.map(({all}) => all.length), 'how many each of the two has in one line').toEqual([1, 1]);
  expect(cases.flatMap(({all}) => all).filter((text) => !hasDefault(text))).toEqual([]);
});
