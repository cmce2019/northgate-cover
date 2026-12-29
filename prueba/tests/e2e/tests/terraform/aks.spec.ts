import {readFileSync} from 'node:fs';
import {join} from 'node:path';
import {expect, test} from '@playwright/test';
import {FOLDERS, Infra} from './infra';

/*
 * extras/infra/aks in a copy of the checkout, with extras/infra/check.sh and the runs of the verifier. Azure is simulated: no account,
 * no plan and no apply with a real provider. A file of its own, so that Playwright runs it beside check.spec.ts.
 */
test.describe.configure({timeout: 15 * 60_000});

let infra: Infra;

test.beforeEach(async () => {
  infra = new Infra();
  await infra.prepareTools();
});

test.afterEach(() => infra.delete());

test('E10_AC2 without values the plan of aks fails and names exactly the four that are missing', async () => {
  infra.addRuns('aks', 'tags', {variables: false});
  const result = await infra.check();
  expect(result.code, result.output).not.toBe(0);
  const missing = [...result.output.matchAll(/No value for required variable[\s\S]*?variable "(\w+)"/g)].map(([, name]) => name);
  expect([...new Set(missing)].sort(), result.output).toEqual(['allowed_addresses', 'budget_email', 'monthly_budget', 'subscription_id']);
});

const RUNS: [string, string][] = [
  ['E10_AC2 the budget counts the two groups of aks and warns, and wrong budgets, emails and addresses are rejected', 'limits-aks'],
  ['E10_AC3 only Entra ID and the allowed addresses enter, policies are enforced, and nothing adds a machine or a public address', 'settings-aks'],
  ['E10_AC4 one machine with 4 CPUs, of two types, and every other type is rejected', 'machine-aks'],
];

for (const [name, runs] of RUNS) {
  test(name, async () => {
    await expectPassed(runs);
  });
}

test('E10_AC5 the values of a person never enter the checks, and every resource of aks has project=northgate', async () => {
  for (const folder of FOLDERS) {
    // Terraform cannot read it: with this file in the image, the tests of the folder fail.
    infra.write(`${folder}/terraform.tfvars`, 'monthly_budget = [[[\n');
  }
  await expectPassed('tags');
});

for (const [name, runs, missing] of [
  ['the cluster does not need the budget, so Azure can refuse the budget', 'only-cluster-aks', 'azurerm_consumption_budget_subscription.monthly'],
  ['the budget does not need the cluster, so Azure can refuse the cluster', 'only-budget-aks', 'azurerm_kubernetes_cluster.aks'],
]) {
  test(`E10_AC6 ${name}`, async () => {
    infra.addRuns('aks', runs);
    const result = await infra.check();
    expect(result.code, result.output).not.toBe(0);
    // Docker writes "#12 3.4 " before each line and repeats the end after ------, and Terraform breaks the lines of an error.
    const text = result.output.replace(/^#\d+ [\d.]+ ?/gm, '').replace(/[\s│]+/g, ' ');
    // One, so that no other error hides this one.
    expect(text.split(/ -{6} /)[0].match(/ Error: /g) ?? [], result.output).toHaveLength(1);
    expect(text).toMatch(new RegExp(`${missing.replace('.', '\\.')}\\b.{0,200}was not processed by the most recent operation`));
  });
}

/** check.sh passes, and it did terraform validate and each run: without the folder aks in check.sh nobody would look at them. */
async function expectPassed(runs: string): Promise<void> {
  infra.addRuns('aks', runs);
  // Other files each time, because Docker shows no text for a step whose result it kept.
  for (const folder of FOLDERS) {
    infra.write(`${folder}/verifier_now.tf`, `# ${Date.now()}\n`);
  }
  const result = await infra.check();
  expect(result.code, result.output).toBe(0);
  expect(result.output.match(/The configuration is valid/g) ?? [], 'terraform validate of the three folders').toHaveLength(FOLDERS.length);
  const names = [...readFileSync(join(infra.path, 'extras/infra/aks/verifier.tftest.hcl'), 'utf8').matchAll(/^run "(\w+)"/gm)].map(([, name]) => name);
  expect(names.length).toBeGreaterThan(0);
  expect(names.filter((name) => !result.output.includes(`run "${name}"... pass`)), result.output).toEqual([]);
}
