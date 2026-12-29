import {expect, test} from '@playwright/test';
import {type Result} from '../checkout';
import {git} from '../readme/readme';
import {FRONTEND, lineOf, PAGE_TESTS, Project, repeat} from './project';

const APP = `${FRONTEND}/src/app`;

test.describe.configure({timeout: 10 * 60_000});

let project: Project;
let added: string[] = [];

test.beforeAll(() => {
  project = new Project();
  project.installFrontend();
});

test.afterEach(() => {
  project.remove(...added);
  added = [];
});

test.afterAll(() => project.delete());

test('E12_AC3 a function of 61 lines fails, and one of 60 or a long test does not', async () => {
  const body = (lines: number) => `  let result = value;\n${repeat(lines - 4, (index) => `  result += ${index};\n`)}  return result;\n}\n`;
  const source = `export function allowed(value: number): number {
${body(60)}
export function tooLong(value: number): number {
${body(61)}`;
  add('shared/broken-length.ts', source);
  add('shared/long-test.spec.ts', `describe('a long test', () => {
  it('has many lines', () => {
${repeat(70, (index) => `    expect(${index}).toBe(${index});\n`)}  });
});
`);
  const result = await project.verify('frontend');
  expect(problems(result, 'shared/broken-length.ts'), result.output).toEqual([
    {line: lineOf(source, 'function tooLong('), rule: 'max-lines-per-function'},
  ]);
  expect(problems(result, 'shared/long-test.spec.ts')).toEqual([]);
  expect(result.code, result.output).not.toBe(0);
});

test('E12_AC3 a complexity of 11 fails and 10 does not', async () => {
  const ifs = (times: number) => repeat(times, (index) => `  if (value === ${index}) {\n    return ${index + 1};\n  }\n`);
  const source = `export function allowed(value: number): number {
${ifs(9)}  return 0;
}

export function tooComplex(value: number): number {
${ifs(10)}  return 0;
}
`;
  add('shared/broken-complexity.ts', source);
  const result = await project.verify('frontend');
  expect(problems(result, 'shared/broken-complexity.ts'), result.output).toEqual([
    {line: lineOf(source, 'function tooComplex('), rule: 'complexity'},
  ]);
  expect(result.code, result.output).not.toBe(0);
});

test('E12_AC3 a possibly null value used without a check fails in TypeScript, also in a file that nothing uses', async () => {
  add('shared/broken-null.ts', `export function textOf(element: Element): string {
  return element.querySelector('p').innerHTML;
}
`);
  const result = await project.verify('frontend');
  expect(result.output).toMatch(/broken-null\.ts:2\b/);
  expect(result.output).toMatch(/possibly 'null'/);
  expect(result.code, result.output).not.toBe(0);
});

test('E12_AC3 a possibly null value used without a check fails in a template', async () => {
  add('shared/broken-template.ts', `import { Component, signal } from '@angular/core';

@Component({
  selector: 'app-broken-template',
  templateUrl: './broken-template.html',
})
export class BrokenTemplate {
  protected readonly name = signal<string | null>(null);
}
`);
  add('shared/broken-template.html', `<p>Name</p>
<p>{{ name().length }}</p>
`);
  const result = await project.verify('frontend');
  expect(result.output).toMatch(/broken-template\.html:2\b/);
  expect(result.output).toMatch(/possibly 'null'/);
  expect(result.code, result.output).not.toBe(0);
});

test('E12_AC3 the checks of null values are written in tsconfig.json', () => {
  const config = project.read(`${FRONTEND}/tsconfig.json`);
  expect(config).toMatch(/^\s*"strict": true/m);
  expect(config).toMatch(/^\s*"strictTemplates": true/m);
});

test('E12_AC4 S41_AC3 forbidden imports between folders fail and the others do not', async () => {
  const value = (name: string) => `export const ${name} = '${name}';\n`;
  add('features/alpha/alpha.ts', value('alpha'));
  add('features/beta/beta.ts', value('beta'));
  add('shared/label.ts', value('label'));
  add('core/session.ts', value('session'));

  const forbidden = {
    'features/alpha/static-import.ts': `import { beta } from '../beta/beta';\n\nexport const used = beta;\n`,
    'features/alpha/lazy-import.ts': `export const load = () => import('../beta/beta');\n`,
    'features/alpha/type-import.ts': `import type { beta } from '../beta/beta';\n\nexport type Used = typeof beta;\n`,
    'features/beta/export-from.ts': `export { alpha } from '../alpha/alpha';\n`,
    'shared/shared-to-core.ts': `export { session } from '../core/session';\n`,
    'shared/shared-to-feature.ts': `export { alpha } from '../features/alpha/alpha';\n`,
    'core/core-to-feature.ts': `export { alpha } from '../features/alpha/alpha';\n`,
    // S41_AC3: also from a folder of the feature.
    'features/alpha/list/deep.ts': `import { beta } from '../../beta/beta';\n\nexport const used = beta;\n`,
    // TypeScript and the Angular build accept the .js extension for a .ts file.
    'features/alpha/feature-to-feature-js.ts': `export { beta } from '../beta/beta.js';\n`,
    'shared/shared-to-core-js.ts': `export { session } from '../core/session.js';\n`,
    'shared/shared-to-feature-js.ts': `export { alpha } from '../features/alpha/alpha.js';\n`,
    'core/core-to-feature-js.ts': `export { alpha } from '../features/alpha/alpha.js';\n`,
  };
  const allowed = {
    'features/alpha/own-folder.ts': `export { alpha } from './alpha';\n`,
    'features/alpha/feature-to-shared.ts': `export { label } from '../../shared/label';\n`,
    'features/alpha/feature-to-core.ts': `export { session } from '../../core/session';\n`,
    'core/core-to-shared.ts': `export { label } from '../shared/label';\n`,
    'features/alpha/list/deep-to-shared.ts': `export { label } from '../../../shared/label';\n`,
    'features/alpha/own-folder-js.ts': `export { alpha } from './alpha.js';\n`,
  };
  for (const [file, text] of Object.entries({...forbidden, ...allowed})) {
    add(file, text);
  }
  const routes = project.read(`${APP}/app.routes.ts`);
  project.write(`${APP}/app.routes.ts`, `import { Routes } from '@angular/router';

export const routes: Routes = [
  { path: '', loadComponent: () => import('./core/layout/navigation').then((m) => m.Navigation) },
  { path: 'alpha', loadChildren: () => import('./features/alpha/routes').then((m) => m.routes) },
];
`);
  add('features/alpha/routes.ts', `import { Routes } from '@angular/router';

export const routes: Routes = [];
`);
  try {
    const result = await project.verify('frontend');
    for (const [file, text] of Object.entries(forbidden)) {
      expect.soft(problems(result, file), `${file}\n${result.output}`).toEqual([
        {line: lineOf(text, /import\('|from '/.exec(text)![0]), rule: expect.stringMatching(/no-restricted-paths$/)},
      ]);
    }
    for (const file of [...Object.keys(allowed), 'app.routes.ts', 'features/alpha/routes.ts']) {
      expect(problems(result, file), file).toEqual([]);
    }
    expect(result.code, result.output).not.toBe(0);
  } finally {
    project.write(`${APP}/app.routes.ts`, routes);
  }
});

test('S41_AC1 quotes and policies have only the folders of their table', async () => {
  const features = {quotes: ['details', 'list', 'new'], policies: ['change', 'details', 'list']};
  for (const [feature, folders] of Object.entries(features)) {
    const path = `${APP}/features/${feature}/`;
    const files = (await git('ls-files', '--full-name', '--', path)).split('\n').filter((file) => file !== '');
    // Also a folder inside another one, such as `list/table`.
    const found = new Set(files.map((file) => file.slice(path.length).split('/').slice(0, -1).join('/')).filter((folder) => folder !== ''));
    expect.soft([...found].sort(), `folders of features/${feature}/: the table in S41.md says where each file goes`).toEqual(folders);
  }
});

test('S41_AC2 a component directly in the folder of a feature fails, and one in a folder below or a file without a component does not', async () => {
  const component = (name: string) => `import { Component } from '@angular/core';

@Component({
  selector: 'app-${name}',
  template: \`<p>Alpha</p>\`,
})
export class Alpha {}
`;
  const forbidden = {
    'features/alpha/alpha-page.ts': component('alpha-page'),
    // Not only a page, and not only quotes and policies.
    'features/beta/box.ts': component('box'),
  };
  const allowed = {
    'features/alpha/list/alpha-page.ts': component('alpha-list'),
    'features/alpha/alpha-texts.ts': `export const TITLE = 'Alpha';\n`,
    'features/alpha/alpha-api.ts': `import { Injectable } from '@angular/core';\n\n@Injectable({ providedIn: 'root' })\nexport class AlphaApi {}\n`,
    'shared/alpha-label.ts': component('alpha-label'),
  };
  for (const [file, text] of Object.entries({...forbidden, ...allowed})) {
    add(file, text);
  }
  const result = await project.verify('frontend');
  for (const [file, text] of Object.entries(forbidden)) {
    expect.soft(problems(result, file), `${file}\n${result.output}`).toEqual([{line: lineOf(text, '@Component('), rule: 'no-restricted-syntax'}]);
  }
  for (const file of Object.keys(allowed)) {
    expect.soft(problems(result, file), file).toEqual([]);
  }
  const messages = result.output.replace(/\u001b\[[0-9;]*m/g, '').split('\n').filter((line) => /\sno-restricted-syntax\s*$/.test(line))
    .map((line) => line.replace(/^\s*\d+:\d+\s+error\s+|\s+no-restricted-syntax\s*$/g, ''));
  // ESLint prints a message without its final period.
  const message = 'Put the component in a folder of the feature, such as list/ or details/';
  expect.soft(messages, `only the two broken examples\n${result.output}`).toEqual([message, message]);
  expect(result.code, result.output).not.toBe(0);
});

test('S41_AC3 the two lists and their grid are loaded only when a list is opened', async () => {
  const built = await project.in(FRONTEND, 'npm', 'run', 'build', '--', '--stats-json');
  expect(built.code, built.output).toBe(0);
  type Chunk = {inputs: Record<string, unknown>; imports: {path: string; kind: string}[]};
  const chunks: Record<string, Chunk> = JSON.parse(project.read(`${FRONTEND}/dist/browser-stats.json`)).outputs;
  /** Every source file that the browser gets together with this one. */
  const loadedWith = (source: string): string[] => {
    const first = Object.keys(chunks).filter((name) => Object.keys(chunks[name].inputs).some((input) => input.endsWith(`/${source}`)));
    expect(first, `one chunk with ${source}`).toHaveLength(1);
    const loaded = new Set(first);
    for (const name of loaded) {
      chunks[name].imports.filter(({kind}) => kind === 'import-statement').forEach(({path}) => loaded.add(path));
    }
    return [...loaded].flatMap((name) => Object.keys(chunks[name]?.inputs ?? {}));
  };
  const ofTheLists = (source: string) => ['quote-list-page.ts', 'policy-search-page.ts', 'ag-grid-community']
    .filter((name) => loadedWith(source).some((input) => input.endsWith(`/${name}`) || input.includes(`/${name}/`)));
  expect(ofTheLists('quote-list-page.ts')).toEqual(['quote-list-page.ts', 'ag-grid-community']);
  expect(ofTheLists('policy-search-page.ts')).toEqual(['policy-search-page.ts', 'ag-grid-community']);
  for (const page of ['main.ts', 'quote-page.ts', 'new-quote-page.ts', 'policy-page.ts']) {
    expect.soft(ofTheLists(page), `loaded with ${page}`).toEqual([]);
  }
});

test('S42_AC1 the page of a policy has its three parts, and the steps of a change know nothing of the DOM', async () => {
  const policies = `${APP}/features/policies/`;
  const parts = ['change/change-flow.ts', 'change/policy-changes.ts', 'details/policy-page.ts'];
  const files = (await git('ls-files', '--full-name', '--', policies)).split('\n').map((file) => file.slice(policies.length));
  expect(parts.filter((part) => files.includes(part))).toEqual(parts);
  const words = ['ElementRef', 'viewChild', 'querySelector', 'afterNextRender'];
  const used = (file: string) => words.filter((word) => project.read(`${policies}${file}`).includes(word));
  expect(used('change/change-flow.ts')).toEqual([]);
  // Moving the focus is the job of the component, so the same search finds something there.
  expect(used('change/policy-changes.ts')).toContain('afterNextRender');
});

test('S42_AC2 a file with more than 300 counted lines fails everywhere, and blank lines, comments, tests and the generated client do not count', async () => {
  const lines = (count: number) => repeat(count, (index) => `export const value${index} = ${index};\n`);
  // 301 lines that count, with a blank line and a comment before the last one.
  const tooLong = `${lines(300)}\n// The last one.\nexport const last = 300;\n`;
  const forbidden = ['features/alpha/list/too-long.ts', 'shared/too-long.ts', 'core/login/too-long.ts', 'too-long.ts'];
  forbidden.forEach((file) => add(file, tooLong));
  const allowed = {
    'features/alpha/long-enough.ts': `/**\n${repeat(10, () => ' * Words.\n')} */\n${repeat(8, () => '// Words.\n')}${
      repeat(20, (index) => `${repeat(15, (row) => `export const value${index}x${row} = ${row};\n`)}\n`).trimEnd()}\n`,
    'features/alpha/long-test.spec.ts': `describe('a long test', () => {\n  it('has many lines', () => {\n${
      repeat(396, (index) => `    expect(${index}).toBe(${index});\n`)}  });\n});\n`,
  };
  Object.entries(allowed).forEach(([file, text]) => add(file, text));
  expect(project.read(`${APP}/api/schema.ts`).split('\n').length, 'the generated client is long').toBeGreaterThan(700);

  const result = await project.verify('frontend');
  for (const file of forbidden) {
    expect.soft(problems(result, file), `${file}\n${result.output}`).toEqual([{line: lineOf(tooLong, 'last = 300'), rule: 'max-lines'}]);
  }
  for (const file of [...Object.keys(allowed), 'api/schema.ts']) {
    expect.soft(problems(result, file), file).toEqual([]);
  }
  // The four examples and no file of the page.
  const reported = result.output.replace(/\u001b\[[0-9;]*m/g, '').match(/\smax-lines\s*$/gm) ?? [];
  expect.soft(reported, result.output).toHaveLength(forbidden.length);
  expect(result.code, result.output).not.toBe(0);
});

test('S42_AC2 no file of the page is excused from the limit, in the configuration or in a comment of its own', async () => {
  const source = `${FRONTEND}/src/`;
  const files = (await git('ls-files', '--full-name', '--', source)).split('\n')
    .filter((file) => file.endsWith('.ts') && !file.endsWith('.spec.ts') && file !== `${APP}/api/schema.ts`);
  expect(files).toContain(`${APP}/features/policies/details/policy-page.ts`);
  // With 301 lines more each one is too long, whatever it has now.
  const before = new Map(files.map((file) => [file, project.read(file)]));
  before.forEach((text, file) => project.write(file, `${text}\n${repeat(301, (index) => `export const added${index} = ${index};\n`)}`));
  try {
    const result = await project.in(FRONTEND, 'npx', 'eslint', '--format', 'json', 'src');
    const linted: {filePath: string; messages: {ruleId: string}[]}[] = JSON.parse(result.stdout);
    const found = linted.filter(({messages}) => messages.some(({ruleId}) => ruleId === 'max-lines')).map(({filePath}) => filePath);
    expect(files.filter((file) => !found.some((path) => path.endsWith(`/${file}`)))).toEqual([]);
  } finally {
    before.forEach((text, file) => project.write(file, text));
  }
});

test('S36_AC6 the address of the API written by hand fails, and in the one file for it, the client and the tests it does not', async () => {
  // The lines with a problem. The line of a template inside a .ts file is reported twice: for the file and for the template.
  const forbidden: Record<string, {text: string; lines: number[]}> = {
    'features/alpha/written-text.ts': {text: `export const address = '/api/v1/quotes';\n`, lines: [1]},
    'features/alpha/written-template.ts': {text: `export const address = (id: string) => \`/api/v1/quotes/\${id}\`;\n`, lines: [1]},
    'features/alpha/written-end.ts': {text: `export const address = (host: string) => \`\${host}/api/v2/quotes\`;\n`, lines: [1]},
    'features/alpha/written-comment.ts': {
      text: `// Below /api/v1.\n/**\n * As /api/v1/quotes.\n */\nexport const address = 'quotes';\n`,
      lines: [1, 3],
    },
    'shared/written-text.ts': {text: `export const address = '/api/v1/quotes';\n`, lines: [1]},
    'core/written-text.ts': {text: `export const address = '/api/v1/health';\n`, lines: [1]},
    'shared/written-page.html': {
      text: `<p>Quotes</p>\n<a href="/api/v1/quotes">Quotes</a>\n<!-- Below /api/v1. -->\n<p>Policies</p>\n`,
      lines: [2, 3],
    },
    'shared/written-inline.ts': {
      text: `import { Component } from '@angular/core';

@Component({
  selector: 'app-written-inline',
  template: \`
    <p>Quotes</p>
    <a href="/api/v1/quotes">Quotes</a>
  \`,
})
export class WrittenInline {}
`,
      lines: [7, 7],
    },
  };
  const allowed = {
    'features/alpha/used-address.ts': `import { API } from '../../core/api-address';\n\nexport const address = \`\${API}/quotes\`;\n`,
    'features/alpha/written-text.spec.ts': `// Below /api/v1.\nexport const address = '/api/v1/quotes';\n`,
    'api/written-text.ts': `export const address = '/api/v1/quotes';\n`,
    'shared/other-page.html': `<a href="/api">Quotes</a>\n`,
  };
  for (const [file, {text}] of Object.entries(forbidden)) {
    add(file, text);
  }
  for (const [file, text] of Object.entries(allowed)) {
    add(file, text);
  }
  const result = await project.verify('frontend');
  for (const [file, {lines}] of Object.entries(forbidden)) {
    // The inline template of Angular has a name of its own below the file.
    const found = [file, `${file}/1_inline-template-${file.split('/').pop()!.replace('.ts', '')}.component.html`]
      .flatMap((name) => problems(result, name));
    expect.soft(found, `${file}\n${result.output}`).toEqual(lines.map((line) => ({line, rule: 'northgate/api-address'})));
  }
  for (const file of [...Object.keys(allowed), 'core/api-address.ts']) {
    expect.soft(problems(result, file), file).toEqual([]);
  }
  expect(project.read(`${APP}/core/api-address.ts`)).toContain(`export const API = '/api/v1';`);
  expect(result.code, result.output).not.toBe(0);
});

test('E12_AC5 E12_AC6 Angular code with another format fails, the documented command corrects it and then everything passes', async () => {
  const files = {
    'shared/broken-format.ts': [`export const label = "label"\n`, `export const label = 'label';\n`],
    'shared/broken-format.html': ['<p   >Text</p>\n', '<p>Text</p>\n'],
    'shared/broken-format.css': ['p{color:red}\n', 'p {\n  color: red;\n}\n'],
  };
  for (const [file, [bad]] of Object.entries(files)) {
    add(file, bad);
  }
  const failed = await project.verify('frontend');
  for (const file of Object.keys(files)) {
    expect(failed.output).toContain(file);
  }
  expect(failed.code, failed.output).not.toBe(0);

  expect(project.read('README.md')).toContain('npm run format');
  const generated = project.read(`${APP}/api/schema.ts`);
  const corrected = await project.in(FRONTEND, 'npm', 'run', 'format');
  expect(corrected.code, corrected.output).toBe(0);
  for (const [file, [, good]] of Object.entries(files)) {
    expect(project.read(`${APP}/${file}`), file).toBe(good);
  }
  expect(project.read(`${APP}/api/schema.ts`), 'generated code').toBe(generated);

  const passed = await project.verify('frontend');
  expect(passed.code, passed.output).toBe(0);
});

test('S63_AC2 a unit test in the folder of the tests with any or with another format fails with its name, and the documented command corrects it', async () => {
  const addTest = (name: string, text: string) => {
    added.push(`${PAGE_TESTS}/${name}`);
    project.write(`${PAGE_TESTS}/${name}`, text);
  };
  const right = `it('is right', () => {\n  expect(1 + 1).toBe(2);\n});\n`;
  const withAny = `it('has any', () => {\n  const value: any = 1;\n  expect(value).toBe(1);\n});\n`;
  const badFormat = `it("is right", () => {\n    expect(1 + 1).toBe(2)\n})\n`;
  // Directly in the folder and below it, a test and a helper.
  addTest('right-example.spec.ts', right);
  addTest('shared/right-example.spec.ts', right);
  const wrong = ['any-example.spec.ts', 'features/policies/list/any-example.spec.ts', 'testing/any-example.ts'];
  wrong.forEach((name) => addTest(name, withAny));

  const linted = await project.verify('frontend');
  for (const name of wrong) {
    expect.soft(problems(linted, name, 'tests/frontend'), `${name}\n${linted.output}`).toEqual([
      {line: 2, rule: '@typescript-eslint/no-explicit-any'},
    ]);
  }
  expect.soft(linted.output).not.toContain('right-example');
  expect.soft(linted.code, linted.output).not.toBe(0);

  project.remove(...wrong.map((name) => `${PAGE_TESTS}/${name}`));
  const unformatted: [name: string, bad: string, good: string][] = [
    ...['format-example.spec.ts', 'features/policies/list/format-example.spec.ts', 'testing/format-example.ts']
      .map((name): [string, string, string] => [name, badFormat, right]),
    ['shared/format-example.html', '<p   >Text</p>\n', '<p>Text</p>\n'],
    ['shared/format-example.css', 'p{color:red}\n', 'p {\n  color: red;\n}\n'],
  ];
  unformatted.forEach(([name, bad]) => addTest(name, bad));
  const checked = await project.verify('frontend');
  for (const [name] of unformatted) {
    expect.soft(checked.output, 'the file that is named').toContain(`tests/frontend/${name}`);
  }
  expect.soft(checked.output).not.toContain('right-example');
  expect.soft(checked.code, checked.output).not.toBe(0);

  const corrected = await project.in(FRONTEND, 'npm', 'run', 'format');
  expect(corrected.code, corrected.output).toBe(0);
  for (const [name, , good] of unformatted) {
    expect.soft(project.read(`${PAGE_TESTS}/${name}`), name).toBe(good);
  }
  // Nothing else in the folder was wrong, so with these files everything passes.
  const passed = await project.verify('frontend');
  expect(passed.code, passed.output).toBe(0);
});

test('S63_AC6 a wrong unit test or helper fails in the folder of the tests with the same rule as beside the code, and a right one does not', async () => {
  const page = 'src/frontend/src/app';
  const testWith = (name: string, from: string) => `import { ${name} } from '${from}';\n\nit('knows it', () => {\n  expect(${name}).toBeDefined();\n});\n`;
  const component = `import { Component } from '@angular/core';

@Component({ selector: 'app-example', template: '<p>Example</p>' })
class Example {}

it('knows it', () => {
  expect(Example).toBeDefined();
});
`;
  const values = (count: number) => repeat(count, (index) => `export const value${index} = ${index};\n`);
  const boundary = 'import-x/no-restricted-paths';
  // The table of the story: one line for each wrong file.
  const wrong: [file: string, text: string, line: number, rule: string][] = [
    ['shared/wrong-core.spec.ts', testWith('toApiError', `../../../${page}/core/errors/api-error`), 1, boundary],
    ['shared/wrong-feature.spec.ts', testWith('STATUS_TEXTS', `../../../${page}/features/quotes/status-texts`), 1, boundary],
    ['core/errors/wrong-feature.spec.ts', testWith('STATUS_TEXTS', `../../../../${page}/features/quotes/status-texts`), 1, boundary],
    ['features/quotes/list/wrong-feature.spec.ts', testWith('PoliciesApi', `../../../../../${page}/features/policies/policies-api`), 1, boundary],
    ['features/quotes/wrong-component.spec.ts', component, 3, 'no-restricted-syntax'],
    ['testing/wrong-address.ts', `export const address = '/api/v1/quotes';\n`, 1, 'northgate/api-address'],
    ['testing/wrong-length.ts', values(301), 301, 'max-lines'],
  ];
  const right: [file: string, text: string][] = [
    ['core/errors/right-shared.spec.ts', testWith('isNarrow', `../../../../${page}/shared/narrow`)],
    ['features/policies/list/right-own.spec.ts', testWith('PoliciesApi', `../../../../../${page}/features/policies/policies-api`)],
    ['features/policies/list/right-core.spec.ts', testWith('toApiError', `../../../../../${page}/core/errors/api-error`)],
    ['features/quotes/list/right-component.spec.ts', component],
    ['shared/right-address.spec.ts', `it('has an address', () => {\n  expect('/api/v1/quotes').toContain('/api/v1');\n});\n`],
    ['shared/right-length.spec.ts', `it('is long', () => {\n${repeat(310, (index) => `  expect(${index}).toBe(${index});\n`)}});\n`],
    ['testing/right-length.ts', values(300)],
  ];
  for (const [file, text] of [...wrong, ...right]) {
    added.push(`${PAGE_TESTS}/${file}`);
    project.write(`${PAGE_TESTS}/${file}`, text);
  }

  const refused = await project.verify('frontend');
  // Each file by itself: one rule that is silent must fail this test, also when the others are not.
  for (const [file, , line, rule] of wrong) {
    expect.soft(problems(refused, file, 'tests/frontend'), `${file}\n${refused.output}`).toEqual([{line, rule}]);
  }
  for (const [file] of right) {
    expect.soft(problems(refused, file, 'tests/frontend'), file).toEqual([]);
  }
  expect.soft(refused.code, refused.output).not.toBe(0);

  // Without the wrong files everything passes, so the right ones and the real ones have no error at all.
  project.remove(...wrong.map(([file]) => `${PAGE_TESTS}/${file}`));
  const accepted = await project.verify('frontend');
  expect(accepted.code, accepted.output).toBe(0);
});

/** A file in src/app, removed after the test. */
function add(file: string, text: string): void {
  added.push(`${APP}/${file}`);
  project.write(`${APP}/${file}`, text);
}

/** What ESLint says about one file: the path in a line, and then one line for each problem. */
function problems(result: Result, file: string, folder = 'src/app'): {line: number; rule: string}[] {
  const lines = result.output.replace(/\u001b\[[0-9;]*m/g, '').split('\n');
  const start = lines.findIndex((line) => line.trim().startsWith('/') && line.trim().endsWith(`/${folder}/${file}`));
  if (start < 0) {
    return [];
  }
  const found: {line: number; rule: string}[] = [];
  for (const line of lines.slice(start + 1)) {
    const problem = /^\s+(\d+):\d+\s+(?:error|warning)\s.*\s(\S+)\s*$/.exec(line);
    if (!problem) {
      break;
    }
    found.push({line: Number(problem[1]), rule: problem[2]});
  }
  return found;
}
