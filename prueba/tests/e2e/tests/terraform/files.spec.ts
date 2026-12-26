import {existsSync, mkdirSync, readFileSync, writeFileSync} from 'node:fs';
import {dirname, join} from 'node:path';
import {expect, test} from '@playwright/test';
import {type Block, blocks, FOLDERS, Infra, ROOT, source} from './infra';
import {filesInGit, forbiddenNames, forbiddenValues, git} from './repository';

/* What the text of infra/ and Git say, without Docker. terraform test does not show a write-only value. */
const APPS = join(ROOT, 'infra/container-apps');
const README = join(ROOT, 'infra/README.md');
const LOCK = '.terraform.lock.hcl';

// The hashes of the registry for Linux and macOS (arm64 and amd64) and Windows (amd64), from terraform providers lock.
const HASHES = {
  'hashicorp/azurerm': {
    version: '5.16.0',
    hashes: [
      'h1:RCzf0ed43PBpUBIxH6uli0knU0O1dJZa5jYGsT0qy24=',
      'h1:qrMhs0k4dCZbzOd3alxr8GbQmi0ldhylWLhXPtkEsiA=',
      'h1:r72F5/W3hFZ98Ljjvm3HXSVzVrFNBxd/nwWlJtr6msY=',
      'h1:wkoV9nFfR2lnslVtAf3BrKr4jw8Fc5rJwk0Yi2d2zmU=',
      'h1:zQhYJfjPBmXz9sRgxtgEy85UQaw00GEs7ozs5Jg90vY=',
    ],
  },
  'hashicorp/random': {
    version: '3.9.1',
    hashes: [
      'h1:7uiStw0Rl9KOdX5UNMG/sp9nyadoD4LZekQTiYlYPhE=',
      'h1:PYbnOqRuGn4c0/Ae1f7yOS/0zvmXNHFJRZjuF4KECnM=',
      'h1:PlW+UZ4EElQF3NQwf41KQwavFujab3Czc51zu9dyVM8=',
      'h1:g40qr7yDmIpaur4SsK5BcOda3HSo1RJ6zHVMqN4EJ+0=',
      'h1:nozfr4CZq73d4HjubKJundX/8A+Mj282oS/hyNfjUPU=',
    ],
  },
} as const;
type Provider = keyof typeof HASHES;
const PROVIDERS: Record<(typeof FOLDERS)[number], Provider[]> = {
  bootstrap: ['hashicorp/azurerm'],
  'container-apps': ['hashicorp/azurerm', 'hashicorp/random'],
  aks: ['hashicorp/azurerm'],
};

test('E20_AC3 the password of PostgreSQL comes from Key Vault, and never from the random value', () => {
  const ownerSecret = find('ephemeral', 'azurerm_key_vault_secret', reference('resource', 'azurerm_postgresql_flexible_server', 'db', 'administrator_password_wo', 'ephemeral.azurerm_key_vault_secret'));
  expect(ownerSecret.body, 'the secret that PostgreSQL reads is the one of the owner, after it exists').toMatch(/\bazurerm_key_vault_secret\.db_owner\b/);
});

test('E20_AC3 Key Vault gets two different random passwords that Terraform does not keep', () => {
  const [owner, app] = ['db_owner', 'db_app'].map((name) =>
    reference('resource', 'azurerm_key_vault_secret', name, 'value_wo', 'ephemeral.random_password'));
  expect(owner).not.toBe(app);
});

test('E20_AC3 no password is in the state, an output or a variable', () => {
  const all = blocks(APPS);
  expect(all.length, 'blocks in infra/container-apps').toBeGreaterThan(0);
  const addresses = all.filter(({kind}) => kind === 'resource' || kind === 'data').map(({kind, labels}) => `${kind} ${labels[0]}`);
  expect(addresses, 'a normal random_password stays in the state').not.toContain('resource random_password');
  expect(addresses, 'the value that data reads stays in the state').not.toContain('data azurerm_key_vault_secret');
  expect(all.filter(({labels: [type], body}) => type === 'azurerm_key_vault_secret' && /^\s*value\s*=/m.test(body)).map(({labels}) => labels)).toEqual([]);
  expect(source(APPS)).not.toMatch(/^\s*administrator_password\s*=/m);

  const secret = /password|ephemeral\.|\.value\b/i;
  expect(all.filter(({kind, labels, body}) => kind === 'output' && secret.test(labels[0] + body)).map(({labels}) => labels[0]), 'outputs').toEqual([]);
  expect(all.filter(({kind, labels}) => kind === 'variable' && /password/i.test(labels[0])).map(({labels}) => labels[0]), 'variables').toEqual([]);
});

test('E20_AC4 Git has no state, plan, tfvars or .terraform folder in the whole repository', async () => {
  expect(await forbiddenNames(ROOT)).toEqual([]);
});

test('E20_AC4 infra/ in Git has no ID, email, address or password', async () => {
  expect((await filesInGit(ROOT, 'infra')).length, 'files of infra/ in Git').toBeGreaterThan(0);
  expect(await forbiddenValues(ROOT)).toEqual([]);
});

test('E20_AC4 infra/.gitignore ignores what Terraform writes and the values of a person, but not the lock file', async () => {
  await inOwnRepository(async (folder) => {
    // With the name of the plan that the README uses, if there is one.
    const plans = [...readFileSync(README, 'utf8').matchAll(/-out[= ]"?([\w./-]+)/g)].map(([, name]) => name);
    for (const part of FOLDERS) {
      for (const name of [
        'terraform.tfstate', 'terraform.tfstate.backup', 'terraform.tfstate.1700000000.backup', 'example.tfplan',
        'terraform.tfvars', 'example.auto.tfvars', '.terraform/environment', '.terraform/providers/example', ...plans,
      ]) {
        const result = await git(folder, 'check-ignore', '--verbose', '--no-index', join('infra', part, name));
        expect(result.output, `${part}/${name}`).toMatch(/^infra\/(.+\/)?\.gitignore:/);
      }
      expect((await git(folder, 'check-ignore', '--no-index', `infra/${part}/${LOCK}`)).code, `${part}/${LOCK}`).toBe(1);
    }
  });
});

const BAD_NAMES = [
  'infra/container-apps/terraform.tfstate', 'infra/container-apps/terraform.tfstate.backup', 'infra/bootstrap/example.tfplan',
  'infra/bootstrap/tfplan', 'infra/container-apps/terraform.tfvars', 'infra/container-apps/example.auto.tfvars',
  'infra/container-apps/.terraform/environment', 'example/other.tfstate',
];
const BAD_VALUES = [
  '12345678-1234-1234-1234-123456789abc', 'example.onmicrosoft.com', 'person@example.org', '203.0.113.7', '2600:1f00::7',
  'administrator_password = "example"', '"password": "example"', 'password=example', '//person:example@',
  '-----BEGIN PRIVATE KEY-----',
];
const GOOD_VALUES = [
  '00000000-0000-0000-0000-000000000000', 'person@example.com', '192.0.2.7/32', '10.0.0.0/16', '0.0.0.0/0', '2001:db8::/32',
  'version = "5.16.0"', 'secret_name = "db-password"', 'administrator_password_wo = ephemeral.example.value',
  'terraform:1.17.3@sha256:0000', 'jdbc:postgresql://${local.server}:5432/northgate', 'password = "${local.example}"',
];

test('E20_AC4 a bad file that somebody adds with --force is found', async () => {
  await inOwnRepository(async (folder) => {
    const before = await forbiddenValues(folder);
    for (const name of BAD_NAMES) {
      write(join(folder, name), 'example\n');
    }
    for (const [index, value] of BAD_VALUES.entries()) {
      write(join(folder, `infra/bad-${index}.txt`), `${value}\n`);
    }
    for (const [index, value] of GOOD_VALUES.entries()) {
      write(join(folder, `infra/good-${index}.txt`), `${value}\n`);
    }
    await git(folder, 'add', '--all', '--force');
    expect((await forbiddenNames(folder)).sort()).toEqual([...BAD_NAMES].sort());
    const found = (await forbiddenValues(folder)).filter((value) => !before.includes(value));
    expect(found.sort()).toEqual(BAD_VALUES.map((value, index) => `infra/bad-${index}.txt: ${value}`).sort());
  });
});

for (const folder of FOLDERS) {
  test(`${folder === 'aks' ? 'E10_AC5' : 'E20_AC5'} ${folder} has exact versions, and its lock file in Git has the hashes for the five systems`, async () => {
    const text = source(join(ROOT, 'infra', folder));
    expect(text).toMatch(/^\s*required_version\s*=\s*"(= ?)?1\.17\.3"/m);
    const versions = [...text.matchAll(/\bsource\s*=\s*"(?:registry\.terraform\.io\/)?(hashicorp\/\w+)"\s*\n\s*version\s*=\s*"([^"]+)"/g)]
      .map(([, name, version]) => `${name} ${version.replace(/^= ?/, '')}`);
    expect(versions.sort()).toEqual(PROVIDERS[folder].map((name) => `${name} ${HASHES[name].version}`));

    const file = `infra/${folder}/${LOCK}`;
    expect(await filesInGit(ROOT, file)).toEqual([file]);
    const locked = readFileSync(join(ROOT, file), 'utf8').split(/^provider /m).slice(1);
    expect(locked.map((text) => text.match(/^"registry\.terraform\.io\/([^"]+)"/)?.[1]).sort()).toEqual(PROVIDERS[folder]);
    for (const name of PROVIDERS[folder]) {
      const provider = locked.find((text) => text.includes(`/${name}"`)) ?? '';
      expect(provider).toMatch(new RegExp(`version\\s*=\\s*"${HASHES[name].version.replaceAll('.', '\\.')}"`));
      expect([...provider.matchAll(/"(h1:[^"]+)"/g)].map(([, hash]) => hash)).toEqual(expect.arrayContaining([...HASHES[name].hashes]));
    }
  });
}

test('E20_AC5 the image of check.sh has the version and the digest of the story', () => {
  expect(readFileSync(join(ROOT, 'infra/Dockerfile'), 'utf8'))
    .toContain('hashicorp/terraform:1.17.3@sha256:6d6999dfef9c3b8c2e2b34bd13cd8c5f856b17565933d505c62add4893891a0f');
});

test('E20 design: later plans ignore the start of the budget and the zone of the database', () => {
  expect(find('resource', 'azurerm_consumption_budget_subscription', 'monthly').body).toMatch(/ignore_changes\s*=\s*\[[^\]]*\btime_period\b/);
  expect(find('resource', 'azurerm_postgresql_flexible_server', 'db').body).toMatch(/ignore_changes\s*=\s*\[[^\]]*\bzone\b/);
});

test('E20 design: only bootstrap has prevent_destroy, and container-apps gets the settings of its state from init', () => {
  expect(source(APPS)).not.toMatch(/prevent_destroy\s*=\s*true/);
  const state = join(ROOT, 'infra/bootstrap');
  for (const type of ['azurerm_resource_group', 'azurerm_storage_account', 'azurerm_storage_container']) {
    const found = blocks(state).filter(({kind, labels}) => kind === 'resource' && labels[0] === type);
    expect(found.length, type).toBeGreaterThan(0);
    expect(found.filter(({body}) => !/prevent_destroy\s*=\s*true/.test(body)).map(({labels}) => labels.join('.')), 'without prevent_destroy').toEqual([]);
  }
  // Without settings: they name the storage of a person.
  expect(source(APPS)).toMatch(/^\s*backend "azurerm" \{\s*\}/m);
});

test('E20_AC6 the server, Key Vault and the logs have new names in every creation', () => {
  const all = blocks(APPS);
  for (const type of ['azurerm_postgresql_flexible_server', 'azurerm_key_vault', 'azurerm_log_analytics_workspace']) {
    const names = all.filter(({kind, labels}) => kind === 'resource' && labels[0] === type).map(({body}) => body.match(/^ {2}name\s*=\s*(.+)$/m)?.[1]);
    expect(names, type).toEqual([expect.stringMatching(/\blocal\.suffix\b/)]);
  }
  const suffix = source(APPS).match(/^ {2}suffix\s*=\s*([\s\S]*?)(?=^ {2}\w+\s*=|^\})/m)?.[1] ?? 'no local.suffix';
  for (const part of ['sha256(', 'subscription', 'terraform_data.created.']) {
    expect(suffix, 'local.suffix').toContain(part);
  }
});

for (const name of ['passwords', 'created']) {
  test(`E20_AC6 terraform_data.${name} has the time of its creation, and later plans keep it`, () => {
    const {body} = find('resource', 'terraform_data', name);
    expect(body).toMatch(/^ {2}input\s*=[\s\S]*\bplantimestamp\(\)/m);
    expect(body).toMatch(/ignore_changes\s*=\s*\[\s*input,?\s*\]/);
  });
}

test('E20_AC6 Terraform gives no role to the person who applies, who needs it before the first apply', () => {
  expect(source(APPS)).not.toContain('Key Vault Secrets Officer');
});

test('E20 design: Azure deletes the logs at once, and does not keep them for 14 days', () => {
  const providers = blocks(APPS).filter(({kind, labels}) => kind === 'provider' && labels[0] === 'azurerm');
  expect(providers.length, 'provider "azurerm" in infra/container-apps').toBe(1);
  expect(providers[0].body).toMatch(/\blog_analytics_workspace\s*\{[^}]*\bpermanently_delete_on_destroy\s*=\s*true\b/);
});

test('E20 design: the README has the variables and the three risks that only a person can see in Azure', () => {
  const readme = readFileSync(README, 'utf8');
  const words = [
    'monthly_budget', 'budget_email', 'allowed_addresses', 'subscription_id', 'image', 'login_issuer', 'login_audience', 'location',
    'SUPERUSER', '403', 'Key Vault Secrets Officer',
  ];
  expect(words.filter((word) => !readme.includes(word)), 'not in infra/README.md').toEqual([]);
});

test('E20_AC6 the README says what it costs, the smallest budget, what stays, and how to see if the region has the database', () => {
  const readme = readFileSync(README, 'utf8');
  // 59 and 93: the total of a month in the story.
  const words = ['Standard_B1ms', 'list-skus', 'NetworkWatcherRG', 'northgate-state', 'Succeeded'];
  expect(words.filter((word) => !readme.includes(word)), 'not in infra/README.md').toEqual([]);
  expect(readme, 'the cost of a month').toMatch(/\b59\b[^\n]{0,20}\b93\b/);
  expect(readme, 'the currency of the cost').toMatch(/\bUSD\b|\bdollars?\b/i);
  const budget = readme.split(/\n\s*\n/).filter((paragraph) => /budget/i.test(paragraph));
  expect(budget.filter((paragraph) => /\b(at least|minimum|smallest|lowest)\b[^.|]*\b1\b/i.test(paragraph)), 'where it says that the smallest budget is 1').not.toEqual([]);
});

test('E20 design: the README does not restart a revision, which a new password does not need', () => {
  // The story also says "There is no `az containerapp revision restart`". That sentence is no instruction.
  expect(readFileSync(README, 'utf8')).not.toMatch(/(?<!\bno\s+`?(?:az\s+containerapp\s+)?)revision\s+restart/i);
});

test('E20_AC6 the README says what to do after an error, and raises no number for new passwords', () => {
  const readme = readFileSync(README, 'utf8');
  const words = ['already exists', 'cannot be destroyed', 'force-unlock', 'terraform destroy', 'az group delete --name northgate-state'];
  expect(words.filter((word) => !readme.includes(word)), 'not in infra/README.md').toEqual([]);
  expect(readme).not.toContain('password_version');
  const logs = commandsAnywhere(readme).filter(({name}) => name === 'az containerapp job logs show').map(({options}) => options);
  expect(logs, 'the logs of the migrations').toContainEqual({name: 'northgate-migrations', 'resource-group': 'northgate-container-apps', container: 'migrations'});
});

test('E20_AC6 the README prepares the state and the permissions, also for a second person or a second time', () => {
  const readme = readFileSync(README, 'utf8');
  const all = commands(readme);
  const init = all.find(({text}) => terraform('init').test(text) && text.includes('-backend-config'));
  expect(init?.text, 'the init of container-apps').toMatch(/ -reconfigure\b/);

  // From Azure: only the first person has the local state of bootstrap.
  const account = readme.replace(/\\\n/g, ' ').match(/\baccount=["']?\$\(([^\n)]*)\)/)?.[1] ?? 'no account=$(…)';
  expect(option(account), 'the name of the storage').toEqual({
    name: 'az storage account list', options: {'resource-group': 'northgate-state', query: '[0].name', output: 'tsv'},
  });

  const plan = all.findIndex(({text}) => terraform('plan').test(text));
  const roles = all.slice(0, plan).map(({text}) => option(text)).filter(({name, options}) => name === 'az role assignment create' && options.role === 'Key Vault Secrets Officer');
  expect(roles.length, 'commands before the first plan that give Key Vault Secrets Officer').toBeGreaterThan(0);
  for (const {options} of roles) {
    expect(options.scope, 'the whole subscription, because Key Vault does not exist yet').toMatch(/^\/subscriptions\/[^/]+$/);
  }
});

test('E20_AC6 "Start from zero" of the README deletes the environment without Terraform', () => {
  expect(wrongInStartFromZero(readFileSync(README, 'utf8'), ZERO)).toEqual([]);
});

const ZERO = [
  'az group delete --name northgate-container-apps',
  'az consumption budget delete --budget-name northgate-container-apps',
  'az storage blob delete --account-name "$account" --container-name tfstate --name container-apps.tfstate --auth-mode login',
  'az group exists --name northgate-container-apps-platform',
];
const ZERO_CASES: [string, string[], boolean][] = [
  ['the four commands', ZERO, true],
  ['the four commands, written in another way', [`${ZERO[0].replace('--name', '-n')} --yes`, ZERO[1], ZERO[2].replace(' --container-name ', ' \\\n  -c '), ZERO[3].replace('--name ', '--name=')], true],
  ['no budget', ZERO.filter((_, index) => index !== 1), false],
  ['no state', ZERO.filter((_, index) => index !== 2), false],
  ['the state before the environment', [ZERO[2], ZERO[0], ZERO[1], ZERO[3]], false],
  ['nobody looks at the second group', ZERO.slice(0, 3), false],
  ['the group of the state', [ZERO[0].replace('container-apps', 'state'), ...ZERO.slice(1)], false],
  ['the state with a key', [ZERO[0], ZERO[1], ZERO[2].replace(' --auth-mode login', ''), ZERO[3]], false],
  ['Terraform', ['terraform destroy', ...ZERO], false],
];

for (const [name, lines, good] of ZERO_CASES) {
  test(`E20_AC6 the check of "Start from zero" ${good ? 'accepts' : 'refuses'} ${name}`, () => {
    const wrong = wrongInStartFromZero(['## Start from zero', '', '```sh', ...lines, '```', '', 'The last one says `false`.', '', '## Cost', ''].join('\n'), ZERO);
    expect(wrong.length === 0, wrong.join('\n')).toBe(good);
  });
}

test('E20_AC6 the commands of the README create the budget and the job, run the migrations, and only then create the backend', () => {
  expect(wrongInTheSteps(readFileSync(README, 'utf8'))).toEqual([]);
});

const FIRST = `terraform plan -replace=terraform_data.passwords -target=azurerm_consumption_budget_subscription.monthly -target=azurerm_container_app_job.migrations -out a.tfplan
terraform apply a.tfplan`;
const JOB = `# Until it says Succeeded
az containerapp job start --name northgate-migrations --resource-group northgate-container-apps
az containerapp job execution list --name northgate-migrations --resource-group northgate-container-apps`;
const LAST = 'terraform plan -out b.tfplan\nterraform apply b.tfplan';
const STEPS: [string, string[], boolean][] = [
  ['the right order', [FIRST, JOB, LAST], true],
  ['the right order, written in another way', [
    FIRST.replaceAll('-target=', '\\\n  -target ').replace('-replace=', '-replace ').replace('-out a', "-out='a").replace('.tfplan\n', ".tfplan'\n"), JOB.replace(' --resource-group', ' \\\n  -g').replace('--name', '-n'), LAST], true],
  ['the backend before the migrations', [FIRST, LAST, JOB], false],
  ['the migrations before the job exists', [JOB, FIRST, LAST], false],
  ['everything at once, then the migrations', [LAST, JOB], false],
  ['only one target', [FIRST.replace(/ -target=\S+monthly/, ''), JOB, LAST], false],
  ['the backend as a third target', [FIRST.replace(' -out', ' -target=azurerm_container_app.api -out'), JOB, LAST], false],
  ['the first plan is not applied', [FIRST.split('\n')[0], JOB, LAST], false],
  ['the first plan is applied after the migrations', [FIRST.split('\n')[0], JOB, FIRST.split('\n')[1], LAST], false],
  ['another plan is applied', [FIRST, JOB, LAST.replace('apply b', 'apply a')], false],
  ['an apply without a plan before the migrations', [FIRST, 'terraform apply', JOB, LAST], false],
  ['nobody waits for the migrations', [FIRST, JOB.split('\n')[1], LAST], false],
  ['nobody looks at the executions', [FIRST, JOB.split('\n').slice(0, 2).join('\n'), LAST], false],
  ['the first plan without -replace, so a password that was refused is not written again', [FIRST.replace(/ -replace=\S+/, ''), JOB, LAST], false],
  ['the first plan replaces something else too', [FIRST.replace(' -out', ' -replace=azurerm_key_vault.main -out'), JOB, LAST], false],
  ['the last plan with -replace, so the migrations have another password', [FIRST, JOB, LAST.replace(' -out', ' -replace=terraform_data.passwords -out')], false],
  ['the last plan with another option', [FIRST, JOB, LAST.replace(' -out', ' -refresh=false -out')], false],
  ['a shorter way for a new image', [FIRST, JOB, LAST, LAST], false],
  ['the last plan has a target', [FIRST, JOB, LAST.replace(' -out', ' -target=azurerm_container_app.api -out')], false],
];

for (const [name, steps, good] of STEPS) {
  test(`E20_AC6 the check of the steps ${good ? 'accepts' : 'refuses'} ${name}`, () => {
    const text = ['```sh', 'terraform init -backend-config=key=example', ...steps, '```', ''].join('\n');
    const wrong = wrongInTheSteps(text);
    expect(wrong.length === 0, wrong.join('\n')).toBe(good);
  });
}

type Command = {text: string; at: number};

/**
 * What is wrong in the commands that create container-apps: the ones after its init, which gets the settings of the state.
 * They are the only way to create, to change and to go on after an error, so there is no other plan.
 */
function wrongInTheSteps(readme: string): string[] {
  const all = commands(readme);
  const init = all.findIndex(({text}) => terraform('init').test(text) && text.includes('-backend-config'));
  if (init < 0) {
    return ['No terraform init with -backend-config'];
  }
  const steps = all.slice(init + 1);
  const isPlan = ({text}: Command) => terraform('plan').test(text);
  const isApply = ({text}: Command) => terraform('apply').test(text);
  const isStart = ({text}: Command) => /^az containerapp job start\b/.test(text);
  const after = (from: number, wanted: (command: Command) => boolean) => steps.findIndex((command, index) => index > from && wanted(command));

  const first = after(-1, (command) => isPlan(command) || isApply(command) || isStart(command));
  if (first < 0 || !isPlan(steps[first])) {
    return ['The first step is not a terraform plan'];
  }
  const start = after(first, isStart);
  const last = after(start, isPlan);
  if (start < 0 || last < 0) {
    return ['No az containerapp job start after the first plan, or no terraform plan after it'];
  }
  const wrong: string[] = [];
  const options = ['-replace=terraform_data.passwords', '-target=azurerm_consumption_budget_subscription.monthly', '-target=azurerm_container_app_job.migrations'];
  if (planOptions(steps[first]).join(' ') !== options.join(' ')) {
    wrong.push(`The first plan does not have exactly the new passwords, the budget and the job: ${planOptions(steps[first]).join(' ')}`);
  }
  if (planOptions(steps[last]).length > 0) {
    wrong.push(`The last plan has more options than -out: ${planOptions(steps[last]).join(' ')}`);
  }
  if (steps.filter(isPlan).length !== 2) {
    wrong.push(`${steps.filter(isPlan).length} plans, and not only the ones of step 1 and step 3`);
  }
  if (!/ (--name|-n)[ =]northgate-migrations\b/.test(steps[start].text) || !/ (--resource-group|-g)[ =]northgate-container-apps(?![\w-])/.test(steps[start].text)) {
    wrong.push(`Another job: ${steps[start].text}`);
  }
  const seen = steps.slice(start + 1, last).map(({text}) => option(text)).filter(({name}) => name === 'az containerapp job execution list');
  if (!seen.some(({options: {name, 'resource-group': group}}) => name === 'northgate-migrations' && group === 'northgate-container-apps')) {
    wrong.push('Nobody looks at the executions of the job before the last step');
  }
  // Between a plan and the next step there is one apply, of the file of this plan, and nothing else that changes Azure.
  const next = after(last, (command) => isPlan(command) || isStart(command));
  for (const [plan, end] of [[first, start], [last, next < 0 ? steps.length : next]]) {
    const file = steps[plan].text.match(/ -out[ =](\S+\.tfplan)(?= |$)/)?.[1];
    const changes = steps.slice(plan + 1, end).filter((command) => isPlan(command) || isApply(command)).map(({text}) => text.split(' ').pop());
    if (file === undefined || changes.length !== 1 || changes[0] !== file) {
      wrong.push(`Not one apply of ${file ?? 'a file .tfplan'} after: ${steps[plan].text}`);
    }
  }
  if (!readme.slice(steps[first].at, steps[last].at).includes('Succeeded')) {
    wrong.push('Between the first step and the last one nobody waits for Succeeded');
  }
  return wrong;
}

function terraform(command: string): RegExp {
  return new RegExp(`^terraform (-chdir=\\S+ )?${command}\\b`);
}

/** The options of a plan without -out, sorted, each one as -name=value. */
function planOptions({text}: Command): string[] {
  const found = text.replace(/^terraform (-chdir=\S+ )?plan/, '').replace(/ (-\w[\w-]*) (?!-)/g, ' $1=');
  return found.split(' ').filter((word) => word !== '' && !word.startsWith('-out=')).sort();
}

const SHORT: Record<string, string> = {n: 'name', g: 'resource-group', o: 'output', c: 'container-name', y: 'yes'};

/** A command of az: its words, and its options with their long names. */
function option(text: string): {name: string; options: Record<string, string>} {
  const [name, ...rest] = text.replace(/["']/g, '').replace(/\s+/g, ' ').trim().split(/ --?(?=[a-z])/);
  return {name, options: Object.fromEntries(rest.map((part) => {
    const [, key, value] = part.match(/^([\w-]+)[ =]?(.*)$/)!;
    return [SHORT[key] ?? key, value];
  }))};
}

/** The commands of az in blocks of code and between ` in a sentence. */
function commandsAnywhere(readme: string): ReturnType<typeof option>[] {
  const inText = [...readme.replace(/^ *```[\s\S]*?^ *```/gm, '').matchAll(/`(az [^`]+)`/g)].map(([, text]) => text);
  return [...commands(readme).map(({text}) => text), ...inText].filter((text) => text.startsWith('az ')).map(option);
}

/** What is wrong in the section "Start from zero", which must work without Terraform and without its state. */
function wrongInStartFromZero(readme: string, commandsOfZero: string[]): string[] {
  // A heading, and not a comment in a block of code.
  const parts = readme.replace(/^ *```[\s\S]*?^ *```/gm, (block) => block.replace(/^#/gm, ' #')).split(/^(?=#{1,6} )/m);
  const section = parts.filter((part) => /^#+ .*start from zero/i.test(part));
  if (section.length !== 1) {
    return [`${section.length} sections with the name "Start from zero", and not one`];
  }
  const found = commands(section[0]).map(({text}) => option(text)).map(({name, options}) => {
    // It only leaves out the question.
    const {yes, ...others} = options;
    return JSON.stringify([name, Object.entries(others).sort()]);
  });
  const expected = commandsOfZero.map(option).map(({name, options}) => JSON.stringify([name, Object.entries(options).sort()]));
  const wrong = JSON.stringify(found) === JSON.stringify(expected) ? [] : [`Not the four commands in their order: ${found.join('\n')}`];
  if (!/\bfalse\b/.test(section[0])) {
    wrong.push('It does not say that the last command must answer false');
  }
  return wrong;
}

/** The commands of the blocks of code, each in one line and without quotes, and where each one is in the text. */
function commands(readme: string): Command[] {
  return [...readme.matchAll(/^ *```\w*\n([\s\S]*?)^ *```/gm)].flatMap((block) =>
    [...block[1].matchAll(/^ *(?:\$ )?((?:terraform|az) (?:[^\n]*\\\n)*[^\n]*)$/gm)].map((match) => ({
      text: match[1].replace(/\\\n/g, ' ').replace(/["']/g, '').replace(/\s+#.*$/, '').replace(/\s+/g, ' ').trim(),
      at: block.index + block[0].indexOf('\n') + 1 + match.index,
    })));
}

function find(kind: string, type: string, name: string): Block {
  const found = blocks(APPS).filter((block) => block.kind === kind && block.labels[0] === type && block.labels[1] === name);
  expect(found.length, `${kind} "${type}" "${name}" in infra/container-apps`).toBe(1);
  return found[0];
}

/** The name of what an argument refers to, which must be of the given kind. Written in the argument itself, not in a local value. */
function reference(kind: string, type: string, name: string, argument: string, expected: string): string {
  const value = find(kind, type, name).body.match(new RegExp(`^\\s*${argument}\\s*=\\s*(.+)$`, 'm'))?.[1] ?? 'nothing';
  expect(value, `${type}.${name}.${argument}`).toMatch(new RegExp(`^${expected.replaceAll('.', '\\.')}\\.\\w+[.[]`));
  return value.slice(expected.length + 1).match(/^\w+/)![0];
}

function write(path: string, text: string): void {
  mkdirSync(dirname(path), {recursive: true});
  writeFileSync(path, text);
}

/** A repository of its own with the files of this checkout. */
async function inOwnRepository(work: (folder: string) => Promise<void>): Promise<void> {
  const infra = new Infra();
  try {
    expect(existsSync(join(infra.path, 'infra')), 'the folder infra/').toBe(true);
    await git(infra.path, 'init', '--quiet');
    await git(infra.path, 'add', '--all');
    await work(infra.path);
  } finally {
    infra.delete();
  }
}
