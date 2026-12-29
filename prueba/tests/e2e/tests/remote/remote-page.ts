import {randomBytes} from 'node:crypto';
import {mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync} from 'node:fs';
import {createConnection} from 'node:net';
import {tmpdir} from 'node:os';
import {join, resolve} from 'node:path';
import {docker, dockerLines, execute, projectPrefix, type Result} from '../checkout';

const ROOT = resolve(__dirname, '../../../../..');
export const FOLDER = join(ROOT, 'extras/infra/page');
const COMPOSE = join(FOLDER, 'compose.yaml');

/** The names that the page can get as API_HOST. No DNS outside of the test knows them. */
export const HOSTS = {
  right: 'right.test',
  /** Its certificate is from our authority, but for the name `right.test`. */
  wrongName: 'wrong-name.test',
  /** Its certificate has the right name, from an authority that nobody knows. */
  wrongAuthority: 'wrong-authority.test',
  /** Somebody is there, and nothing listens on 443. */
  closed: 'closed.test',
} as const;
export type Host = keyof typeof HOSTS;

/** All invented. */
export const TENANT = '00000000-0000-0000-0000-00000000000a';
export const API = '00000000-0000-0000-0000-00000000000b';
export const PAGE = '00000000-0000-0000-0000-00000000000c';
export const ISSUER = `https://login.microsoftonline.com/${TENANT}/v2.0`;
export const SHOP = 'Remote Shop';
/** The simulated backend takes a request for this path and never answers. */
export const SILENT = '/api/v1/never-answered';
const POLICY = {
  id: '019b4a5e-7c00-7abc-8def-ba9876543210', number: 'NC-000123', businessName: SHOP, businessType: 'RETAIL_SHOP', status: 'ACTIVE',
  termStart: '2026-12-23', termEnd: '2027-12-23',
};

export type Received = {servername: string | null; method: string; url: string; headers: Record<string, string>};
type Service = Record<string, unknown> & {environment: Record<string, string>; volumes?: {type: string; source: string; target: string; read_only?: boolean}[]};

const settingsFor = (host: string) => ({API_HOST: host, LOGIN_TENANT: TENANT, WEB_CLIENT_ID: PAGE, API_CLIENT_ID: API});

/** `docker compose` with extras/infra/page/compose.yaml, without a file `.env` that a person has there. */
export function compose(args: string[], settings: Record<string, string>): Promise<Result> {
  const none = {API_HOST: undefined, LOGIN_TENANT: undefined, WEB_CLIENT_ID: undefined, API_CLIENT_ID: undefined, WEB_PORT: undefined};
  return execute('docker', ['compose', '--env-file', '/dev/null', '--file', COMPOSE, ...args], {env: {...process.env, ...none, ...settings}});
}

/** The project as Compose reads it. */
export async function configuration(settings: Record<string, string> = settingsFor(HOSTS.right)) {
  const result = await compose(['config', '--format', 'json'], settings);
  if (result.code !== 0) {
    throw new Error(result.output);
  }
  return JSON.parse(result.stdout) as {services: Record<string, Service>; volumes?: object};
}

/**
 * The service `web` of extras/infra/page/compose.yaml, once for each name in HOSTS, and `local`, the same image with the settings of `./run.sh`.
 * In the same network a simulated backend. Docker can be on another machine, which does not see our files: so what
 * Compose mounts from a folder comes from a volume with the same content here, at the same place. `nocopy`, because Docker 28 otherwise
 * copies what the image has at that place into the volume, and with a single file it then fails.
 */
export class RemotePages {
  private readonly project = `${projectPrefix}-remote-${randomBytes(3).toString('hex')}`;
  private readonly files = `${this.project}-files`;
  private readonly folder = realpathSync(mkdtempSync(join(tmpdir(), 'northgate-remote-')));
  private readonly file = join(this.folder, 'project.json');
  private readonly ports = {} as Record<Host | 'local', number>;

  async start(): Promise<void> {
    const content = join(this.folder, 'files');
    mkdirSync(content);
    const authority = await this.authority('ours');
    const others = await this.authority('others');
    writeFileSync(join(content, 'ca-certificates.crt'), authority.root);
    const certificates = {
      [HOSTS.right]: await authority.certificateFor(HOSTS.right),
      [HOSTS.wrongName]: await authority.certificateFor(HOSTS.right),
      [HOSTS.wrongAuthority]: await others.certificateFor(HOSTS.wrongAuthority),
    };

    const services: Record<string, unknown> = {};
    const image = `${this.project}-web`;
    let build: unknown;
    for (const [name, host] of Object.entries(HOSTS) as [Host, string][]) {
      this.ports[name] = await freePort();
      const {web} = (await configuration({...settingsFor(host), WEB_PORT: String(this.ports[name])})).services;
      build = web.build;
      const mounts = (web.volumes ?? []).map(({type, source, target}, index) => {
        if (type !== 'bind') {
          throw new Error(`Another kind of mount than a file of extras/infra/page: ${type}`);
        }
        writeFileSync(join(content, `mount-${index}`), readFileSync(source));
        return {type: 'volume', source: 'files', target, read_only: true, volume: {subpath: `mount-${index}`, nocopy: true}};
      });
      mounts.push({type: 'volume', source: 'files', target: '/etc/ssl/certs/ca-certificates.crt', read_only: true, volume: {subpath: 'ca-certificates.crt', nocopy: true}});
      services[name] = {...web, image, build: undefined, pull_policy: 'never', volumes: mounts};
    }
    this.ports.local = await freePort();
    services.local = {image, pull_policy: 'never', read_only: true, tmpfs: ['/tmp'], ports: [`${this.ports.local}:8080`]};

    const node = readFileSync(join(ROOT, 'prueba/src/frontend/Dockerfile'), 'utf8').match(/^FROM (?:--\S+ )?(\S*node:\S+) AS build$/m)![1];
    const remote = JSON.stringify({certificates, issuer: ISSUER, audience: API, policy: POLICY, silent: SILENT});
    // Compose reads a $ as the start of a variable.
    const text = (value: string) => value.replaceAll('$', '$$$$');
    services.remote = {
      image: node, command: ['node', '-e', text(readFileSync(join(__dirname, 'remote-server.js'), 'utf8'))], environment: {REMOTE: text(remote)},
      networks: {default: {aliases: Object.values(HOSTS).filter((host) => host !== HOSTS.closed)}},
    };
    services.nothing = {image: node, command: ['node', '-e', 'setInterval(() => {}, 1000)'], init: true, networks: {default: {aliases: [HOSTS.closed]}}};
    writeFileSync(this.file, JSON.stringify({services, volumes: {files: {external: true, name: this.files}}}));

    const context = join(this.folder, 'image.json');
    writeFileSync(context, JSON.stringify({services: {web: {image, build}}}));
    await docker('compose', '--project-name', this.project, '--file', context, 'build', '--quiet', 'web');
    await docker('volume', 'create', this.files);
    const helper = await docker('create', '--volume', `${this.files}:/files`, node, 'true');
    await docker('cp', `${content}/.`, `${helper}:/files`);
    await docker('rm', helper);
    // Healthy is only possible with the right backend: the health of the others is what the tests ask.
    await this.compose('up', '--detach', '--wait', 'remote', 'right');
    await this.compose('up', '--detach');
    for (const name of [...Object.keys(HOSTS), 'local'] as (Host | 'local')[]) {
      await answers(`${this.url(name)}/`);
    }
  }

  url(name: Host | 'local' = 'right'): string {
    return `http://localhost:${this.ports[name]}`;
  }

  containerOf(service: Host | 'local' | 'remote'): Promise<string> {
    return this.compose('ps', '--all', '--quiet', service);
  }

  /** What the simulated backend got, in its order. */
  async received(): Promise<Received[]> {
    return (await this.lines('remote')).filter(({event}) => event === 'request') as unknown as Received[];
  }

  /** The lines of JSON that a container has written. */
  async lines(service: Host | 'local' | 'remote'): Promise<Record<string, unknown>[]> {
    return (await dockerLines('logs', await this.containerOf(service))).filter((line) => line.startsWith('{')).map((line) => JSON.parse(line) as Record<string, unknown>);
  }

  /** Everything that a container has written, to both outputs. Nginx writes its errors to the other one, and not as JSON. */
  async output(service: Host | 'local'): Promise<string> {
    const result = await execute('docker', ['logs', await this.containerOf(service)]);
    if (result.code !== 0) {
      throw new Error(result.output);
    }
    return result.output;
  }

  async delete(): Promise<void> {
    try {
      if (Object.keys(this.ports).length > 0) {
        await execute('docker', ['compose', '--project-name', this.project, '--file', this.file, 'down', '--timeout', '2', '--remove-orphans']);
      }
      await execute('docker', ['volume', 'rm', '--force', this.files]);
      await execute('docker', ['image', 'rm', `${this.project}-web`]);
    } finally {
      rmSync(this.folder, {recursive: true, force: true});
    }
  }

  private compose(...args: string[]): Promise<string> {
    return docker('compose', '--project-name', this.project, '--file', this.file, ...args);
  }

  /** A root, and below it the authority that signs, as the certificates of Azure have. */
  private async authority(name: string) {
    const folder = join(this.folder, name);
    mkdirSync(folder);
    const openssl = async (...args: string[]) => {
      const result = await execute('openssl', args, {cwd: folder});
      if (result.code !== 0) {
        throw new Error(`openssl ${args[0]}: ${result.output}`);
      }
    };
    const read = (file: string) => readFileSync(join(folder, file), 'utf8');
    const sign = async (file: string, subject: string, by: string, extensions: string) => {
      await openssl('req', '-new', '-newkey', 'rsa:2048', '-nodes', '-keyout', `${file}.key`, '-out', `${file}.csr`, '-subj', `/CN=${subject}`);
      writeFileSync(join(folder, `${file}.ext`), extensions);
      await openssl('x509', '-req', '-in', `${file}.csr`, '-CA', `${by}.crt`, '-CAkey', `${by}.key`, '-set_serial', `0x${randomBytes(8).toString('hex')}`,
        '-days', '2', '-sha256', '-extfile', `${file}.ext`, '-out', `${file}.crt`);
    };
    writeFileSync(join(folder, 'root.cnf'), '[req]\ndistinguished_name=dn\nx509_extensions=ca\n[dn]\n[ca]\nbasicConstraints=critical,CA:TRUE\nkeyUsage=critical,keyCertSign\n');
    await openssl('req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-keyout', 'root.key', '-out', 'root.crt', '-days', '2', '-subj', `/CN=Root ${name}`, '-config', 'root.cnf');
    await sign('issuing', `Issuing ${name}`, 'root', 'basicConstraints=critical,CA:TRUE\nkeyUsage=critical,keyCertSign\n');
    return {
      root: read('root.crt'),
      certificateFor: async (file: string) => {
        await sign(file, file, 'issuing', `basicConstraints=CA:FALSE\nextendedKeyUsage=serverAuth\nsubjectAltName=DNS:${file}\n`);
        return {key: read(`${file}.key`), cert: read(`${file}.crt`) + read('issuing.crt')};
      },
    };
  }
}

/** No system gives ports of this range to anybody. With Colima, Docker does not notice a port that a program of the Mac has. */
async function freePort(): Promise<number> {
  for (;;) {
    const port = 20_000 + Math.floor(Math.random() * 10_000);
    const taken = await new Promise<boolean>((done) => {
      const socket = createConnection({port, host: 'localhost'}, () => done(true)).on('error', () => done(false));
      socket.unref();
    });
    if (!taken) {
      return port;
    }
  }
}

async function answers(url: string): Promise<void> {
  const limit = Date.now() + 60_000;
  for (;;) {
    try {
      if ((await fetch(url)).ok) {
        return;
      }
    } catch {
      // Not started yet.
    }
    if (Date.now() > limit) {
      throw new Error(`${url} does not answer`);
    }
    await new Promise((done) => setTimeout(done, 200));
  }
}
