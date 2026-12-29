import {existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {dirname, join} from 'node:path';
import {expect, test} from '@playwright/test';
import {execute} from '../checkout';
import {byName} from '../order';
import {type Block, blocks, FOLDERS, Infra, ROOT, source} from './infra';
import {filesInGit, forbiddenNames, forbiddenValues, git} from './repository';

/* What the text of extras/infra/ and Git say, without Docker. terraform test does not show a write-only value. */
const APPS = join(ROOT, 'extras/infra/container-apps');
const README = join(ROOT, 'extras/infra/README.md');
const AKS = join(ROOT, 'extras/infra/aks');
const AKS_README = join(AKS, 'README.md');
const AKS_LOGS = join(AKS, 'LOGS.md');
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
  expect(all.length, 'blocks in extras/infra/container-apps').toBeGreaterThan(0);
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

test('E20_AC4 extras/infra/ in Git has no ID, email, address or password', async () => {
  expect((await filesInGit(ROOT, 'extras/infra')).length, 'files of extras/infra/ in Git').toBeGreaterThan(0);
  expect(await forbiddenValues(ROOT)).toEqual([]);
});

test('E20_AC4 extras/infra/.gitignore ignores what Terraform writes and the values of a person, but not the lock file', async () => {
  await inOwnRepository(async (folder) => {
    // With the name of the plan that the README uses, if there is one.
    const plans = [...readFileSync(README, 'utf8').matchAll(/-out[= ]"?([\w./-]+)/g)].map(([, name]) => name);
    for (const part of FOLDERS) {
      for (const name of [
        'terraform.tfstate', 'terraform.tfstate.backup', 'terraform.tfstate.1700000000.backup', 'example.tfplan',
        'terraform.tfvars', 'example.auto.tfvars', '.terraform/environment', '.terraform/providers/example', ...plans,
      ]) {
        const result = await git(folder, 'check-ignore', '--verbose', '--no-index', join('extras/infra', part, name));
        expect(result.output, `${part}/${name}`).toMatch(/^extras\/infra\/(.+\/)?\.gitignore:/);
      }
      expect((await git(folder, 'check-ignore', '--no-index', `extras/infra/${part}/${LOCK}`)).code, `${part}/${LOCK}`).toBe(1);
    }
  });
});

const BAD_NAMES = [
  'extras/infra/container-apps/terraform.tfstate', 'extras/infra/container-apps/terraform.tfstate.backup', 'extras/infra/bootstrap/example.tfplan',
  'extras/infra/bootstrap/tfplan', 'extras/infra/container-apps/terraform.tfvars', 'extras/infra/container-apps/example.auto.tfvars',
  'extras/infra/container-apps/.terraform/environment', 'example/other.tfstate',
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
      write(join(folder, `extras/infra/bad-${index}.txt`), `${value}\n`);
    }
    for (const [index, value] of GOOD_VALUES.entries()) {
      write(join(folder, `extras/infra/good-${index}.txt`), `${value}\n`);
    }
    await git(folder, 'add', '--all', '--force');
    expect((await forbiddenNames(folder)).sort()).toEqual([...BAD_NAMES].sort());
    const found = (await forbiddenValues(folder)).filter((value) => !before.includes(value));
    expect(found.sort()).toEqual(BAD_VALUES.map((value, index) => `extras/infra/bad-${index}.txt: ${value}`).sort());
  });
});

for (const folder of FOLDERS) {
  test(`${folder === 'aks' ? 'E10_AC5' : 'E20_AC5'} ${folder} has exact versions, and its lock file in Git has the hashes for the five systems`, async () => {
    const text = source(join(ROOT, 'extras/infra', folder));
    expect(text).toMatch(/^\s*required_version\s*=\s*"(= ?)?1\.17\.3"/m);
    const versions = [...text.matchAll(/\bsource\s*=\s*"(?:registry\.terraform\.io\/)?(hashicorp\/\w+)"\s*\n\s*version\s*=\s*"([^"]+)"/g)]
      .map(([, name, version]) => `${name} ${version.replace(/^= ?/, '')}`);
    expect(versions.sort()).toEqual(PROVIDERS[folder].map((name) => `${name} ${HASHES[name].version}`));

    const file = `extras/infra/${folder}/${LOCK}`;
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
  expect(readFileSync(join(ROOT, 'extras/infra/Dockerfile'), 'utf8'))
    .toContain('hashicorp/terraform:1.17.3@sha256:6d6999dfef9c3b8c2e2b34bd13cd8c5f856b17565933d505c62add4893891a0f');
});

test('E20 design: later plans ignore the start of the budget and the zone of the database', () => {
  expect(find('resource', 'azurerm_consumption_budget_subscription', 'monthly').body).toMatch(/ignore_changes\s*=\s*\[[^\]]*\btime_period\b/);
  expect(find('resource', 'azurerm_postgresql_flexible_server', 'db').body).toMatch(/ignore_changes\s*=\s*\[[^\]]*\bzone\b/);
});

test('E20 design: only bootstrap has prevent_destroy, and container-apps gets the settings of its state from init', () => {
  expect(source(APPS)).not.toMatch(/prevent_destroy\s*=\s*true/);
  const state = join(ROOT, 'extras/infra/bootstrap');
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
  expect(providers.length, 'provider "azurerm" in extras/infra/container-apps').toBe(1);
  expect(providers[0].body).toMatch(/\blog_analytics_workspace\s*\{[^}]*\bpermanently_delete_on_destroy\s*=\s*true\b/);
});

test('E20 design: the README has the variables and the three risks that only a person can see in Azure', () => {
  const readme = readFileSync(README, 'utf8');
  const words = [
    'monthly_budget', 'budget_email', 'allowed_addresses', 'subscription_id', 'image', 'login_issuer', 'login_audience', 'location',
    'SUPERUSER', '403', 'Key Vault Secrets Officer',
  ];
  expect(words.filter((word) => !readme.includes(word)), 'not in extras/infra/README.md').toEqual([]);
});

test('E20_AC6 the README says what it costs, the smallest budget, what stays, and how to see if the region has the database', () => {
  const readme = readFileSync(README, 'utf8');
  // 59 and 93: the total of a month in the story.
  const words = ['Standard_B1ms', 'list-skus', 'NetworkWatcherRG', 'northgate-state', 'Succeeded'];
  expect(words.filter((word) => !readme.includes(word)), 'not in extras/infra/README.md').toEqual([]);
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
  expect(words.filter((word) => !readme.includes(word)), 'not in extras/infra/README.md').toEqual([]);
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

test('E10_AC5 aks is only its group, the cluster and the budget, without a role, an address, another pool or a script', async () => {
  const all = blocks(AKS);
  expect(all.filter(({kind}) => kind === 'resource' || kind === 'module' || kind === 'ephemeral').map(({labels}) => labels.join('.')).sort()).toEqual([
    'azurerm_consumption_budget_subscription.monthly', 'azurerm_kubernetes_cluster.aks', 'azurerm_log_analytics_workspace.logs',
    'azurerm_monitor_data_collection_rule.logs', 'azurerm_monitor_data_collection_rule_association.logs', 'azurerm_resource_group.aks',
  ]);
  // The three of S62 exist only with a switch that is off. aks-logs.spec.ts looks at the plan without it.
  const ofLogs = all.filter(({kind, labels}) => kind === 'resource' && labels[1] === 'logs');
  expect(ofLogs.filter(({body}) => !/^ {2}count\s*=.*\bvar\.logs\b/m.test(body)).map(({labels}) => labels[0]), 'always created').toEqual([]);
  expect(all.find(({kind, labels}) => kind === 'variable' && labels[0] === 'logs')?.body, 'the variable logs').toMatch(/^ {2}default\s*=\s*false$/m);
  expect(all.filter(({kind}) => kind === 'variable').map(({labels}) => labels[0]).sort())
    .toEqual(['allowed_addresses', 'budget_email', 'kubernetes_version', 'location', 'logs', 'machine_type', 'monthly_budget', 'subscription_id']);
  expect((await filesInGit(ROOT, 'extras/infra')).filter((file) => file.endsWith('.sh')), 'scripts of extras/infra/').toEqual(['extras/infra/check.sh']);
});

test('E10_AC3 no output and no local file of Terraform has an access file of the cluster', () => {
  const text = source(AKS);
  expect(text, 'the cluster in extras/infra/aks').toContain('resource "azurerm_kubernetes_cluster" "aks"');
  // kube_config, kube_config_raw, kube_admin_config and kube_admin_config_raw of the resource, or of its data.
  expect(text).not.toMatch(/\bkube_(admin_)?config/);
  const outputs = blocks(AKS).filter(({kind}) => kind === 'output');
  expect(outputs.filter(({body}) => /\bazurerm_kubernetes_cluster\.\w+(?!\w|\.\w)/.test(body)).map(({labels}) => labels[0]), 'outputs with the whole cluster').toEqual([]);
});

test('E10_AC5 aks gets the settings of its state from init, can be deleted, and keeps the start of the budget', () => {
  const text = source(AKS);
  // Without settings: they name the storage of a person.
  expect(text).toMatch(/^\s*backend "azurerm" \{\s*\}/m);
  expect(text).not.toMatch(/prevent_destroy\s*=\s*true/);
  // The provider refuses to delete a group that has something in it, so a lost cluster is an error and not a surprise.
  expect(text).not.toMatch(/prevent_deletion_if_contains_resources\s*=\s*false/);
  const budget = blocks(AKS).find(({kind, labels}) => kind === 'resource' && labels.join('.') === 'azurerm_consumption_budget_subscription.monthly');
  expect(budget?.body, 'the budget: a plan of the next month says No changes').toMatch(/ignore_changes\s*=\s*\[[^\]]*\btime_period\b/);
});

test('E10_AC5 the image of check.sh gets no state, plan, value of a person or .terraform of the three folders', async () => {
  test.setTimeout(5 * 60_000);
  const infra = new Infra();
  const own = mkdtempSync(join(tmpdir(), 'northgate-context-'));
  try {
    const never = ['terraform.tfstate', 'terraform.tfstate.backup', 'terraform.tfstate.1700000000.backup', 'aks.tfplan', 'terraform.tfvars', 'example.auto.tfvars', 'example.tfvars.json', '.terraform/environment'];
    for (const file of FOLDERS.flatMap((folder) => never.map((name) => `${folder}/${name}`))) {
      infra.write(file, 'example\n');
    }
    const image = readFileSync(join(ROOT, 'extras/infra/Dockerfile'), 'utf8').match(/^FROM (\S+)/m)?.[1];
    // The time, so that Docker does not answer with a result that it kept, which has no text.
    writeFileSync(join(own, 'Dockerfile'), `FROM ${image}\nWORKDIR /context\nCOPY . .\nRUN --network=none echo ${Date.now()} && find . -type f | sed 's/^/FOUND /'\n`);
    const result = await execute('docker', ['build', '--progress=plain', '--output', 'type=cacheonly', '--file', join(own, 'Dockerfile'), join(infra.path, 'extras/infra')]);
    expect(result.code, result.output).toBe(0);
    const found = [...result.output.matchAll(/ FOUND \.\/(\S+)/g)].map(([, file]) => file);
    expect(found, 'the files of Git are there').toEqual(expect.arrayContaining(FOLDERS.flatMap((folder) => [`${folder}/versions.tf`, `${folder}/${LOCK}`])));
    expect(found.filter((file) => never.some((name) => file.endsWith(`/${name}`)))).toEqual([]);
  } finally {
    rmSync(own, {recursive: true, force: true});
    infra.delete();
  }
});

test('E10_AC6 the README of aks registers the services, and looks at the machine, the CPUs and the version before creating', () => {
  const readme = readFileSync(AKS_README, 'utf8');
  const services = codeBlocks(readme).filter(({text}) => /\baz provider register --namespace\b.* --wait\b/.test(text));
  expect(services, 'blocks that register the services').toHaveLength(1);
  expect([...services[0].text.matchAll(/\bMicrosoft\.\w+/g)].map(([name]) => name).sort())
    .toEqual(['Microsoft.Compute', 'Microsoft.Consumption', 'Microsoft.ContainerService', 'Microsoft.Network', 'Microsoft.Storage']);

  const all = commands(readme);
  const before = all.slice(0, all.findIndex(({text}) => terraform('init').test(text))).map(({text}) => option(text));
  for (const command of [
    'az vm list-skus --location spaincentral --resource-type virtualMachines --size Standard_D4s_v5 --output table',
    'az vm list-usage --location spaincentral --output table',
    'az aks get-versions --location spaincentral --output table',
  ]) {
    expect(before, 'commands before terraform init').toContainEqual(option(command));
  }
  const words = ['Standard_D4as_v5', 'machine_type', 'kubernetes_version', 'location', '1.37', 'Restrictions', 'Total Regional vCPUs'];
  expect(words.filter((word) => !readme.includes(word)), 'not in extras/infra/aks/README.md').toEqual([]);
});

test('E10_AC6 the README of aks has one plan and the apply of that plan, after an init with the state of aks', () => {
  expect(wrongInTheTwoCommands(readFileSync(AKS_README, 'utf8'))).toEqual([]);
});

const INIT = `cd "$(git rev-parse --show-toplevel)/extras/infra/aks"
account=$(az storage account list --resource-group northgate-state --query '[0].name' --output tsv)
terraform init -reconfigure \\
  -backend-config=resource_group_name=northgate-state \\
  -backend-config="storage_account_name=$account" \\
  -backend-config=container_name=tfstate \\
  -backend-config=key=aks.tfstate \\
  -backend-config=use_azuread_auth=true`;
const TWO = 'terraform plan -out aks.tfplan\nterraform apply aks.tfplan';
const TWO_CASES: [string, string, string, string, boolean][] = [
  ['the two commands', INIT, TWO, '', true],
  ['the two commands, written in another way', INIT.replace('=container_name', ' container_name'), TWO.replace('-out ', '-out='), 'Read `terraform plan` before.', true],
  ['no init', '', TWO, '', false],
  ['the init after the plan', TWO, INIT, '', false],
  ['an init without -reconfigure', INIT.replace(' -reconfigure', ''), TWO, '', false],
  ['the state of container-apps', INIT.replace('aks.tfstate', 'container-apps.tfstate'), TWO, '', false],
  ['a storage that somebody writes', INIT.replace('$account"', 'example"'), TWO, '', false],
  ['a storage that is not from Azure', INIT.replace(/^account=.*$/m, 'account=example'), TWO, '', false],
  ['an init in another folder', INIT.replace('extras/infra/aks', 'extras/infra/container-apps'), TWO, '', false],
  ['a plan with a target', INIT, TWO.replace(' -out', ' -target=azurerm_kubernetes_cluster.aks -out'), '', false],
  ['a plan that does not read Azure', INIT, TWO.replace(' -out', ' -refresh=false -out'), '', false],
  ['a plan that is not applied', INIT, TWO.split('\n')[0], '', false],
  ['an apply without its plan', INIT, TWO.replace(' aks.tfplan\nterraform apply aks.tfplan', ' aks.tfplan\nterraform apply'), '', false],
  ['the apply of another plan', INIT, TWO.replace('apply aks', 'apply old'), '', false],
  ['the apply before the plan', INIT, TWO.split('\n').reverse().join('\n'), '', false],
  ['the two commands twice', INIT, `${TWO}\n${TWO}`, '', false],
  ['a shorter way in a sentence', INIT, TWO, 'Or `terraform apply -auto-approve`.', false],
];

for (const [name, init, steps, sentence, good] of TWO_CASES) {
  test(`E10_AC6 the check of the two commands ${good ? 'accepts' : 'refuses'} ${name}`, () => {
    const wrong = wrongInTheTwoCommands(['```sh', init, '```', '', '```sh', steps, '```', '', sentence, ''].join('\n'));
    expect(wrong.length === 0, wrong.join('\n')).toBe(good);
  });
}

test('E10_AC6 the README of aks deletes with a question, and then a person sees that both groups are gone', () => {
  expect(wrongInDeleteOfAks(readFileSync(AKS_README, 'utf8'))).toEqual([]);
});

const SEEN = ['az group exists --name northgate-aks', 'az group exists --name northgate-aks-nodes'];
const DELETE_CASES: [string, string[], string[], string, boolean][] = [
  ['terraform destroy and then both groups', ['terraform destroy'], SEEN, '`false`', true],
  ['the groups in the other order and written in another way', ['terraform destroy'], [SEEN[1].replace('--name', '-n'), SEEN[0]], 'false', true],
  ['no terraform destroy', [], SEEN, '`false`', false],
  ['terraform destroy without its question', ['terraform destroy -auto-approve'], SEEN, '`false`', false],
  ['a question that swallows the next command', ['terraform destroy', SEEN[0]], SEEN, '`false`', false],
  ['only the first group', ['terraform destroy'], SEEN.slice(0, 1), '`false`', false],
  ['only the second group', ['terraform destroy'], SEEN.slice(1), '`false`', false],
  ['the groups before terraform destroy', SEEN, ['terraform destroy'], '`false`', false],
  ['nobody says which answer is good', ['terraform destroy'], SEEN, 'Look at both.', false],
];

for (const [name, first, second, text, good] of DELETE_CASES) {
  test(`E10_AC6 the check of "Delete" ${good ? 'accepts' : 'refuses'} ${name}`, () => {
    const wrong = wrongInDeleteOfAks(['## Delete', '', '```sh', ...first, '```', '', 'Then:', '', '```sh', ...second, '```', '', text, '', '## Cost', ''].join('\n'));
    expect(wrong.length === 0, wrong.join('\n')).toBe(good);
  });
}

const AKS_ZERO = [
  'az group delete --name northgate-aks',
  'az consumption budget delete --budget-name northgate-aks',
  'az storage blob delete --account-name "$account" --container-name tfstate --name aks.tfstate --auth-mode login',
  'az group exists --name northgate-aks-nodes',
];

test('E10_AC6 "Start from zero" of aks deletes only its own group, budget and state, without Terraform', () => {
  const readme = readFileSync(AKS_README, 'utf8');
  expect(wrongInStartFromZero(readme, AKS_ZERO)).toEqual([]);
  // From any folder and in a new terminal: the account comes from Azure in the same block.
  const block = codeBlocks(readme).find(({text}) => text.includes('az storage blob delete'));
  expect(accountIn(block?.text ?? '')).toEqual(option(ACCOUNT));
  // The state that a run holds which was cut off.
  expect(commandsAnywhere(readme)).toContainEqual(option('az storage blob lease break --account-name "$account" --container-name tfstate --blob-name aks.tfstate --auth-mode login'));
  const deletes = commandsAnywhere(readme).filter(({name}) => /\b(delete|break)$/.test(name));
  expect(deletes.filter((command) => JSON.stringify(command).includes('container-apps')), 'commands that delete the other environment').toEqual([]);
});

test('E10_AC6 the README of aks says what to do after an error, also if only the budget is refused', () => {
  const readme = readFileSync(AKS_README, 'utf8');
  const words = ['already exists', 'terraform force-unlock', 'terraform destroy', 'terraform.tfvars', '403'];
  expect(words.filter((word) => !readme.includes(word)), 'not in extras/infra/aks/README.md').toEqual([]);
  const budget = option('az consumption budget delete --budget-name northgate-aks');
  const zero = section(readme, /start from zero/i);
  expect(commandsAnywhere(readme.replace(zero, '')), 'outside of "Start from zero"').toContainEqual(budget);
});

test('E10_AC6 the README of aks says what a day and a month cost, and what stays', () => {
  const readme = readFileSync(AKS_README, 'utf8');
  const words = ['USD', 'NetworkWatcherRG', 'northgate-state', 'Standard_D4s_v5'];
  expect(words.filter((word) => !readme.includes(word)), 'not in extras/infra/aks/README.md').toEqual([]);
  expect(readme, 'the cost of a day').toMatch(/\b6\b[^\n.]{0,10}\b8\b/);
  expect(readme, 'the cost of a month').toMatch(/\b190\b[^\n.]{0,10}\b225\b/);
});

test('E10_AC5 the access file of a person is only in a folder that Git ignores, and has the login of Entra ID', async () => {
  const lines = codeBlocks(readFileSync(AKS_README, 'utf8')).flatMap(({text}) => text.replace(/\\\n/g, ' ').split('\n')).map((line) => line.trim().replace(/["']/g, '').replace(/\s+/g, ' '));
  const file = lines.map((line) => line.match(/^file=\$\(git rev-parse --show-toplevel\)\/(\S+)$/)?.[1]).find((name) => name !== undefined);
  expect(file, 'file=… in extras/infra/aks/README.md').toBeDefined();
  expect((await git(ROOT, 'check-ignore', '--no-index', file!)).code, `Git ignores ${file}`).toBe(0);

  const at = (pattern: RegExp) => lines.findIndex((line) => pattern.test(line));
  const steps = [
    at(/^az role assignment create .*--role Azure Kubernetes Service RBAC Cluster Admin .*--scope \$\(az aks show /),
    lines.findIndex((line) => JSON.stringify(option(line)) === JSON.stringify(option('az aks get-credentials --resource-group northgate-aks --name northgate --file $file --overwrite-existing'))),
    at(/^kubelogin convert-kubeconfig (?=.*--login azurecli\b)(?=.*--kubeconfig \$file\b)/),
    at(/^kubectl --kubeconfig[ =]\$file get nodes$/),
  ];
  expect(steps, 'the role, the file, its login and the machine').not.toContain(-1);
  expect(steps).toEqual([...steps].sort((a, b) => a - b));
});

test('E10_AC7 the README of extras/infra/ deletes the group of the state in one place, after both environments are gone', () => {
  expect(wrongInTheStateToo(readFileSync(README, 'utf8'))).toEqual([]);
});

test('E10_AC7 the README of extras/infra/ names both environments before the storage or the subscription changes, and looks after terraform destroy', () => {
  const readme = readFileSync(README, 'utf8');
  expect(readme, 'a link to the README of aks').toMatch(/\]\((\.\/)?aks\/README\.md\)/);
  const prepare = section(readme, /prepare/i).split(/\n\s*\n/).filter((paragraph) => paragraph.includes('cannot be destroyed'));
  expect(prepare, 'the paragraph of "Prepare" about an error of bootstrap').toHaveLength(1);
  expect(prepare[0]).toMatch(/northgate-container-apps\b[\s\S]*northgate-aks\b/);
  const note = readme.split('\n').filter((line) => /^\s*- `subscription_id`/.test(line));
  expect(note, 'the note about subscription_id').toHaveLength(1);
  expect(note[0]).toMatch(/\bboth\b|northgate-aks|`aks/);
  // The state can be lost, and then terraform destroy says that there is nothing.
  const remove = section(readme, /delete/i);
  const between = remove.slice(remove.indexOf('terraform destroy'), Math.max(0, ...codeBlocks(remove).filter(({text}) => looksAt(text, BOTH)).map(({at}) => at)));
  expect(commandsAnywhere(between), 'after terraform destroy, before the state').toContainEqual(option('az group exists --name northgate-container-apps'));
  expect(between).toMatch(/\bfalse\b/);
});

test('S44_AC8 S53_AC4 the READMEs of extras/infra/ say what was seen in Azure, and nowhere that nothing was applied', async () => {
  // Without the marks of code, which do not change what a person reads.
  const readmes = Object.fromEntries((await filesInGit(ROOT, 'extras/infra/*README.md'))
    .map((file) => [file, readFileSync(join(ROOT, file), 'utf8').replaceAll('`', '').replace(/\s+/g, ' ')]));
  expect(Object.keys(readmes)).toEqual(expect.arrayContaining(['extras/infra/README.md', 'extras/infra/aks/README.md']));
  const nothing = /nothing here has been applied/i;
  expect('**Nothing here has been applied to Azure yet.**').toMatch(nothing);
  expect(Object.keys(readmes).filter((file) => nothing.test(readmes[file])), 'says that nothing was applied').toEqual([]);

  const missing = (file: string, ...sentences: string[]) => sentences.filter((sentence) => !readmes[file].includes(sentence));
  expect(missing('extras/infra/README.md',
    // Without the full stop: that it was deleted again can follow.
    '**container-apps/ has not been applied to Azure yet.** aks/ was created and deleted twice, on 2026-12-26 and on 2026-12-28, '
      + 'and created once more on 2026-12-28 for the application')).toEqual([]);
  expect(missing('extras/infra/aks/README.md',
    '**Tried twice in Azure.** On 2026-12-26: created in 5 min 23 s, a second plan without changes, deleted in 5 min 59 s. '
      + 'On 2026-12-28, to try an access token ([E34](../../../prueba/especificacion/stories/E34.md)): created in 6 minutes, deleted in 5. '
      + 'The same day once more, for the application: created in 4 min 54 s',
    'It takes 5 to 10 minutes.',
    'two groups, and both are expected: northgate-state, which container-apps uses too, and NetworkWatcherRG, which Azure creates by itself and which costs nothing.',
    'Also the registered services,',
    'On 2026-12-26 Azure accepted the budget and had the machine Standard_D4s_v5.',
    'Another subscription or another day can answer differently: look first ("Before creating").',
    'AKS turned on LocalDNS by itself, with Kubernetes 1.37.2.',
    'pods then find no names until a rule opens port 53 of the machine: see "Names" in the story',
    '](../../../prueba/especificacion/stories/E11.md)')).toEqual([]);
  // What these sentences replace.
  const old = [
    'It takes some minutes.', 'perhaps the group NetworkWatcherRG', 'Only Azure can show if the budget accepts',
    'aks/ was created and deleted once, on 2026-12-26.', '**Tried once in Azure, on 2026-12-26:**',
  ];
  const still = ['extras/infra/README.md', 'extras/infra/aks/README.md'].flatMap((file) => old.filter((sentence) => readmes[file].includes(sentence)).map((sentence) => `${file}: ${sentence}`));
  expect(still, 'is still there').toEqual([]);
});

test('E10_AC7 the README of aks never deletes the group of the state', () => {
  const readme = readFileSync(AKS_README, 'utf8');
  expect(readme).toContain('northgate-state');
  expect(deletesOfTheState(readme)).toEqual([]);
});

const BOTH = ['northgate-container-apps', 'northgate-aks'];
const LOOK = BOTH.map((group) => `az group exists --name ${group}`);
const REMOVE = 'az group delete --name northgate-state';
const block = (...lines: string[]) => ['```sh', ...lines, '```'].join('\n');
const STATE_CASES: [string, string, string, boolean][] = [
  ['one place after both groups', 'Delete the state as in "The state too".', `${block(...LOOK)}\n\nBoth must say \`false\`. Then \`${REMOVE}\`.`, true],
  ['the answer before the block, and the command in a block of its own', '', `Both must say \`false\`:\n\n${block(...LOOK)}\n\nThen:\n\n${block(REMOVE.replace('--name', '-n'))}`, true],
  ['the text of before aks', `Without that group: \`${REMOVE}\`, delete \`terraform.tfstate\` here, start again.`, `**The state too,** only when the environment is gone: \`${REMOVE}\`, and delete \`extras/infra/bootstrap/terraform.tfstate\` if it is there.`, false],
  ['a second place in a sentence', `Or \`${REMOVE}\`.`, `${block(...LOOK)}\n\nBoth must say \`false\`. Then \`${REMOVE}\`.`, false],
  ['a second place in a block, with --yes', block(`${REMOVE} --yes`), `${block(...LOOK)}\n\nBoth must say \`false\`. Then \`${REMOVE}\`.`, false],
  ['one place that is not in "Delete"', `${block(...LOOK)}\n\nBoth must say \`false\`. Then \`${REMOVE}\`.`, '', false],
  ['no place', '', `${block(...LOOK)}\n\nBoth must say \`false\`.`, false],
  ['only one environment', '', `${block(LOOK[0])}\n\nIt must say \`false\`. Then \`${REMOVE}\`.`, false],
  ['the machines of aks and not its group', '', `${block(LOOK[0], `${LOOK[1]}-nodes`)}\n\nBoth must say \`false\`. Then \`${REMOVE}\`.`, false],
  ['both groups after deleting', '', `\`${REMOVE}\`. Then:\n\n${block(...LOOK)}\n\nBoth must say \`false\`.`, false],
  ['all in one block, so nobody reads the answers', '', `Both must say \`false\`:\n\n${block(...LOOK, REMOVE)}`, false],
  ['nobody says which answer is good', '', `${block(...LOOK)}\n\nThen \`${REMOVE}\`.`, false],
];

for (const [name, prepare, remove, good] of STATE_CASES) {
  test(`E10_AC7 the check of the group of the state ${good ? 'accepts' : 'refuses'} ${name}`, () => {
    const wrong = wrongInTheStateToo(`## Prepare\n\n${prepare}\n\n## Delete\n\n${remove}\n\n## Cost\n`);
    expect(wrong.length === 0, wrong.join('\n')).toBe(good);
  });
}

test('E13_AC11 the variables of container-apps are the seven of before and the region', () => {
  const variables = blocks(APPS).filter(({kind}) => kind === 'variable');
  expect(variables.map(({labels: [name]}) => name).sort(byName)).toEqual([
    'allowed_addresses', 'budget_email', 'image', 'location', 'login_audience', 'login_issuer', 'monthly_budget', 'subscription_id',
  ]);
});

test('E13_AC12 the README looks for the public image of CI without a login, and takes the digest of amd64, before the first plan', () => {
  const readme = readFileSync(README, 'utf8');
  expect(wrongInTheImage(readme)).toEqual([]);
  // What to do while the package is private.
  expect(section(readme, /prepare/i)).toMatch(/\]\((\.\.\/)+prueba\/especificacion\/stories\/E08\.md(#[^)]*)?\)/);
});

const LOOK_AT_IMAGE = `commit=$(git rev-parse HEAD)
repository=ghcr.io/<owner>/<repository>/api
docker logout ghcr.io
docker buildx imagetools inspect "$repository:main-$commit-amd64" --format '{{.Manifest.Digest}} {{.Manifest.MediaType}}'`;
const [NAMES, LOGOUT_OF_GHCR, INSPECT] = LOOK_AT_IMAGE.split(/\n(?=docker)/);
const IMAGE_CASES: [string, string[], boolean][] = [
  ['the commands of the story', [LOOK_AT_IMAGE, FIRST], true],
  ['the commands in blocks of their own', [NAMES, LOGOUT_OF_GHCR, INSPECT, FIRST], true],
  ['the commands, written in another way', [NAMES.replace('repository=', 'image='), LOGOUT_OF_GHCR,
    'docker buildx imagetools inspect \\\n  --format "{{.Manifest.Digest}}" "${image}:main-${commit}-amd64"', FIRST], true],
  ['no format, which also prints the digest', [NAMES, LOGOUT_OF_GHCR, INSPECT.replace(/ --format.*/, ''), FIRST], true],
  ['the address written in the command', [NAMES, LOGOUT_OF_GHCR, INSPECT.replace('$repository', 'ghcr.io/<owner>/<repository>/api'), FIRST], true],
  ['nobody logs out', [NAMES, INSPECT, FIRST], false],
  ['the logout of another registry', [NAMES, LOGOUT_OF_GHCR.replace(' ghcr.io', ''), INSPECT, FIRST], false],
  ['the logout after looking', [NAMES, INSPECT, LOGOUT_OF_GHCR, FIRST], false],
  ['a login between the two', [NAMES, LOGOUT_OF_GHCR, 'docker login ghcr.io', INSPECT, FIRST], false],
  ['nobody looks at the image', [NAMES, LOGOUT_OF_GHCR, FIRST], false],
  ['the image after the first plan', [FIRST, LOOK_AT_IMAGE], false],
  ['the index of all processors', [LOOK_AT_IMAGE.replace('-amd64', ''), FIRST], false],
  ['the image of the Mac', [LOOK_AT_IMAGE.replace('-amd64', '-arm64'), FIRST], false],
  ['a tag that moves', [LOOK_AT_IMAGE.replace('main-$commit-amd64', 'main-amd64'), FIRST], false],
  ['the image of the page', [LOOK_AT_IMAGE.replace('/api', '/web'), FIRST], false],
  ['an image of another registry', [LOOK_AT_IMAGE.replace('=ghcr.io/', '=registry.example.com/'), FIRST], false],
  ['only the type of the image', [LOOK_AT_IMAGE.replace('{{.Manifest.Digest}} ', ''), FIRST], false],
  ['the index too, after the right one', [LOOK_AT_IMAGE, INSPECT.replace('-amd64', ''), FIRST], false],
];

for (const [name, parts, good] of IMAGE_CASES) {
  test(`E13_AC12 the check of the image ${good ? 'accepts' : 'refuses'} ${name}`, () => {
    const wrong = wrongInTheImage(parts.map((part) => `${block(part)}\n`).join('\n'));
    expect(wrong.length === 0, wrong.join('\n')).toBe(good);
  });
}

test('E13_AC12 no file of Git below extras/infra/ names a registry in Azure', async () => {
  const files = await filesInGit(ROOT, 'extras/infra');
  expect(files).toEqual(expect.arrayContaining(['extras/infra/README.md', 'extras/infra/container-apps/container-apps.tf']));
  const named = files.flatMap((file) => registriesInAzure(readFileSync(join(ROOT, file), 'utf8')).map((name) => `${file}: ${name}`));
  expect(named).toEqual([]);

  expect(registriesInAzure('image = "acr1.azurecr.io/api"\naz acr login\n  role = "AcrPull"\n--name northgate-registry\nMicrosoft.ContainerRegistry\nazurerm_container_registry'))
    .toEqual(['azurecr', 'az acr', 'AcrPull', 'northgate-registry', 'ContainerRegistry', 'container_registry']);
  expect(registriesInAzure('ghcr.io/<owner>/<repository>/api, a public registry, registry.terraform.io')).toEqual([]);
});

test('E13_AC12 the README no longer says that the migrations fail, and names what a superuser is still needed for', () => {
  const readme = readFileSync(README, 'utf8');
  expect(readme).not.toMatch(/migrations of today/i);
  expect(readme).not.toMatch(/until E13|E13 corrects|\(E13\)/);
  const risks = section(readme, /risks/i);
  expect(risks.split('\n').filter((line) => line.includes('SUPERUSER')), 'lines of "Risks" with SUPERUSER').toHaveLength(1);
  expect(readme.replace(risks, ''), 'outside of "Risks"').not.toContain('SUPERUSER');
  // The reasons for Failed that are left still need this.
  expect(commandsAnywhere(readme).map(({name}) => name)).toContain('az containerapp job logs show');
});

test('E13_AC12 the first rule sends a short problem back to the three steps, and only a lasting one to "Start from zero"', () => {
  const [first, second] = rules(readFileSync(README, 'utf8'));
  for (const word of ['timeout', '429', '5xx', 'wait', 'three steps']) {
    expect(first.toLowerCase(), 'rule 1').toContain(word);
  }
  expect(second, 'rule 2').toContain('Start from zero');
  expect(second, 'rule 2').toContain('already exists');
  expect(second, 'rule 2 is not for a budget that exists').toMatch(/budget/i);
});

test('E13_AC12 a budget that already exists is deleted alone, without "Start from zero"', () => {
  const readme = readFileSync(README, 'utf8');
  const budget = option('az consumption budget delete --budget-name northgate-container-apps');
  expect(commandsAnywhere(readme.replace(section(readme, /start from zero/i), '')), 'outside of "Start from zero"').toContainEqual(budget);
});

test('E13_AC12 "Start from zero" goes to "Prepare" when the group of the state is gone too', () => {
  const zero = section(readFileSync(README, 'utf8'), /start from zero/i);
  expect(zero.split('\n').filter((line) => line.includes('northgate-state') && line.includes('Prepare')), 'the line about northgate-state').toHaveLength(1);
});

test('E13_AC12 "Delete" looks at the subscription before its first command', () => {
  const remove = section(readFileSync(README, 'utf8'), /delete/i);
  const at = (text: string) => remove.indexOf(text);
  expect(at('az account show'), 'az account show in "Delete"').toBeGreaterThanOrEqual(0);
  expect(at('subscription_id'), 'subscription_id in "Delete"').toBeGreaterThanOrEqual(0);
  expect(at('az account show')).toBeLessThan(at('az group exists --name northgate-container-apps'));
});

for (const [name, path] of [['extras/infra/', README], ['aks', AKS_README]]) {
  test(`E13_AC12 the README of ${name} saves a state that Terraform could not save, before another apply`, () => {
    const text = readFileSync(path, 'utf8').replace(/\s+/g, ' ');
    const push = text.indexOf('terraform state push errored.tfstate');
    expect(push, 'terraform state push errored.tfstate').toBeGreaterThanOrEqual(0);
    expect(text.slice(push, push + 400), 'after it').toMatch(/\bapply\b/);
  });
}

test('E13_AC12 the README says what the image and the login are for Entra ID', () => {
  const readme = readFileSync(README, 'utf8');
  const variables = section(readme, /variables/i);
  const row = (name: string) => variables.split('\n').filter((line) => line.startsWith('|') && line.includes(`\`${name}\``)).join('\n');
  expect(row('image')).toContain('ghcr.io/');
  expect(row('image')).toContain('linux/amd64');
  expect(row('image')).toMatch(/without a login/);
  expect(row('login_issuer')).toContain('/v2.0');
  expect(row('login_audience')).toContain('northgate-api');
  expect(row('login_issuer') + row('login_audience')).not.toMatch(/not get them/);
  // The descriptions that Terraform shows.
  expect(readFileSync(join(APPS, 'variables.tf'), 'utf8')).not.toMatch(/not get them/);
});

test('E13_AC12 the README finds the reason of a failed migration in the long line of the log, and says when "Start from zero" helps', () => {
  const readme = readFileSync(README, 'utf8');
  const steps = section(readme, /create, change/i);
  // Four spaces before the colon, as Flyway writes it: with one, the search of the terminal finds nothing.
  expect(steps, 'what a person searches').toContain('`Message    :`');
  const queries = [...readme.matchAll(/^ *```kusto\n([\s\S]*?)^ *```/gm)].map(([, text]) => text.replace(/^ +/gm, ''));
  expect(queries, 'queries for the logs that are left').toHaveLength(1);
  expect(queries[0]).toMatch(/^ContainerAppConsoleLogs_CL\n/);
  // Its expression finds only the reason, in a line with the form that the tests of the migrations have seen.
  const expression = /extract\(@"([^"]+)", 1, Log_s\)/.exec(queries[0])?.[1] ?? 'no expression';
  const reason = 'ERROR: permission denied to alter role: Only roles with the REPLICATION attribute may change the REPLICATION attribute.';
  const line = JSON.stringify({level: 'ERROR', message: `Script beforeMigrate.sql failed\nError Code : 0\nMessage    : ${reason}\nLocation   : db/migration\nLine       : 11`});
  expect(new RegExp(expression).exec(line)?.[1]).toBe(reason);

  // The sentence of each reason that names "Start from zero".
  const [zero, never] = ['permission denied to alter role', 'permission denied for schema public'].map((text) =>
    readme.split(/\n(?=\s*(?:\||-|\d+\.|$))/).filter((part) => part.includes(text) && part.includes('Start from zero'))
      .map((part) => part.replace(/\s+/g, ' ').split(/(?<=[.|]) /).filter((sentence) => sentence.includes('Start from zero')).join(' ')));
  expect(zero, 'where a new server helps').toEqual([expect.not.stringMatching(/\bnot\b/)]);
  expect(never, 'where it does not help').toEqual([expect.stringMatching(/\bnot\b/)]);
});

/** The points of a list and the rows of a table, each in one line. */
const pointsOf = (text: string) => text.split(/\n(?=\s*(?:- |\||\d+\. )|\s*\n)/).map((point) => point.replace(/\s+/g, ' ').trim());

test('E13_AC12 the README names the two settings of northgate-api that the login needs', () => {
  const needed = pointsOf(section(readFileSync(README, 'utf8'), /what a person needs/i));
  // Without it Entra ID gives tokens of version 1, and the API refuses all of them.
  expect(needed.filter((point) => /`requestedAccessTokenVersion`.{0,40}`2`/.test(point) && point.includes('northgate-api')), 'the version of the tokens').toHaveLength(1);
  expect(needed.filter((point) => /Application ID URI.{0,60}`api:\/\/</.test(point)), 'the Application ID URI').toHaveLength(1);
});

test('E13_AC12 "Delete" names what Terraform does not know: the applications in Entra ID, and the files with the values of a person', () => {
  const remove = section(readFileSync(README, 'utf8'), /delete/i);
  expect(['Entra ID', 'terraform.tfvars', '.tfplan', 'extras/infra/page/.env'].filter((word) => !remove.includes(word)), 'not in "Delete"').toEqual([]);
});

test('E13_AC12 the README of the page says why a login that works can end at once, and why the page does not start', () => {
  const readme = readFileSync(join(ROOT, 'extras/infra/page/README.md'), 'utf8');
  const ended = pointsOf(readme).filter((point) => point.includes('Your session has ended'));
  expect(ended, 'the point about the session').toHaveLength(1);
  expect(['requestedAccessTokenVersion', 'login_audience', 'login_issuer'].filter((name) => !ended[0].includes(name)), 'not in that point').toEqual([]);
  expect(['invalid host in upstream', '3 minutes', '--rmi local'].filter((word) => !readme.replace(/\s+/g, ' ').includes(word)), 'not in extras/infra/page/README.md').toEqual([]);
  // The address that somebody opens goes there with the login, also the name of a business in it.
  const sentences = pointsOf(readme).flatMap((point) => point.split(/(?<=[.:]) /));
  expect(sentences.filter((text) => /\bMicrosoft\b/.test(text) && /\bsearch\b/.test(text)), 'that the text of a search goes to Microsoft').not.toEqual([]);
});

test('E13_AC12 "Risks" says that only Azure shows if its administrator may create the tables and the extension', () => {
  const points = section(readFileSync(README, 'utf8'), /risks/i).split(/\n(?=- )/).map((point) => point.replace(/\s+/g, ' '));
  expect(points.filter((point) => /administrator/i.test(point) && /extension/i.test(point) && /tables/i.test(point))).toHaveLength(1);
  expect(points.filter((point) => point.includes('`public`') && point.includes('northgate_app')), 'who else may create there').toHaveLength(1);
});

test('E13_AC12 the README of the page starts it after ./run.sh stop, stops it, and names the four settings', () => {
  const readme = readFileSync(join(ROOT, 'extras/infra/page/README.md'), 'utf8');
  const words = ['API_HOST', 'LOGIN_TENANT', 'WEB_CLIENT_ID', 'API_CLIENT_ID', 'extras/infra/page/.env', 'api_url', 'http://localhost:8080/'];
  expect(words.filter((word) => !readme.includes(word)), 'not in extras/infra/page/README.md').toEqual([]);
  // From the root or from the folder: the command says which file, or a cd says where.
  const lines = codeBlocks(readme).flatMap(({text}) => text.replace(/\\\n/g, ' ').split('\n')).map((line) => line.trim());
  const at = (pattern: RegExp) => lines.findIndex((line) => pattern.test(line));
  const steps = [at(/^\.\/run\.sh stop$/), at(/^docker compose\b.* up\b/), at(/^docker compose\b.* down\b/)];
  expect(steps, './run.sh stop, up and down').not.toContain(-1);
  expect(steps).toEqual([...steps].sort((one, other) => one - other));
  // A new version of the page needs a new image.
  expect(lines[steps[1]]).toMatch(/ --build\b/);
  // Compose mounts the template from there. With Colima, Docker sees only the home folder.
  const sentences = readme.replace(/\s+/g, ' ').split(/(?<=[.:]) /);
  expect(sentences.filter((text) => /\bDocker\b/.test(text) && /\bsees?\b/.test(text) && /\bfolder\b/.test(text)), 'that Docker has to see the folder').not.toEqual([]);
  // The two answers of the backend that the log of Nginx tells apart. The command that names the reason is tried in remote.spec.ts.
  expect(['upstreamStatus', '502', '504'].filter((word) => !readme.includes(word)), 'not in extras/infra/page/README.md').toEqual([]);
  // The page does not need it: only the tests do.
  expect(readme).not.toMatch(/openssl/i);
  expect(readFileSync(README, 'utf8'), 'a link from extras/infra/README.md').toMatch(/\]\((\.\/)?page\/(README\.md)?\)/);
});

test('E13_AC12 the main README names openssl as a program of ./verify.sh, and not of ./run.sh', () => {
  const rows = section(readFileSync(join(ROOT, 'README.md'), 'utf8'), /required programs/i).split('\n').filter((line) => line.startsWith('|'));
  const having = rows.filter((row) => /\bopenssl\b/i.test(row));
  expect(having, 'rows of "Required programs" with openssl').toHaveLength(1);
  expect(having[0].split('|')[1]).toContain('./verify.sh');
});

test('S62_AC2 the logs of aks give no key, no ID and no role to an output, a file or a text', async () => {
  const all = blocks(AKS);
  expect(all.filter(({labels}) => labels[0] === 'azurerm_log_analytics_workspace'), 'the workspace').toHaveLength(1);
  expect(all.filter(({kind}) => kind === 'output').map(({labels}) => labels[0]), 'outputs').toEqual([]);
  expect(all.filter(({kind, labels}) => kind === 'resource' && !labels[0].startsWith('azurerm_')).map(({labels}) => labels.join('.')), 'local files, scripts').toEqual([]);
  expect(source(AKS)).not.toMatch(/\b(primary|secondary)_shared_key\b|\bworkspace_id\s*=.*\.workspace_id\b|\bprovisioner\b/);
  expect(await filesInGit(ROOT, 'extras/infra/aks/LOGS.md'), 'LOGS.md in Git, where E20_AC4 looks for IDs').toEqual(['extras/infra/aks/LOGS.md']);
  expect(logs()).not.toMatch(/get-shared-keys|SharedKey/i);
});

test('S62_AC5 LOGS.md says what a person has to know before its first command that changes something', () => {
  const text = logs();
  const first = text.search(/\baz provider register\b|\bterraform apply\b|\baz \S.* (create|delete)\b/);
  expect(first, 'the first command that changes something').toBeGreaterThan(-1);
  const before = text.slice(0, first);
  for (const [what, pattern] of [
    ['nobody tried it in Azure', /\bnot (been |yet )?tried\b/i],
    ['AKS must work first', /\baks\.sh create\b/],
    ['the plan of an AKS that works', /\bNo changes\b/],
    ['the cost', /\b45 USD\b|\bUSD 45\b/],
    ['the daily limit', /\b0\.5 GB\b/],
    ['how long Azure keeps the lines', /\b30 days\b/],
    ['whose ID goes to Azure', /\bID of (each|every|the) agent\b/i],
  ] as const) {
    expect.soft(before, what).toMatch(pattern);
  }
  const readers = paragraphs(before).filter((part) => /\bread\b/i.test(part) && /\brole\b/i.test(part) && /\bsubscription\b/i.test(part));
  expect.soft(readers, 'who can read it').not.toEqual([]);
  expect(servicesIn(text), 'one block that registers exactly the approved services')
    .toEqual([['Microsoft.Insights', 'Microsoft.OperationalInsights', 'Microsoft.OperationsManagement']]);
});

test('S62_AC5 the steps of LOGS.md are in their order, and a plan that replaces or destroys something is a reason to stop', () => {
  const text = logs();
  let at = 0;
  for (const step of [
    /\bNo changes\b/, /\baz provider register\b/, /\blogs *= *true\b/, /\b3 to add, 1 to change, 0 to destroy\b/, /\bama-logs\b/,
    /\b0 to add, 1 to change, 3 to destroy\b/, /\baz monitor log-analytics workspace delete\b/,
  ]) {
    const found = text.slice(at).search(step);
    expect(found, `${step} after the step before it`).toBeGreaterThan(-1);
    at += found;
  }
  const on = text.slice(text.search(/\blogs *= *true\b/), text.search(/\bama-logs\b/));
  const stop = paragraphs(on).filter((part) => [/must be replaced/, /\bstop\b/i, /\bdestroy/i, /\bapply nothing\b/i].every((word) => word.test(part)));
  expect(stop, 'a paragraph that stops at "must be replaced", before the logs are there').not.toEqual([]);
  // The two steps of "Create" of the README are the only way.
  const others = [...text.matchAll(/\bterraform (?:plan|apply|destroy)\b[^`\n]*/g)].map(([command]) => command.trim());
  expect(others.filter((command) => !['terraform plan', 'terraform apply', 'terraform destroy', ...TWO.split('\n')].includes(command)), 'other ways').toEqual([]);
  expect(text, 'a link to the two steps').toMatch(/\]\((\.\/)?README\.md(#create[\w-]*)?\)/);
});

test('S62_AC5 LOGS.md leads out of an error of the logs with Off and never with "Start from zero", and says how to look at the lines', () => {
  const steps = numbered(logs());
  for (const step of [3, 5]) {
    const zero = sentences(steps[step] ?? '').filter((text) => /start from zero/i.test(text));
    expect(zero, `"Start from zero" in step ${step}`).not.toEqual([]);
    expect(zero.filter((text) => !NOT.test(text)), `step ${step} sends a person to "Start from zero"`).toEqual([]);
  }
  expect(steps[3], 'the way out of an error').toMatch(/\bOff\b|\bstep 5\b|\blogs *= *false\b/i);
  expect(steps[4], 'the mode of the portal').toMatch(/\bKQL\b/);
  expect(steps[4], 'the time range').toMatch(/\btime range\b/i);
});

test('S62_AC7 rule 3 of the README of aks does not send an error of the logs to "Start from zero"', () => {
  const rule = numbered(readFileSync(AKS_README, 'utf8').split('**The rule:**')[1] ?? '')[3] ?? '';
  expect(rule, 'rule 3').toMatch(/`already exists`[\s\S]*start from zero/i);
  expect(sentences(rule).filter((text) => /\blogs\b/i.test(text) && NOT.test(text)), 'the exception for the logs').not.toEqual([]);
  expect(rule, 'where the way out is').toMatch(/LOGS\.md/);
});

const NOT = /\b(not|never|no|except|unless|instead|without)\b/i;

/** The points of the first numbered list, or the numbered headings, by their number. A point ends at the next heading. */
function numbered(text: string): Record<number, string> {
  const found: Record<number, string> = {};
  for (const part of text.split(/^(?=(?:#+ )?\d+\. |#+ (?!\d))/m)) {
    const number = Number(/^(?:#+ )?(\d+)\. /.exec(part)?.[1]);
    if (number > 0) {
      found[number] ??= part;
    }
  }
  return found;
}

function sentences(text: string): string[] {
  return paragraphs(text).flatMap((part) => part.split(/(?<=[.:;]\**) /));
}

/**
 * What the API writes: the fields of RequestLog (S14) and TransactionLog (S15), and correlationId, which CorrelationFilter adds to every line of a
 * request. RequestLines and TransactionLines of the acceptance tests read them from the running API.
 */
const FIELDS = [
  'event', 'correlationId', 'agentId', 'errorCode', 'durationMs', 'method', 'route', 'status',
  'operation', 'outcome', 'transaction', 'quoteId', 'policyId', 'movementIds', 'idempotencyKey', 'replayed',
];

test('S62_AC6 LOGS.md finds the lines of one correlation ID, all requests with 403 and the 5 slowest, with the fields of the API', () => {
  const queries = [...logs().matchAll(/^ *```kusto\n([\s\S]*?)^ *```/gm)].map(([, text]) => text.replace(/\s+/g, ' ').trim());
  expect(queries).toHaveLength(3);
  for (const query of queries) {
    const steps = query.split(/ ?\| ?/);
    expect(steps.slice(0, 2), query).toEqual(['ContainerLogV2', 'extend line = parse_json(tostring(LogMessage))']);
    const fields = [...query.matchAll(/\bline(?:\.(\w+)|\[["'](\w+)["']\])/g)].map(([, dot, bracket]) => dot ?? bracket);
    expect(fields.length, query).toBeGreaterThan(0);
    expect(fields.filter((field) => !FIELDS.includes(field)), `fields that the API does not write: ${query}`).toEqual([]);
  }
  const [byId, forbidden, slowest] = queries;
  const conditions = (query: string) => query.split(/ ?\| ?/).filter((step) => step.startsWith('where ')).flatMap((step) => step.slice(6).split(' and ')).sort();
  expect(conditions(byId)).toEqual([expect.stringMatching(/^tostring\(line\.correlationId\) == "<[^"]+>"$/)]);
  expect(conditions(forbidden)).toEqual(['toint(line.status) == 403', 'tostring(line.event) == "request"']);
  expect(conditions(slowest)).toEqual(['tostring(line.event) == "request"']);
  // All of them: neither has a limit.
  expect([byId, forbidden].filter((query) => /\| ?(take|limit|top|sample)\b/.test(query))).toEqual([]);
  const [, column] = slowest.match(/\| top 5 by (\w+) desc$/) ?? [];
  expect(column, slowest).toBeDefined();
  // Azure sorts numbers, and not a value of an unknown type.
  expect(slowest).toMatch(new RegExp(`\\b${column} = to(long|int)\\(line\\.durationMs\\)`));
});

test('S62_AC7 Azure deletes the logs of aks at once, and does not keep them for 14 days', () => {
  const providers = blocks(AKS).filter(({kind, labels}) => kind === 'provider' && labels[0] === 'azurerm');
  expect(providers.length, 'provider "azurerm" in extras/infra/aks').toBe(1);
  expect(providers[0].body).toMatch(/\blog_analytics_workspace\s*\{[^}]*\bpermanently_delete_on_destroy\s*=\s*true\b/);
  // Without Terraform the group is deleted, and then Azure would keep them.
  const deletes = commands(logs()).map(({text}) => option(text)).filter(({name}) => /\bdelete$/.test(name));
  expect(deletes).toEqual([{
    name: 'az monitor log-analytics workspace delete', options: {'resource-group': 'northgate-aks', 'workspace-name': 'northgate-aks', force: ''},
  }]);
});

test('S62_AC7 the README of aks creates without logs, and says what to do with them before it deletes', () => {
  const readme = readFileSync(AKS_README, 'utf8');
  const link = /\]\((\.\/)?LOGS\.md(#[\w-]+)?\)|`LOGS\.md`/;
  const row = readme.split('\n').filter((line) => /^\| *`logs` *\| *`false` *\|/.test(line));
  expect(row, 'the row of logs in the table of variables').toHaveLength(1);
  expect(row[0]).toMatch(link);
  expect(row[0]).toMatch(/\bnot when AKS is created\b/i);
  expect(paragraphs(section(readme, /create, change/i)), 'create without logs').toContainEqual(expect.stringMatching(/^(?=.*`logs`)(?=.*\bwithout\b)(?=.*\blater\b)/i));
  const remove = paragraphs(section(readme, /delete/i));
  expect(remove, 'the logs are deleted too').toContainEqual(expect.stringMatching(/\bdeletes\b(?:[^.]|\.(?! ))*\blogs\b/i));
  expect(remove, 'the switch before AKS is created again').toContainEqual(expect.stringMatching(/`logs`(?:[^.]|\.(?! ))*\bcreated?\b(?:[^.]|\.(?! ))*\bagain\b/i));
  const zero = section(readme, /start from zero/i);
  expect(zero.slice(0, zero.indexOf('az group delete --name')).match(link), 'LOGS.md before the first command that deletes').not.toBeNull();
  expect(section(readme, /cost/i), 'the cost').toMatch(/\]\((\.\/)?LOGS\.md(#[\w-]+)?\)/);
});

function logs(): string {
  expect(existsSync(AKS_LOGS), 'extras/infra/aks/LOGS.md').toBe(true);
  return readFileSync(AKS_LOGS, 'utf8');
}

/** The services that each block of code registers. */
function servicesIn(text: string): string[][] {
  return codeBlocks(text).filter(({text: code}) => /\baz provider register --namespace\b.* --wait\b/.test(code))
    .map(({text: code}) => [...code.matchAll(/\bMicrosoft\.\w+/g)].map(([name]) => name).sort());
}

/** The paragraphs and the points of the lists, each in one line. */
function paragraphs(text: string): string[] {
  return withoutBlocks(text).split(/\n\s*\n|\n(?=\s*(?:[-*|]|\d+\.) )/).map((part) => part.replace(/\s+/g, ' ').trim());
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

/** What is wrong in the only way to create aks, to change it and to go on after an error: one plan and the apply of its file. */
function wrongInTheTwoCommands(readme: string): string[] {
  const all = commands(readme);
  const inits = all.filter(({text}) => terraform('init').test(text));
  if (inits.length !== 1) {
    return [`${inits.length} terraform init, and not one`];
  }
  const wrong: string[] = [];
  const settings = inits[0].text.replace(/ -backend-config /g, ' -backend-config=').split(' ').slice(2).sort();
  const expected = [
    '-backend-config=container_name=tfstate', '-backend-config=key=aks.tfstate', '-backend-config=resource_group_name=northgate-state',
    '-backend-config=storage_account_name=$account', '-backend-config=use_azuread_auth=true', '-reconfigure',
  ];
  if (settings.join(' ') !== expected.join(' ')) {
    wrong.push(`Not the init of the state of aks: ${settings.join(' ')}`);
  }
  const around = codeBlocks(readme).find(({at, text}) => at <= inits[0].at && inits[0].at < at + text.length)?.text ?? '';
  if (JSON.stringify(accountIn(around)) !== JSON.stringify(option(ACCOUNT))) {
    wrong.push('The block of the init does not ask Azure for the name of the storage');
  }
  if (!/^ *cd .*\/extras\/infra\/aks"?$/m.test(around)) {
    wrong.push('The block of the init does not go to extras/infra/aks');
  }
  const way = (text: string) => text.replace(' -out=', ' -out ');
  const changes = all.filter(({text}) => terraform('(plan|apply)').test(text));
  if (changes.map(({text}) => way(text)).join('\n') !== TWO) {
    wrong.push(`Not one plan with only -out aks.tfplan and then its apply: ${changes.map(({text}) => text).join('\n')}`);
  }
  if (changes.some(({at}) => at < inits[0].at)) {
    wrong.push('A plan or an apply before the init');
  }
  // Only the name of the command, or one of the two, is no other way.
  const sentences = [...withoutBlocks(readme).matchAll(/`(terraform (?:plan|apply)[^`]*)`/g)].map(([, text]) => way(text.replace(/\s+/g, ' ')));
  for (const text of sentences.filter((text) => !['terraform plan', 'terraform apply', ...TWO.split('\n')].includes(text))) {
    wrong.push(`Another way in a sentence: ${text}`);
  }
  return wrong;
}

/** What is wrong in the section "Delete" of aks: a lost state makes terraform destroy say that there is nothing. */
function wrongInDeleteOfAks(readme: string): string[] {
  const text = section(readme, /delete/i);
  const all = commands(text).map((command) => command.text);
  const wrong: string[] = [];
  const destroy = all.indexOf('terraform destroy');
  if (destroy < 0 || all.filter((command) => terraform('destroy').test(command)).length !== 1) {
    wrong.push('Not one terraform destroy, without options');
  }
  if (codeBlocks(text).some((block) => /^ *terraform destroy\b/m.test(block.text) && block.text.trim().split('\n').length > 1)) {
    wrong.push('terraform destroy asks a question, and is not in a block of its own');
  }
  const seen = all.slice(destroy + 1).map(option).filter(({name}) => name === 'az group exists').map(({options}) => options.name).sort();
  if (seen.join(' ') !== 'northgate-aks northgate-aks-nodes') {
    wrong.push(`After terraform destroy nobody looks at exactly both groups: ${seen.join(' ')}`);
  }
  if (!/\bfalse\b/.test(text)) {
    wrong.push('It does not say that both must answer false');
  }
  return wrong;
}

/** What is wrong in how the README of extras/infra/ deletes the group with the states of both environments. */
function wrongInTheStateToo(readme: string): string[] {
  const all = deletesOfTheState(readme);
  if (all.length !== 1) {
    return [`${all.length} places that delete northgate-state, and not one`];
  }
  const text = section(readme, /delete/i);
  const [remove] = deletesOfTheState(text);
  if (remove === undefined) {
    return ['The place that deletes northgate-state is not in the section "Delete"'];
  }
  const look = codeBlocks(text).filter(({at, text: code}) => at < remove && looksAt(code, BOTH)).pop();
  if (look === undefined) {
    return ['No block before it looks at both environments'];
  }
  if (look.at + look.text.length > remove) {
    return ['It is in the block that looks at both environments, so nobody reads the answers before'];
  }
  // The sentence before the block or the one after it.
  const start = text.lastIndexOf('\n\n', text.lastIndexOf('```', look.at) - 3);
  return /\bfalse\b/.test(text.slice(Math.max(0, start), remove)) ? [] : ['Nobody says that both must answer false'];
}

/** Where a text deletes the group northgate-state, in a block of code or in a sentence. */
function deletesOfTheState(text: string): number[] {
  return [...text.matchAll(/\baz group delete\b(?:\\\n|[^`\n])*/g)].filter(([command]) => option(command.replace(/\\\n/g, ' ')).options.name === 'northgate-state').map(({index}) => index);
}

function looksAt(code: string, groups: string[]): boolean {
  const seen = commands(`\`\`\`sh\n${code}\`\`\`\n`).map(({text}) => option(text)).filter(({name}) => name === 'az group exists').map(({options}) => options.name);
  return groups.every((group) => seen.includes(group));
}

const ACCOUNT = 'az storage account list --resource-group northgate-state --query [0].name --output tsv';

/** The command that gives $account in a block of code. */
function accountIn(code: string): ReturnType<typeof option> {
  return option(code.replace(/\\\n/g, ' ').match(/^ *account=["']?\$\(([^\n)]*)\)/m)?.[1] ?? 'no account=$(…)');
}

/** The text of each block of code, and where it starts. */
function codeBlocks(text: string): Command[] {
  return [...text.matchAll(/^ *```\w*\n([\s\S]*?)^ *```/gm)].map((match) => ({text: match[1], at: match.index + match[0].indexOf('\n') + 1}));
}

function withoutBlocks(text: string): string {
  return text.replace(/^ *```[\s\S]*?^ *```/gm, '');
}

/** The only section whose heading starts with these words. A comment in a block of code is no heading. */
function section(readme: string, name: RegExp): string {
  // The same length, so that the places in the text stay.
  const headings = [...readme.replace(/^ *```[\s\S]*?^ *```/gm, (code) => code.replace(/#/g, ' ')).matchAll(/^#{1,6} (.*)$/gm)];
  const found = headings.map(({index}, at) => ({index, end: headings[at + 1]?.index ?? readme.length, title: headings[at][1]}))
    .filter(({title}) => title.search(name) === 0);
  expect(found.map(({title}) => title), `sections with the name ${name}`).toHaveLength(1);
  return readme.slice(found[0].index, found[0].end);
}

/** The points of the numbered list after "The rule". */
function rules(readme: string): string[] {
  const list = readme.split('**The rule:**')[1]?.split(/\n\s*\n(?=[^\s\d])/)[0] ?? '';
  const found = list.split(/^(?=\d+\. )/m).filter((text) => /^\d+\. /.test(text));
  expect(found, 'the two points of "The rule"').toHaveLength(2);
  return found;
}

/** What is wrong in the commands that look at the public image of CI, as Azure will: without a login, and for its processor. */
function wrongInTheImage(readme: string): string[] {
  const lines = codeBlocks(readme).flatMap(({text}) => text.replace(/\\\n/g, ' ').split('\n'))
    .map((line) => line.replace(/["']/g, '').replace(/\$\{(\w+)\}/g, '$$$1').replace(/\s+/g, ' ').trim());
  const values = Object.fromEntries(lines.map((line) => /^(\w+)=(\S.*)$/.exec(line)).filter((found) => found !== null).map(([, name, value]) => [name, value]));
  const filled = (line: string) => line.replace(/\$(\w+)/g, (name, word: string) => values[word] ?? name);
  const inspects = lines.flatMap((line, index) => /^docker buildx imagetools inspect\b/.test(line) ? [{text: filled(line), index}] : []);
  const [first] = inspects;
  if (first === undefined) {
    return ['Nobody looks at the image'];
  }
  const wrong: string[] = [];
  for (const {text} of inspects) {
    if (!/ ghcr\.io\/<owner>\/<repository>\/api:main-\$\(git rev-parse HEAD\)-amd64( |$)/.test(text)) {
      wrong.push(`Not the image of CI for amd64, of this commit: ${text}`);
    }
    if (text.includes('--format') && !text.includes('{{.Manifest.Digest}}')) {
      wrong.push(`Does not print the digest: ${text}`);
    }
  }
  const logout = lines.indexOf('docker logout ghcr.io');
  if (logout < 0 || logout > first.index || lines.slice(logout, first.index).some((line) => line.startsWith('docker login'))) {
    wrong.push('With the login of a person the image can be there although it is private');
  }
  const plan = lines.findIndex((line) => terraform('plan').test(line));
  if (plan < first.index) {
    wrong.push('After the first plan, or no plan');
  }
  return wrong;
}

/** Names of a registry in Azure, which would need a role or a password. */
function registriesInAzure(text: string): string[] {
  return [...text.matchAll(/azurecr|\baz acr\b|AcrPull|northgate-registry|container_?registry/gi)].map(([name]) => name);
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
  expect(found.length, `${kind} "${type}" "${name}" in extras/infra/container-apps`).toBe(1);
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
    expect(existsSync(join(infra.path, 'extras/infra')), 'the folder extras/infra/').toBe(true);
    await git(infra.path, 'init', '--quiet');
    await git(infra.path, 'add', '--all');
    await work(infra.path);
  } finally {
    infra.delete();
  }
}
