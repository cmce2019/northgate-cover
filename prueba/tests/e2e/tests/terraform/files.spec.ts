import {existsSync, mkdirSync, readFileSync, writeFileSync} from 'node:fs';
import {dirname, join} from 'node:path';
import {expect, test} from '@playwright/test';
import {type Block, blocks, FOLDERS, Infra, ROOT, source} from './infra';
import {filesInGit, forbiddenNames, forbiddenValues, git} from './repository';

/* What the text of infra/ and Git say, without Docker. terraform test does not show a write-only value. */
const APPS = join(ROOT, 'infra/container-apps');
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
    const plans = [...readFileSync(join(ROOT, 'infra/README.md'), 'utf8').matchAll(/-out[= ]"?([\w./-]+)/g)].map(([, name]) => name);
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
  test(`E20_AC5 ${folder} has exact versions, and its lock file in Git has the hashes for the five systems`, async () => {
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
  expect(find('resource', 'azurerm_consumption_budget_resource_group', 'monthly').body).toMatch(/ignore_changes\s*=\s*\[[^\]]*\btime_period\b/);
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

test('E20 design: the README has the variables and the three risks that only a person can see in Azure', () => {
  const readme = readFileSync(join(ROOT, 'infra/README.md'), 'utf8');
  const words = [
    'monthly_budget', 'budget_email', 'allowed_addresses', 'subscription_id', 'image', 'login_issuer', 'login_audience', 'location',
    'SUPERUSER', '403', 'Key Vault Secrets Officer',
  ];
  expect(words.filter((word) => !readme.includes(word)), 'not in infra/README.md').toEqual([]);
});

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
