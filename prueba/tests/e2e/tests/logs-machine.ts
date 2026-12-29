import {createHash} from 'node:crypto';
import {chmodSync, existsSync, mkdirSync, readdirSync, readFileSync, realpathSync, renameSync, statSync, writeFileSync} from 'node:fs';
import {dirname, join} from 'node:path';
import {expect} from '@playwright/test';
import {Checkout, execute, type Result, type Running} from './checkout';

/** 1 is the normal output of the program in the container, 2 its error output. */
export type Pieces = [1 | 2, string][];
/** `code` and `error` are the end of the program that shows the log, after its lines. With `hangs` it does not end. */
type Console = {pieces: Pieces; code?: number; error?: string; hangs?: boolean};
export type Container = Console & {id: string; name: string; status: string; labels: Record<string, string>};
/** `creating` and `unplaced` have not started. `restarting` ended with an error, and has the log of its last try. */
export type Pod = Console & {name: string; labels: Record<string, string>; status: 'running' | 'creating' | 'unplaced' | 'restarting'};
export type State = {
  docker: {containers: Container[]; down?: string; list?: {only?: number; code?: number; error?: string}};
  kubectl: {pods: Pod[]; down?: string; hangs?: boolean};
};
export type Call = {program: string; args: string[]; files: {name: string; mode: string}[]};

const OLDER = '{"message":"from the call before"}\nwithout an end of the line';
const NOTES = 'a file of the person';

/** A pod of the API in the cluster of development. */
export const pod = (name: string, console: Console, {status = 'running' as Pod['status'], of = 'api'} = {}): Pod =>
  ({...console, name, status, labels: {'app.kubernetes.io/name': of}});

/** A checkout with only false programs, so nothing here can reach Docker, a cluster or ~/.kube/config of this machine. */
export class LogsMachine {
  private readonly checkout = new Checkout();
  readonly folder: string;
  private readonly file: string;
  private readonly state: string;
  private readonly recorded: string;
  private readonly home: string;

  /** @param name of the folder of the checkout */
  constructor(name = 'checkout') {
    const parent = dirname(this.checkout.path);
    this.folder = join(parent, name);
    if (this.folder !== this.checkout.path) {
      renameSync(this.checkout.path, this.folder);
    }
    this.file = join(this.folder, 'logs/applog.txt');
    [this.state, this.recorded, this.home] = ['state.json', 'calls', 'home'].map((one) => join(parent, one));
    mkdirSync(join(this.home, '.kube'), {recursive: true});
    writeFileSync(join(this.home, '.kube/config'), 'the access to another cluster');
    mkdirSync(join(this.folder, '.local'));
    writeFileSync(this.access, 'the access to the cluster of development');
    writeFileSync(this.recorded, '');
    for (const program of ['docker', 'kubectl']) {
      this.checkout.replaceTool(program, `exec "${process.execPath}" "${join(__dirname, 'false-logs.cjs')}" ${program} "$@"`);
    }
  }

  get access(): string {
    return join(this.folder, '.local/kind-northgate-dev.kubeconfig');
  }

  /** The name that run.sh gives to a copy of this folder. */
  project(slot: number, verify = ''): string {
    return `northgate${verify}-${slot}-${createHash('sha256').update(this.folder).digest('hex').slice(0, 6)}`;
  }

  /** A container that Compose made. Without other values: of the API of the copy with slot 0 in this folder. */
  container(name: string, console: Console,
    {status = 'running', project = this.project(0), folder = this.folder, service = 'api', oneoff = 'False'} = {}): Container {
    return {
      ...console, name, status, id: createHash('sha256').update(name).digest('hex'),
      labels: {
        'com.docker.compose.project': project, 'com.docker.compose.project.working_dir': folder,
        'com.docker.compose.project.config_files': join(folder, 'compose.yaml'),
        'com.docker.compose.service': service, 'com.docker.compose.oneoff': oneoff,
      },
    };
  }

  /** The one that is not named does not answer. */
  set({
    docker = {containers: [], down: 'error during connect: the false Docker is off'},
    kubectl = {pods: [], down: 'The connection to the server was refused: the false cluster is off'},
  }: Partial<State>): void {
    const access = existsSync(this.access) ? realpathSync(this.access) : this.access;
    writeFileSync(this.state, JSON.stringify({docker, kubectl, access, logs: join(this.folder, 'logs')}));
  }

  /** An older result, which others can read, and a file that is not of the script. */
  leaveOlderFile(): void {
    mkdirSync(join(this.folder, 'logs'));
    writeFileSync(this.file, OLDER);
    chmodSync(this.file, 0o644);
    writeFileSync(join(this.folder, 'logs/notes.txt'), NOTES);
  }

  expectOlderFile(): void {
    expect(this.names(), 'files in logs/').toEqual(['applog.txt', 'notes.txt']);
    expect(this.content(), 'the older file').toBe(OLDER);
    expect(this.mode(), 'the mode of the older file').toBe('644');
    expect(readFileSync(join(this.folder, 'logs/notes.txt'), 'utf8')).toBe(NOTES);
  }

  names(): string[] {
    const folder = join(this.folder, 'logs');
    return existsSync(folder) ? readdirSync(folder).sort((one, other) => one.localeCompare(other)) : [];
  }

  content(): string {
    expect(existsSync(this.file), 'logs/applog.txt is there').toBe(true);
    return readFileSync(this.file, 'utf8');
  }

  mode(): string {
    return (statSync(this.file).mode & 0o777).toString(8);
  }

  calls(): Call[] {
    return readFileSync(this.recorded, 'utf8').split('\n').filter(Boolean).map((line) => JSON.parse(line) as Call);
  }

  /** With a umask that lets everybody read a new file. `script` is another way to the same file. */
  run(args: string[] = [], env: NodeJS.ProcessEnv = {}, {script = join(this.folder, 'logs.sh'), from = this.folder} = {}): Promise<Result> {
    this.expectScript();
    return execute('/bin/sh', ['-c', 'umask 022; exec "$0" "$@"', script, ...args], {cwd: from, env: this.environment(env)});
  }

  /** As in a terminal, for Ctrl-C. Only for a folder with its usual name. */
  start(args: string[] = []): Running {
    this.expectScript();
    return this.checkout.start('logs.sh', args, this.environment({}));
  }

  expectOnlyReads(): void {
    const reads = ({program, args}: Call) => program === 'docker'
      ? /^(?:container )?(?:ps|ls|logs|inspect|info|version)\b/.test(args.join(' '))
      : args.some((word) => ['get', 'logs'].includes(word));
    expect(this.calls().filter((call) => !reads(call)).map(({program, args}) => [program, ...args].join(' ')), 'calls that do more than read').toEqual([]);
  }

  delete(): void {
    this.checkout.delete();
  }

  private expectScript(): void {
    expect(existsSync(join(this.folder, 'logs.sh')), 'logs.sh is in the root folder').toBe(true);
  }

  /** Nothing of the person who runs the tests. */
  private environment(env: NodeJS.ProcessEnv): NodeJS.ProcessEnv {
    return {
      ...process.env, BASE_URL: undefined, HARNESS_SLOT: undefined, NORTHGATE_VERIFY: undefined, COMPOSE_PROJECT_NAME: undefined,
      DOCKER_HOST: undefined, DOCKER_CONTEXT: undefined, KUBECONFIG: join(this.home, '.kube/config'), HOME: this.home,
      PATH: `${this.checkout.tools}:/usr/bin:/bin:/usr/sbin:/sbin`,
      FALSE_LOGS_STATE: this.state, FALSE_LOGS_CALLS: this.recorded, ...env,
    };
  }
}
