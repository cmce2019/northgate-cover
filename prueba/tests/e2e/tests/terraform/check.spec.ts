import {join} from 'node:path';
import {expect, test} from '@playwright/test';
import {type Folder, FOLDERS, Infra, ROOT, source} from './infra';

/*
 * extras/infra/check.sh in a copy of the checkout, with the runs of the verifier (*.tftest.hcl) beside the ones of the project.
 * Azure is simulated: no account, no plan and no apply with a real provider.
 *
 * All in one file, so that Playwright runs one check.sh at a time: each one starts the provider of Azure, which is large.
 * The time is for the first run, which downloads Terraform and the providers. Docker keeps them for the others.
 */
test.describe.configure({timeout: 15 * 60_000});

let infra: Infra;

test.beforeEach(async () => {
  infra = new Infra();
  await infra.prepareTools();
});

test.afterEach(() => infra.delete());

test('E20_AC1 check.sh passes with only Docker, mounts no folder and leaves no container', async () => {
  await expectPassed();
  const calls = infra.called();
  expect(calls.filter((call) => !call.startsWith('docker ')), 'tools of Azure that check.sh calls').toEqual([]);
  expect(calls.length).toBeGreaterThan(0);
  // The folder is not in the machine where Docker runs.
  expect(calls.filter((call) => / (-v|--volume|--mount)[ =]/.test(call)), 'calls that mount a folder').toEqual([]);
  expect(calls.filter((call) => /^docker (container )?(run|create) /.test(call) && !/ --rm /.test(call)), 'containers that stay').toEqual([]);
  // DOCKER_HOST says which Docker, and these options would replace it.
  expect(calls.filter((call) => /^docker (-c|--context|-H|--host)[ =]/.test(call)), 'calls to a fixed Docker').toEqual([]);
});

test('E20_AC1 check.sh fails when the Docker of DOCKER_HOST does not answer', async () => {
  const result = await infra.check({DOCKER_HOST: 'tcp://127.0.0.1:1'});
  expect(result.code, result.output).not.toBe(0);
  expect(infra.called().length, result.output).toBeGreaterThan(0);
});

for (const folder of FOLDERS) {
  const criterion = folder === 'aks' ? 'E10_AC1' : 'E20_AC1';

  test(`${criterion} a wrong format in ${folder} is an error with the name of the file`, async () => {
    // terraform fmt also finds example.tf in a folder that has nothing else.
    expect(source(join(ROOT, 'extras/infra', folder)), `the files .tf of extras/infra/${folder}`).not.toBe('');
    infra.write(`${folder}/example.tf`, 'locals {\n    example = 1\n}\n');
    await expectFailed('example.tf');
  });

  test(`${criterion} an unknown argument in ${folder} is an error with the name of the file`, async () => {
    infra.write(`${folder}/example.tf`, 'resource "azurerm_resource_group" "example" {\n  name     = "example"\n  location = "spaincentral"\n  unknown  = "example"\n}\n');
    await expectFailed('example.tf', 'unknown');
  });

  test(`${criterion} a test that fails in ${folder} is an error with the name of the test`, async () => {
    infra.addRuns(folder, 'failing');
    await expectFailed('the_verifier_waits_for_this_failure');
  });
}

test('E20_AC1 only the first run needs the network', async () => {
  await expectPassed();
  // Other files than in the first run, so Docker cannot answer with the result that it kept.
  for (const folder of FOLDERS) {
    infra.write(`${folder}/example.tf`, `locals {\n  example = ${Date.now()}\n}\n`);
  }
  await expectPassed({VERIFIER_NO_NETWORK: '1'});
  infra.addRuns('container-apps', 'failing');
  const result = await infra.check({VERIFIER_NO_NETWORK: '1'});
  expect(result.code, result.output).not.toBe(0);
  expect(result.output, 'the tests run without the network too').toContain('the_verifier_waits_for_this_failure');
});

test('E20_AC2 without values the plan fails and names each variable that is missing', async () => {
  infra.addRuns('container-apps', 'tags', {variables: false});
  const result = await infra.check();
  expect(result.code, result.output).not.toBe(0);
  const missing = [...result.output.matchAll(/No value for required variable[\s\S]*?variable "(\w+)"/g)].map(([, name]) => name);
  expect([...new Set(missing)].sort(), result.output)
    .toEqual(['allowed_addresses', 'budget_email', 'image', 'login_audience', 'login_issuer', 'monthly_budget', 'subscription_id']);
});

const RUNS: [string, Folder, string][] = [
  ['E20_AC2 the budget, its warnings and the allowed addresses, and the values that are rejected', 'container-apps', 'limits'],
  ['E20_AC3 the database is private, and each identity reads only its passwords from Key Vault', 'container-apps', 'database'],
  ['E20_AC6 design: the settings of container-apps, and only -replace writes new passwords', 'container-apps', 'design'],
  ['E20_AC5 every resource of container-apps that accepts tags has project=northgate', 'container-apps', 'tags'],
  ['E20_AC5 every resource of bootstrap that accepts tags has project=northgate', 'bootstrap', 'tags'],
  ['E13_AC11 the backend gets the issuer, the audience and the address of the keys, and an issuer that no token names is refused', 'container-apps', 'login'],
  ['E20 design: only Entra ID reads the state, which keeps its versions', 'bootstrap', 'state'],
];

for (const [name, folder, runs] of RUNS) {
  test(name, async () => {
    infra.addRuns(folder, runs);
    await expectPassed();
  });
}

test('E20_AC6 the first step creates the budget and all that the migrations need, and the last one the backend', async () => {
  infra.addRuns('container-apps', 'first-step');
  await expectPassed();
});

test('E20_AC6 the first step does not create the backend', async () => {
  infra.addRuns('container-apps', 'first-step-backend');
  const result = await infra.check();
  expect(result.code, result.output).not.toBe(0);
  // Docker writes "#12 3.4 " before each line and repeats the end after ------, and Terraform breaks the lines of an error.
  const text = result.output.replace(/^#\d+ [\d.]+ ?/gm, '').replace(/[\s│]+/g, ' ');
  const errors = text.split(/ -{6} /)[0].match(/ Error: /g) ?? [];
  // One, so that no other error hides this one.
  expect(errors.length, result.output).toBe(1);
  expect(text).toMatch(/azurerm_container_app\.api\b.{0,200}was not processed by the most recent operation/);
});

async function expectPassed(env: NodeJS.ProcessEnv = {}): Promise<void> {
  const result = await infra.check(env);
  expect(result.code, result.output).toBe(0);
}

async function expectFailed(...texts: string[]): Promise<void> {
  const result = await infra.check();
  expect(result.code, result.output).not.toBe(0);
  for (const text of texts) {
    expect(result.output).toContain(text);
  }
}
