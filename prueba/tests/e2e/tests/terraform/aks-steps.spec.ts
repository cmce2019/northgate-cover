import {copyFileSync, mkdtempSync, readFileSync, rmSync, writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {expect, test} from '@playwright/test';
import {execute} from '../checkout';
import {blocks, ROOT} from './infra';

/*
 * The rows of "Every case" of E10 that Terraform shows without Azure. terraform test cannot go on after an error of apply.
 * So these run the commands and the example of values of infra/aks/README.md in a build of Docker, with the variables of
 * infra/aks and, for each of its resources, one that does nothing and needs the same other resources and values.
 */
test.describe.configure({timeout: 5 * 60_000});

const AKS = join(ROOT, 'infra/aks');
const CASES: [string, string][] = [
  ['budget-refused', 'the budget is refused twice: the cluster is there, and the same commands create the budget later'],
  ['cluster-refused-or-stopped', 'the cluster is refused, or the apply is stopped: the budget is there, and the same commands create the cluster'],
  ['again', 'the same commands again, also by a second person, change nothing, a new value changes only the budget, and an old plan is refused'],
  ['delete', 'terraform destroy asks, works again after an error and with other values, and with a lost state it says that there is nothing'],
];

for (const [name, text] of CASES) {
  test(`E10_AC6 ${text}`, async () => {
    const folder = mkdtempSync(join(tmpdir(), 'northgate-aks-steps-'));
    try {
      copyFileSync(join(__dirname, 'aks-steps.Dockerfile'), join(folder, 'Dockerfile'));
      copyFileSync(join(__dirname, 'aks-steps.sh'), join(folder, 'cases.sh'));
      const code = [...readFileSync(join(AKS, 'README.md'), 'utf8').matchAll(/^ *```\w*\n([\s\S]*?)^ *```/gm)].map(([, block]) => block);
      const commands = (pattern: RegExp) => code.flatMap((block) => block.match(pattern) ?? []).map((line) => `${line.trim()}\n`).join('');
      writeFileSync(join(folder, 'create.sh'), commands(/^ *terraform (plan|apply)\b.*$/gm));
      writeFileSync(join(folder, 'destroy.sh'), commands(/^ *terraform destroy\b.*$/gm));
      const values = code.filter((block) => /^\s*subscription_id\s*=/m.test(block));
      expect(values, 'examples of terraform.tfvars in infra/aks/README.md').toHaveLength(1);
      writeFileSync(join(folder, 'terraform.tfvars'), values[0].replace(/<[^>]+>/g, '00000000-0000-0000-0000-000000000000'));
      writeFileSync(join(folder, 'variables.tf'), blocks(AKS).filter(({kind}) => kind === 'variable').map(({labels: [label], body}) => `variable "${label}" {\n${body}}\n`).join('\n'));
      writeFileSync(join(folder, 'resources.tf'), resourcesThatDoNothing());
      const result = await execute('docker', ['build', '--progress=plain', '--output', 'type=cacheonly', '--build-arg', `CASE=${name}`, folder]);
      expect(result.code, result.output).toBe(0);
    } finally {
      rmSync(folder, {recursive: true, force: true});
    }
  });
}

/**
 * One terraform_data for each resource of infra/aks, which depends on the resources that its text names, also through a
 * local value. Files in /work make Azure "refuse" it, or make it wait.
 */
function resourcesThatDoNothing(): string {
  const all = blocks(AKS);
  const resources = all.filter(({kind}) => kind === 'resource');
  const locals = new Map(all.filter(({kind}) => kind === 'locals')
    .flatMap(({body}) => body.split(/^(?= {2}\w+\s*=)/m)).map((text) => [text.match(/^ {2}(\w+)\s*=/)?.[1] ?? '', text]));
  const complete = (text: string, seen: string[] = []): string => text + [...text.matchAll(/\blocal\.(\w+)/g)].map(([, name]) => name)
    .filter((name) => !seen.includes(name)).map((name) => complete(locals.get(name) ?? '', [...seen, name])).join('');

  return resources.map(({labels: [type, name], body}) => {
    const text = complete(body);
    const needs = resources.map(({labels}) => labels).filter(([otherType, otherName]) =>
      `${otherType}.${otherName}` !== `${type}.${name}` && new RegExp(`\\b${otherType}\\.${otherName}\\b`).test(text));
    const values = [...new Set([...text.matchAll(/\bvar\.(\w+)/g)].map(([, value]) => value))];
    const own = `terraform_data.${type}_${name}`;
    return `resource "terraform_data" "${type}_${name}" {
  input      = { ${values.map((value) => `${value} = var.${value}`).join(', ')} }
  depends_on = [${needs.map((labels) => `terraform_data.${labels.join('_')}`).join(', ')}]
  provisioner "local-exec" {
    command = "test ! -e /work/refuse/${own} && touch /work/started/${own} && while [ -e /work/wait/${own} ]; do sleep 0.1; done"
  }
  provisioner "local-exec" {
    when    = destroy
    command = "test ! -e /work/refuse/destroy"
  }
}
`;
  }).join('\n');
}
