import {existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync} from 'node:fs';
import {dirname, join, resolve} from 'node:path';
import {Checkout, execute, type Result} from '../checkout';

export const ROOT = resolve(__dirname, '../../../../..');
export const FOLDERS = ['bootstrap', 'container-apps'] as const;
export type Folder = (typeof FOLDERS)[number];
export type Block = {kind: string; labels: string[]; body: string};

/** Types that the runs of the verifier look for. Without one in the folder they get an empty list, and not an error. */
const EXPECTED = [
  'azurerm_container_app_environment', 'azurerm_key_vault', 'azurerm_log_analytics_workspace',
  'azurerm_postgresql_flexible_server_configuration', 'azurerm_postgresql_flexible_server_database',
  'azurerm_private_dns_zone', 'azurerm_private_dns_zone_virtual_network_link', 'azurerm_resource_group',
  'azurerm_role_assignment', 'azurerm_storage_account', 'azurerm_storage_container', 'azurerm_subnet',
];

/** A copy of the checkout, where the tests change infra/ and run its check.sh. Nothing here uses Azure. */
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
    const result = await this.run('infra/check.sh', [], {PATH: `${this.tools}:/usr/bin:/bin:/usr/sbin:/sbin`, ...env});
    // Without the colors, which can be inside a name.
    return {...result, output: result.output.replace(/\u001b\[[0-9;]*m/g, '')};
  }

  write(file: string, text: string): void {
    const path = join(this.path, 'infra', file);
    mkdirSync(dirname(path), {recursive: true});
    writeFileSync(path, text);
  }

  remove(file: string): void {
    rmSync(join(this.path, 'infra', file), {recursive: true, force: true});
  }

  /** The runs of the verifier in a folder of the copy, with short names for its resources. */
  addRuns(folder: Folder, name: string, options: {variables?: boolean} = {}): void {
    const parts = [name];
    if (folder === 'container-apps') {
      parts.unshift('mocks', ...(options.variables === false ? [] : ['variables']));
      this.write(`${folder}/verifier.tf`, fixture('container-apps.tf'));
    }
    const head = folder === 'bootstrap' ? this.bootstrapHead() : this.subnets();
    this.write(`${folder}/verifier_resources.tf`, resourcesAsLocals(join(this.path, 'infra', folder)));
    this.write(`${folder}/verifier.tftest.hcl`, [head, ...parts.map((part) => this.withAddresses(folder, fixture(`${part}.tftest.hcl`)))].filter((part) => part !== '').join('\n'));
  }

  /** Another number in password_version, to see what follows it. */
  raisePasswordVersion(): void {
    const folder = join(this.path, 'infra/container-apps');
    const line = /^(\s*password_version\s*=\s*)\d+\b/m;
    const files = readdirSync(folder).filter((name) => name.endsWith('.tf') && line.test(readFileSync(join(folder, name), 'utf8')));
    if (files.length !== 1) {
      throw new Error(`password_version is a number in ${files.length} files of infra/container-apps, and not in 1`);
    }
    this.write(`container-apps/${files[0]}`, readFileSync(join(folder, files[0]), 'utf8').replace(line, (_, start) => `${start}7`));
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
   * The story does not fix these names. A role that is only for the backend is not a part of the first step.
   */
  private withAddresses(folder: Folder, text: string): string {
    const list = (type: string, wanted: (block: Block) => boolean = () => true) =>
      resources(join(this.path, 'infra', folder)).filter((r) => r.type === type && wanted(r.block)).map((r) => r.list).join(', ') || '[]';
    return text
      .replaceAll('VERIFIER_CONFIGURATIONS', () => list('azurerm_postgresql_flexible_server_configuration', ({body}) => body.includes('azure.extensions')))
      .replaceAll('VERIFIER_DATABASES', () => list('azurerm_postgresql_flexible_server_database'))
      .replaceAll('VERIFIER_ROLES', () => list('azurerm_role_assignment', ({body}) => !/identity\.api\b/.test(body) || /identity\.migrations\b/.test(body)));
  }

  /** The story does not fix the variables of bootstrap: each one without a default gets a value that fits any name in Azure. */
  private bootstrapHead(): string {
    const values = blocks(join(this.path, 'infra/bootstrap'))
      .filter(({kind, body}) => kind === 'variable' && !/^ {2}default\s*=/m.test(body))
      .map(({labels: [name]}) => `  ${name} = "${/subscription|tenant/.test(name) ? '00000000-0000-0000-0000-000000000000' : 'northgateverifier'}"\n`);
    // One blank line between them: then terraform fmt does not want the signs in one column.
    return `${fixture('mocks-bootstrap.tftest.hcl')}\nvariables {\n${values.join('\n')}}\n`;
  }

  /** Its own ID for each subnet, to see which one is used. */
  private subnets(): string {
    return blocks(join(this.path, 'infra/container-apps'))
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

export function fixture(name: string): string {
  return readFileSync(join(__dirname, name), 'utf8');
}

/** The text of the files .tf of a folder, without comments. */
export function source(folder: string): string {
  if (!existsSync(folder)) {
    return '';
  }
  return readdirSync(folder).filter((name) => name.endsWith('.tf') && !name.startsWith('verifier')).sort()
    .map((name) => readFileSync(join(folder, name), 'utf8')).join('\n')
    .replace(/^\s*(#|\/\/).*$/gm, '');
}

/** The blocks of the first level. terraform fmt, which check.sh runs, puts their first and last lines at the start of the line. */
export function blocks(folder: string): Block[] {
  return [...source(folder).matchAll(/^(\w+)((?: +"[^"]+")*) *\{(?:[^\S\n]*\}|([^\n]*\n[\s\S]*?)^\})/gm)]
    .map(([, kind, labels, body]) => ({kind, labels: [...labels.matchAll(/"([^"]+)"/g)].map(([, label]) => label), body: body ?? ''}));
}

function repeated(body: string): string | undefined {
  return body.match(/^ {2}(count|for_each)\s*=/m)?.[1];
}

/** The resources of a folder, each with the expression that gives the list of what it creates. */
function resources(folder: string): {type: string; address: string; list: string; block: Block}[] {
  return blocks(folder).filter(({kind}) => kind === 'resource').map((block) => {
    const [type, name] = block.labels;
    const address = `${type}.${name}`;
    const each = repeated(block.body);
    return {type, address, block, list: each === 'for_each' ? `values(${address})` : each === 'count' ? `${address}[*]` : `[${address}]`};
  });
}

/**
 * local.verifier has the resources by type, and local.verifier_without_tag the ones that accept tags and do not have ours.
 * As JSON, because Terraform refuses to read an attribute that a type does not have.
 */
function resourcesAsLocals(folder: string): string {
  const all = resources(folder);
  const types = [...new Set([...EXPECTED, ...all.map(({type}) => type)])].sort();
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
