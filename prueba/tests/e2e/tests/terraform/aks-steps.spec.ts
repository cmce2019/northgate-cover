import {copyFileSync, mkdtempSync, readFileSync, rmSync, writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {expect, test} from '@playwright/test';
import {execute} from '../checkout';
import {blocks, ROOT} from './infra';

/*
 * The rows of "Every case" of E10 that Terraform shows without Azure. terraform test cannot go on after an error of apply.
 * So these run the commands and the example of values of extras/infra/aks/README.md in a build of Docker, with the variables of
 * extras/infra/aks and, for each of its resources, one that does nothing and needs the same other resources and values.
 */
test.describe.configure({timeout: 5 * 60_000});

const AKS = join(ROOT, 'extras/infra/aks');
const CASES: [string, string][] = [
  ['budget-refused', 'E10_AC6 the budget is refused twice: the cluster is there, and the same commands create the budget later'],
  ['cluster-refused-or-stopped', 'E10_AC6 the cluster is refused, or the apply is stopped: the budget is there, and the same commands create the cluster'],
  ['again', 'E10_AC6 the same commands again, also by a second person, change nothing, a new value changes only the budget, and an old plan is refused'],
  ['delete', 'E10_AC6 terraform destroy asks, works again after an error and with other values, and with a lost state it says that there is nothing'],
  ['logs-on-and-off', 'S62_AC4 logs on and off: the same cluster and budget, and the cluster lets go of the workspace before it is deleted'],
  ['logs-workspace-refused', 'S62_AC4 the workspace is refused: the cluster is not touched, and the same commands go on, or go back without logs'],
  ['logs-workspace-stored-and-then-refused', 'S62_AC4 S65_AC1 S65_AC3 a step after the creation of the workspace is refused: the same commands say already exists each time, and off and then on works'],
  ['logs-rule-refused', 'S62_AC4 the rule is refused: the cluster stays, and the same commands go on, or go back without logs'],
  ['logs-link-refused', 'S62_AC4 the link is refused: the cluster stays, and the same commands go on, or go back without logs'],
  ['logs-change-of-the-cluster-refused', 'S62_AC4 the change of the cluster is refused after the workspace exists: the same cluster stays, and the same commands go on, or go back'],
  ['logs-delete', 'S62_AC7 terraform destroy deletes the logs too, also from a computer whose values do not name them'],
];

for (const [name, text] of CASES) {
  test(text, async () => {
    const folder = mkdtempSync(join(tmpdir(), 'northgate-aks-steps-'));
    try {
      copyFileSync(join(__dirname, 'aks-steps.Dockerfile'), join(folder, 'Dockerfile'));
      copyFileSync(join(__dirname, 'aks-steps.sh'), join(folder, 'cases.sh'));
      const code = [...readFileSync(join(AKS, 'README.md'), 'utf8').matchAll(/^ *```\w*\n([\s\S]*?)^ *```/gm)].map(([, block]) => block);
      const commands = (pattern: RegExp) => code.flatMap((block) => block.match(pattern) ?? []).map((line) => `${line.trim()}\n`).join('');
      writeFileSync(join(folder, 'create.sh'), commands(/^ *terraform (plan|apply)\b.*$/gm));
      writeFileSync(join(folder, 'destroy.sh'), commands(/^ *terraform destroy\b.*$/gm));
      const values = code.filter((block) => /^\s*subscription_id\s*=/m.test(block));
      expect(values, 'examples of terraform.tfvars in extras/infra/aks/README.md').toHaveLength(1);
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
 * One terraform_data for each resource of extras/infra/aks, which depends on the resources that its text names, also through a
 * local value. It takes over count and create_before_destroy, and one that names a resource with count gets its IDs, so it changes when
 * they do. Files in /work make Azure "refuse" it, or the change of one that exists, or make it wait.
 * One with create_before_destroy has a name that exists only once, as in Azure: a second one with it is refused while the first one is there.
 */
function resourcesThatDoNothing(): string {
  const all = blocks(AKS);
  const resources = all.filter(({kind}) => kind === 'resource');
  const locals = new Map(all.filter(({kind}) => kind === 'locals')
    .flatMap(({body}) => body.split(/^(?= {2}\w+\s*=)/m)).map((text) => [text.match(/^ {2}(\w+)\s*=/)?.[1] ?? '', text]));
  const complete = (text: string, seen: string[] = []): string => text + [...text.matchAll(/\blocal\.(\w+)/g)].map(([, name]) => name)
    .filter((name) => !seen.includes(name)).map((name) => complete(locals.get(name) ?? '', [...seen, name])).join('');

  const bodies = new Map(resources.map(({labels, body}) => [labels.join('_'), body]));
  const countOf = (body: string) => body.match(/^ {2}count\s*=.*\n/m)?.[0] ?? '';

  return resources.map(({labels: [type, name], body}) => {
    const text = complete(body);
    const needs = resources.map(({labels}) => labels).filter(([otherType, otherName]) =>
      `${otherType}.${otherName}` !== `${type}.${name}` && new RegExp(`\\b${otherType}\\.${otherName}\\b`).test(text));
    const values = [...new Set([...text.matchAll(/\bvar\.(\w+)/g)].map(([, value]) => value))];
    const count = countOf(body);
    const ids = needs.filter((labels) => countOf(bodies.get(labels.join('_'))!) !== '').map((labels) => `${labels.join('_')} = terraform_data.${labels.join('_')}[*].id`);
    const inputs = [...values.map((value) => `${value} = var.${value}`), ...ids];
    const own = `terraform_data.${type}_${name}`;
    const createdFirst = /^\s*create_before_destroy\s*=\s*true\b/m.test(body);
    // Refused after it exists: Terraform has it in its state and calls it tainted.
    const take = createdFirst
      ? `{ mkdir /work/names/${own} || { echo 'Azure: ${own} already exists'; exit 1; }; } && test ! -e /work/refuse/${own}.later && ` : '';
    const lifecycle = [
      ...(createdFirst ? ['    create_before_destroy = true\n'] : []),
      // A change runs no provisioner. The output is only known once the change is made, so the plan does not fail, and the apply does.
      ...(ids.length > 0 && count === '' ? [`    postcondition {
      condition     = !fileexists("/work/refuse/${own}.change") || jsonencode(self.output) == ""
      error_message = "Azure refuses the change of ${own}."
    }
`] : []),
    ];
    return `resource "terraform_data" "${type}_${name}" {
${count}${lifecycle.length > 0 ? `  lifecycle {\n${lifecycle.join('')}  }\n` : ''}  input      = { ${inputs.join(', ')} }
  depends_on = [${needs.map((labels) => `terraform_data.${labels.join('_')}`).join(', ')}]
  provisioner "local-exec" {
    command = "test ! -e /work/refuse/${own} && ${take}touch /work/started/${own} && while [ -e /work/wait/${own} ]; do sleep 0.1; done"
  }
  provisioner "local-exec" {
    when    = destroy
    command = "test ! -e /work/refuse/destroy${createdFirst ? ` && rmdir /work/names/${own}` : ''}"
  }
}
`;
  }).join('\n');
}
