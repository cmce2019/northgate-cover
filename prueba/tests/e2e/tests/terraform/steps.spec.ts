import {copyFileSync, mkdtempSync, rmSync, writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {expect, test} from '@playwright/test';
import {execute} from '../checkout';
import {blocks, ROOT} from './infra';

/*
 * The rows of "Every case" of the story that Terraform shows without Azure: errors in the middle of the three steps.
 * terraform test cannot go on after an error of apply. So these run the real commands in a build of Docker, with the
 * terraform_data and the local values of extras/infra/, and resources that do nothing in the place of the ones of Azure.
 */
test.describe.configure({timeout: 5 * 60_000});

const APPS = join(ROOT, 'extras/infra/container-apps');
const CASES: [string, string][] = [
  ['first-step-fails', 'step 1 fails in the first creation: the three steps go on'],
  ['password-refused', 'a new password is refused: step 1 again writes another one everywhere'],
  ['second-person', 'step 1 stops: the backend keeps its password, and a second person goes on with the three steps'],
  ['plan-applied-twice', 'a plan that was applied, or that is older than the state, is refused: the three steps go on'],
  ['backend-fails-first-time', 'step 3 fails in the first creation: the three steps replace the backend'],
  ['backend-fails-in-a-change', 'step 3 fails with a new image and the state hides it: the three steps start a new revision'],
  ['last-step-days-later', 'step 3 later than step 1 keeps the passwords of step 1'],
  ['only-the-budget-is-refused', 'only the budget is refused: the rest is created, and the three steps create it later'],
  ['names', 'the names stay with new passwords, and a creation without the old state has new ones'],
];

for (const [name, text] of CASES) {
  test(`E20_AC6 ${text}`, async () => {
    const folder = mkdtempSync(join(tmpdir(), 'northgate-steps-'));
    try {
      copyFileSync(join(__dirname, 'steps.Dockerfile'), join(folder, 'Dockerfile'));
      copyFileSync(join(__dirname, 'steps.sh'), join(folder, 'cases.sh'));
      copyFileSync(join(__dirname, 'steps.tf'), join(folder, 'resources.tf'));
      writeFileSync(join(folder, 'passwords.tf'), passwords());
      const result = await execute('docker', ['build', '--progress=plain', '--output', 'type=cacheonly', '--build-arg', `CASE=${name}`, folder]);
      expect(result.code, result.output).toBe(0);
    } finally {
      rmSync(folder, {recursive: true, force: true});
    }
  });
}

/** terraform_data.passwords and .created of extras/infra/, with password_version, suffix and the local values that they use. */
function passwords(): string {
  const all = blocks(APPS);
  const found = ['passwords', 'created'].map((name) => {
    const block = all.find(({kind, labels}) => kind === 'resource' && labels.join('.') === `terraform_data.${name}`);
    expect(block, `terraform_data.${name} in extras/infra/container-apps`).toBeDefined();
    return `resource "terraform_data" "${name}" {\n${block!.body}}\n`;
  });
  const locals = all.filter(({kind}) => kind === 'locals').map(({body}) => body).join('\n');
  const values = new Map<string, string>();
  const wanted = ['password_version', 'suffix', ...namesIn(found.join('\n'))];
  for (let name = wanted.pop(); name !== undefined; name = wanted.pop()) {
    if (!values.has(name)) {
      const value = expression(locals, name);
      values.set(name, value);
      wanted.push(...namesIn(value));
    }
  }
  return `${found.join('\n')}\nlocals {\n${[...values].map(([name, value]) => `  ${name} = ${value}\n`).join('')}}\n`;
}

function namesIn(text: string): string[] {
  return [...text.matchAll(/\blocal\.(\w+)/g)].map(([, name]) => name);
}

/** The value of a local, which goes on in the next lines while a bracket is open. */
function expression(locals: string, name: string): string {
  const start = locals.match(new RegExp(`^ {2}${name}\\s*=\\s*`, 'm'));
  expect(start, `local.${name} in extras/infra/container-apps`).not.toBeNull();
  const text = locals.slice(start!.index! + start![0].length);
  let open = 0;
  let end = 0;
  for (; end < text.length && (open > 0 || text[end] !== '\n'); end++) {
    open += '([{'.includes(text[end]) ? 1 : ')]}'.includes(text[end]) ? -1 : 0;
  }
  return text.slice(0, end);
}
