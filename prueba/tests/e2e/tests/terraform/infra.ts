import {existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync} from 'node:fs';
import {dirname, join, resolve} from 'node:path';
import {Checkout, execute, type Result} from '../checkout';
import {byName} from '../order';

export const ROOT = resolve(__dirname, '../../../../..');
export const FOLDERS = ['bootstrap', 'container-apps', 'aks'] as const;
export type Folder = (typeof FOLDERS)[number];
export type Block = {kind: string; labels: string[]; body: string};

/** Types that the runs of the verifier look for. Without one in the folder they get an empty list, and not an error. */
const EXPECTED = [
  'azurerm_container_app_environment', 'azurerm_key_vault', 'azurerm_log_analytics_workspace',
  'azurerm_postgresql_flexible_server_configuration', 'azurerm_postgresql_flexible_server_database',
  'azurerm_private_dns_zone', 'azurerm_private_dns_zone_virtual_network_link', 'azurerm_resource_group',
  'azurerm_role_assignment', 'azurerm_storage_account', 'azurerm_storage_container', 'azurerm_subnet',
];

/** A copy of the checkout, where the tests change extras/infra/ and run its check.sh. Nothing here uses Azure. */
export class Infra extends Checkout {
  private readonly calls = join(this.tools, 'calls.txt');

  /** check.sh finds only the system folders, Docker, and tools of Azure that fail and write down their call. */
  async prepareTools(): Promise<void> {
    const docker = (await execute('/bin/sh', ['-c', 'command -v docker'])).stdout.trim();
    this.link(/^docker-/);
    this.replaceTool('docker', `printf '%s ' docker "$@" >> "${this.calls}"; echo >> "${this.calls}"
if [ -n "\${VERIFIER_NO_NETWORK:-}" ]; then
  arguments=()
  for word in "$@"; do
    arguments[\${#arguments[@]}]=$word
    if [ "$word" = build ] && [ -z "\${added:-}" ]; then
      added=1
      # Docker does not count these arguments as a change, so a step that it kept is still used.
      for name in HTTPS_PROXY https_proxy HTTP_PROXY http_proxy; do
        arguments[\${#arguments[@]}]=--build-arg
        arguments[\${#arguments[@]}]=$name=http://127.0.0.1:1
      done
    fi
  done
  set -- "\${arguments[@]}"
fi
exec "${docker}" "$@"`);
    for (const tool of ['terraform', 'tofu', 'az', 'kubectl']) {
      this.replaceTool(tool, `echo "${tool} $*" >> "${this.calls}"\nexit 1`);
    }
    writeFileSync(this.calls, '');
  }

  /** The calls of Docker and of the tools of Azure, one for each line. */
  called(): string[] {
    return readFileSync(this.calls, 'utf8').split('\n').map((line) => line.trim()).filter((line) => line !== '');
  }

  async check(env: NodeJS.ProcessEnv = {}): Promise<Result> {
    writeFileSync(this.calls, '');
    const result = await this.run('extras/infra/check.sh', [], {PATH: `${this.tools}:/usr/bin:/bin:/usr/sbin:/sbin`, ...env});
    // Without the colors, which can be inside a name.
    return {...result, output: result.output.replace(/\u001b\[[0-9;]*m/g, '')};
  }

  write(file: string, text: string): void {
    const path = join(this.path, 'extras/infra', file);
    mkdirSync(dirname(path), {recursive: true});
    writeFileSync(path, text);
  }

  remove(file: string): void {
    rmSync(join(this.path, 'extras/infra', file), {recursive: true, force: true});
  }

  /** The runs of the verifier in a folder of the copy, with short names for its resources. */
  addRuns(folder: Folder, name: string, options: {variables?: boolean} = {}): void {
    const parts = [name];
    if (folder === 'container-apps') {
      parts.unshift('mocks', ...(options.variables === false ? [] : ['variables']));
      // The outputs of design.tf need terraform_data.passwords, which the other runs do not look at.
      const outputs = name === 'design' ? `\n${this.withAddresses(folder, fixture('design.tf'))}` : '';
      this.write(`${folder}/verifier.tf`, fixture('container-apps.tf') + outputs);
    }
    if (folder === 'aks') {
      parts.unshift('mocks-aks', ...(options.variables === false ? [] : ['variables-aks']));
    }
    const head = {bootstrap: () => this.bootstrapHead(), 'container-apps': () => this.subnets(), aks: () => ''}[folder]();
    this.write(`${folder}/verifier_resources.tf`, resourcesAsLocals(join(this.path, 'extras/infra', folder)));
    this.write(`${folder}/verifier.tftest.hcl`, [head, ...parts.map((part) => this.withAddresses(folder, runs(part)))].filter((part) => part !== '').join('\n'));
  }

  removeRuns(): void {
    for (const folder of FOLDERS) {
      for (const file of ['verifier.tf', 'verifier_resources.tf', 'verifier.tftest.hcl']) {
        this.remove(`${folder}/${file}`);
      }
    }
  }

  /**
   * A run with a target reads the resources by their address: local.verifier would need all of them.
   * The story does not fix these names.
   */
  private withAddresses(folder: Folder, text: string): string {
    const list = (type: string, wanted: (block: Block) => boolean = () => true) =>
      resources(join(this.path, 'extras/infra', folder)).filter((r) => r.type === type && wanted(r.block)).map((r) => r.list).join(', ') || '[]';
    return text
      .replaceAll('VERIFIER_CONFIGURATIONS', () => list('azurerm_postgresql_flexible_server_configuration', ({body}) => body.includes('azure.extensions')))
      .replaceAll('VERIFIER_DATABASES', () => list('azurerm_postgresql_flexible_server_database'))
      .replaceAll('VERIFIER_VAULTS', () => list('azurerm_key_vault'))
      .replaceAll('VERIFIER_ROLES', () => list('azurerm_role_assignment'));
  }

  /** The story does not fix the variables of bootstrap: each one without a default gets a value that fits any name in Azure. */
  private bootstrapHead(): string {
    const values = blocks(join(this.path, 'extras/infra/bootstrap'))
      .filter(({kind, body}) => kind === 'variable' && !/^ {2}default\s*=/m.test(body))
      .map(({labels: [name]}) => `  ${name} = "${/subscription|tenant/.test(name) ? '00000000-0000-0000-0000-000000000000' : 'northgateverifier'}"\n`);
    // One blank line between them: then terraform fmt does not want the signs in one column.
    return `${fixture('mocks-bootstrap.tftest.hcl')}\nvariables {\n${values.join('\n')}}\n`;
  }

  /** Its own ID for each subnet, to see which one is used. */
  private subnets(): string {
    return blocks(join(this.path, 'extras/infra/container-apps'))
      .filter(({kind, labels, body}) => kind === 'resource' && labels[0] === 'azurerm_subnet' && repeated(body) === undefined)
      .map(({labels: [type, name]}) => `override_resource {
  target = ${type}.${name}
  values = {
    id = "/subscriptions/00000000-0000-0000-0000-000000000000/resourceGroups/verifier/providers/Microsoft.Network/virtualNetworks/verifier/subnets/${name}"
  }
}
`).join('\n');
  }
}

function runs(name: string): string {
  return (name === 'limits-aks' ? limitsForAks() : '') + fixture(`${name}.tftest.hcl`);
}

/** The runs of limits.tftest.hcl for the budget, the email and the addresses, with the names of aks. */
function limitsForAks(): string {
  const replace = (text: string, from: string | RegExp, to: string) => {
    const result = text.replace(from, to);
    if (result === text) {
      throw new Error(`limits.tftest.hcl does not have ${from}`);
    }
    return result;
  };
  let text = replace(fixture('limits.tftest.hcl'), /^run "only_the_allowed_addresses_over_https" \{\n[\s\S]*?^\}\n\n/m, '');
  text = replace(text, /northgate-container-apps/g, 'northgate-aks');
  text = replace(text, 'azurerm_resource_group.main.name', 'azurerm_resource_group.aks.name');
  text = replace(text, 'local.verifier.azurerm_container_app_environment[0].infrastructure_resource_group_name', 'azurerm_kubernetes_cluster.aks.node_resource_group');
  return `${text}\n`;
}

export function fixture(name: string): string {
  return readFileSync(join(__dirname, name), 'utf8');
}

/** The text of the files .tf of a folder, without comments. */
export function source(folder: string): string {
  if (!existsSync(folder)) {
    return '';
  }
  return readdirSync(folder).filter((name) => name.endsWith('.tf') && !name.startsWith('verifier')).sort(byName)
    .map((name) => readFileSync(join(folder, name), 'utf8')).join('\n')
    .replace(/^\s*(#|\/\/).*$/gm, '');
}

/** The blocks of the first level. terraform fmt, which check.sh runs, puts their first and last lines at the start of the line. */
export function blocks(folder: string): Block[] {
  return [...source(folder).matchAll(/^(\w+)((?: +"[^"]+")*) *\{(?:[^\S\n]*\}|([^\n]*\n[\s\S]*?)^\})/gm)]
    .map(([, kind, labels, body]) => ({kind, labels: [...labels.matchAll(/"([^"]+)"/g)].map(([, label]) => label), body: body ?? ''}));
}

function repeated(body: string): string | undefined {
  return /^ {2}(count|for_each)\s*=/m.exec(body)?.[1];
}

/** The resources of a folder, each with the expression that gives the list of what it creates. */
function resources(folder: string): {type: string; address: string; list: string; block: Block}[] {
  return blocks(folder).filter(({kind}) => kind === 'resource').map((block) => {
    const [type, name] = block.labels;
    const address = `${type}.${name}`;
    return {type, address, block, list: listOf(address, repeated(block.body))};
  });
}

function listOf(address: string, each: string | undefined): string {
  if (each === 'for_each') {
    return `values(${address})`;
  }
  return each === 'count' ? `${address}[*]` : `[${address}]`;
}

/**
 * local.verifier has the resources by type, and local.verifier_without_tag the ones that accept tags and do not have ours.
 * As JSON, because Terraform refuses to read an attribute that a type does not have.
 */
function resourcesAsLocals(folder: string): string {
  const all = resources(folder);
  const types = [...new Set([...EXPECTED, ...all.map(({type}) => type)])].sort(byName);
  // Blank lines between them: then terraform fmt does not want the signs in one column.
  const byType = types.map((type) => `    ${type} = concat([], ${all.filter((r) => r.type === type).map((r) => r.list).join(', ') || '[]'})\n`);
  const byAddress = all.map(({address, list}) => `    "${address}" = ${list}\n`);
  return `locals {
  verifier = jsondecode(nonsensitive(jsonencode({
${byType.join('\n')}  })))

  verifier_addresses = jsondecode(nonsensitive(jsonencode({
${byAddress.join('\n')}  })))

  verifier_without_tag = [for address, list in local.verifier_addresses : address
    if !alltrue([for r in list : !contains(keys(r), "tags") || try(r.tags.project, "") == "northgate"])
  ]
}
`;
}
