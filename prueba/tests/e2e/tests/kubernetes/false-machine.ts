import {execFileSync, spawn, type ChildProcess} from 'node:child_process';
import {appendFileSync, chmodSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, symlinkSync, writeFileSync} from 'node:fs';
import {join} from 'node:path';
import {expect} from '@playwright/test';
import {type Checkout, type Result} from '../checkout';
import {look, skipped} from './false-state.cjs';
import {gitCheckout} from './manifests';
import {freePort, WebServer} from './other-program';

/*
 * A copy of the checkout with false programs in the PATH, so nothing of script.spec.ts can reach a cluster, Docker or ~/.kube/config of
 * this machine. What the programs say comes from a small state, which false-program.cjs reads and changes.
 */
export const NAME = 'northgate';
export const PROGRAMS = ['docker', 'kind', 'kubectl', 'helm'];
const TRAP = 'this file is not for cluster.sh\n';
/** Nothing here waits longer, except for the 60 s in which the gateway has to answer. */
const LONGEST_RUN = 80_000;
/** The log of a real gateway has a request some moments after its answer. */
const LOG_DELAY = 200;

export type Call = {run: string; program: string; args: string[]; access: string; id: string | null};
/** `mark` and `try` are the two places in the node that say which checkout and which `kind create cluster` made it. */
export type Node = {id: string; mark?: string; try?: string; isRunning: boolean; isPublished: boolean; port: number; removal?: Removal & {start: number}};
/** How many seconds Docker shows a node in each state while it removes it, and then refuses its name although it shows no node. */
export type Removal = {running: number; removing: number; dead: number; name: number};
export type Modes = {
  /** Docker needs this time to remove a node, and goes on when the command that asked for it is gone. Without it a node is gone at once. */
  removal?: Removal;
  /** `kind create cluster` fails and begins to remove its own node. */
  createRemovesItsNode?: boolean;
  /** A `kind create cluster` that finds the name taken leaves its lock file, as one that is killed at its end. */
  leavesLock?: boolean;
  /** `docker ps` shows the node, and it is gone before the next question. */
  isGoneAfterPs?: boolean;
  /** `docker ps` shows the node, and Docker never describes it. */
  inspectFails?: boolean;
  /** `docker inspect` needs this time for each answer, as the real one while it stops the programs of a node. */
  inspectSeconds?: number;
};
export type Release = {namespace: string; name: string; labels: Record<string, string>};
export type Cluster = {objects: Record<string, string>; releases: Release[]};
/** One call that goes wrong. The expression is for the program and its arguments. */
export type Fault = {at: RegExp; does: 'hold' | 'fail'; when: 'before' | 'after'};
type Options = {fault?: Fault; slot?: string; proxy?: string};
/** The seconds are the ones of the clock of the script: see false-clock.sh. */
export type Ended = Result & {errors: string; seconds: number};
export type Run = {id: string; child: ChildProcess; ended: Promise<Ended>; hasEnded: () => boolean};

export class FalseMachine {
  /** A port at which nothing answers. The clusters of this machine get it. */
  port = 0;
  /** The folder of the Docker that is used now. */
  state: string;
  readonly home: string;
  private readonly runs: Run[] = [];
  private gateway: WebServer | undefined;
  private timer: NodeJS.Timeout | undefined;
  private isBusy = false;

  private constructor(readonly checkout: Checkout) {
    this.state = join(checkout.tools, '../state');
    this.home = join(checkout.tools, '../home');
  }

  static async start(): Promise<FalseMachine> {
    const machine = new FalseMachine(await gitCheckout());
    const {checkout: {path, tools}, home} = machine;
    expect(existsSync(join(path, 'deploy/cluster.sh')), 'deploy/cluster.sh exists').toBe(true);
    machine.port = await freePort();
    machine.newDocker();
    mkdirSync(join(home, '.kube'), {recursive: true});
    writeFileSync(join(home, '.kube/config'), TRAP);
    // The programs of the system without the four, which a machine can also have there.
    const linked = new Set(PROGRAMS);
    for (const folder of ['/usr/bin', '/bin', '/usr/sbin', '/sbin']) {
      for (const file of existsSync(folder) ? readdirSync(folder) : []) {
        if (!linked.has(file)) {
          linked.add(file);
          symlinkSync(join(folder, file), join(tools, file));
        }
      }
    }
    return machine;
  }

  private newDocker(): void {
    mkdirSync(this.state);
    for (const file of ['calls.txt', 'gateway-log.txt', 'skipped.txt']) {
      writeFileSync(join(this.state, file), '');
    }
    this.memory = 8 * 1024 ** 3;
    this.images = [];
    this.node = null;
    this.cluster = {objects: {}, releases: []};
    this.modes = {};
  }

  /** Another DOCKER_HOST for the same checkout: its own node, images and calls. The first one is `state`. */
  async useDocker(name: string): Promise<void> {
    this.state = join(this.checkout.tools, '..', name);
    if (!existsSync(this.state)) {
      this.newDocker();
    }
    // The other one no longer has the port of this machine.
    await expect.poll(() => !this.isBusy && (!this.gateway || this.gateway.port === this.publishedPort())).toBe(true);
  }

  /** Also after a failure: ends the programs that this test started, and nothing else. */
  async delete(): Promise<void> {
    clearInterval(this.timer);
    this.runs.forEach((run) => kill(run, 'SIGKILL'));
    await Promise.all(this.runs.map(({ended}) => ended));
    await expect.poll(() => this.isBusy).toBe(false);
    await this.gateway?.stop();
    this.checkout.delete();
  }

  install(...programs: string[]): void {
    for (const program of programs) {
      const file = join(this.checkout.tools, program);
      writeFileSync(file, `#!${process.execPath}\nrequire(${JSON.stringify(join(__dirname, 'false-program.cjs'))});\n`);
      chmodSync(file, 0o755);
    }
  }

  /** The program is not on this machine. */
  uninstall(program: string): void {
    rmSync(join(this.checkout.tools, program), {force: true});
  }

  private read<T>(file: string): T {
    return JSON.parse(readFileSync(join(this.state, file), 'utf8')) as T;
  }

  private write(file: string, value: unknown): void {
    writeFileSync(join(this.state, file), JSON.stringify(value));
  }

  /** The container of the node that Docker has. */
  get node(): Node | null { return look(this.state).node as Node | null; }
  set node(node: Node | null) { this.write('node.json', node); }
  get cluster(): Cluster { return this.read('cluster.json'); }
  set cluster(cluster: Cluster) { this.write('cluster.json', cluster); }
  get images(): string[] { return this.read('images.json'); }
  set images(images: string[]) { this.write('images.json', images); }
  set modes(modes: Modes) { this.write('modes.json', modes); }
  set memory(bytes: number) { writeFileSync(join(this.state, 'memory.txt'), String(bytes)); }

  set isDockerGone(isGone: boolean) {
    const file = join(this.state, 'docker-gone');
    if (isGone) {
      writeFileSync(file, '');
    } else {
      rmSync(file, {force: true});
    }
  }

  /** The place in the node by which a checkout knows its own cluster: the hash of its path. */
  get mark(): string {
    return `/northgate-checkout-${execFileSync('git', ['hash-object', '--stdin'], {input: this.checkout.path, encoding: 'utf8'}).trim()}`;
  }

  local(file: 'id' | 'kubeconfig' | 'kubeconfig.lock'): string {
    return join(this.checkout.path, '.local', `kind-${NAME}.${file}`);
  }

  /** The file of the cluster: the ID of its node, or what a stopped command left. */
  get idFile(): string | undefined {
    return existsSync(this.local('id')) ? readFileSync(this.local('id'), 'utf8').trim() : undefined;
  }

  /** What a checkout keeps of the cluster that it created, or of a command that did not end. */
  remember(id: string): void {
    mkdirSync(join(this.checkout.path, '.local'), {recursive: true});
    writeFileSync(this.local('id'), id && `${id}\n`);
    writeFileSync(this.local('kubeconfig'), 'apiVersion: v1\nkind: Config\n', {mode: 0o600});
  }

  /**
   * From now on Docker listens at the port of the node, and the gateway behind it answers and writes its log. A port that somebody
   * else had when the node started stays closed, until the node starts again.
   */
  publish(): void {
    const look = async () => {
      if (this.isBusy) {
        return;
      }
      this.isBusy = true;
      try {
        const port = this.publishedPort();
        if (this.gateway && this.gateway.port !== port) {
          await this.gateway.stop();
          this.gateway = undefined;
        }
        if (port && !this.gateway) {
          this.gateway = await WebServer.start('127.0.0.1', port, (path) => {
            setTimeout(() => existsSync(this.state) && appendFileSync(join(this.state, 'gateway-log.txt'), `${JSON.stringify({event: 'request', path})}\n`), LOG_DELAY);
          });
        }
      } finally {
        this.isBusy = false;
      }
    };
    this.timer = setInterval(() => void look(), 50);
  }

  private publishedPort(): number | undefined {
    try {
      const {node} = this;
      return node?.isRunning && node.isPublished ? node.port : undefined;
    } catch {
      // A program writes the file.
      return undefined;
    }
  }

  /** Starts `deploy/cluster.sh` in a process group of its own, as a terminal does. */
  start(command: string, {fault, slot = String(this.port - 28080), proxy}: Options = {}): Run {
    const id = `${this.runs.length + 1}`;
    const {state} = this;
    const started = performance.now();
    const child = spawn(join(this.checkout.path, 'deploy/cluster.sh'), [command, NAME], {
      cwd: this.checkout.path, detached: true, stdio: ['ignore', 'pipe', 'pipe'],
      env: {
        ...process.env, BASE_URL: undefined, PATH: this.checkout.tools, HOME: this.home, KUBECONFIG: undefined, DOCKER_HOST: `unix://${state}/docker.sock`, HARNESS_SLOT: slot,
        http_proxy: proxy, ALL_PROXY: proxy, all_proxy: undefined, NO_PROXY: undefined, no_proxy: undefined,
        BASH_ENV: join(__dirname, 'false-clock.sh'), FAKE_STATE: state, FAKE_ID: this.local('id'), FAKE_NAME: NAME, FAKE_RUN: id, FAKE_AT: fault?.at.source, FAKE_DO: fault?.does, FAKE_WHEN: fault?.when,
      },
    });
    let [stdout, errors, hasEnded] = ['', '', false];
    child.stdout.on('data', (text: Buffer) => { stdout += text; });
    child.stderr.on('data', (text: Buffer) => { errors += text; });
    const run: Run = {
      id, child, hasEnded: () => hasEnded,
      // `close` comes when every program that has the output of the script has ended, also the ones that outlive it.
      ended: new Promise((done, fail) => {
        child.on('error', fail);
        child.on('close', (code) => {
          hasEnded = true;
          clearTimeout(timer);
          done({code: code ?? -1, stdout, errors, output: stdout + errors, seconds: (performance.now() - started + skipped(state, id)) / 1000});
        });
      }),
    };
    const timer = setTimeout(() => { errors += `\nStopped by the test after ${LONGEST_RUN / 1000} s.`; kill(run, 'SIGKILL'); }, LONGEST_RUN);
    this.runs.push(run);
    return run;
  }

  async run(command: string, options: Options = {}): Promise<Ended & {id: string}> {
    const {id, ended} = this.start(command, options);
    return {id, ...await ended};
  }

  /** Until the program with the fault waits. */
  async held(run: Run): Promise<void> {
    const file = join(this.state, `held-${run.id}.txt`);
    await expect.poll(() => existsSync(file) || run.hasEnded(), {message: 'the program that waits was started', timeout: 30_000, intervals: [50]}).toBe(true);
    expect(existsSync(file), run.hasEnded() ? `It ended before: ${(await run.ended).output}` : '').toBe(true);
  }

  letGoOn(run: Run): void {
    writeFileSync(join(this.state, `go-on-${run.id}`), '');
  }

  /** Stops the script while one of its programs works, with a signal for all of them, as a terminal sends it. */
  async interrupt(command: string, at: RegExp, signal: NodeJS.Signals, when: Fault['when'] = 'after'): Promise<Ended> {
    const run = this.start(command, {fault: {at, does: 'hold', when}});
    await this.held(run);
    kill(run, signal);
    return run.ended;
  }

  calls(run?: string): Call[] {
    const calls = readFileSync(join(this.state, 'calls.txt'), 'utf8').split('\n').filter(Boolean).map((line) => JSON.parse(line) as Call);
    return run === undefined ? calls : calls.filter((call) => call.run === run);
  }

  /** The calls that can change something. */
  changes(run?: string): string[] {
    return this.calls(run).filter((call) => !onlyAsks(call)).map(({program, args}) => `${program} ${args.join(' ')}`);
  }

  /** The calls that create or delete the cluster, or start its node, in their order. */
  clusterChanges(run: string): string[] {
    return this.changes(run).flatMap((call) => /^(kind (?:create|delete)|docker (?:container )?(?:re)?start)\b/.exec(call)?.[1] ?? []);
  }

  /** Every file of the copy with its content, and the ones of the home folder. */
  files(): Record<string, string> {
    const found: Record<string, string> = {};
    for (const folder of [this.checkout.path, this.home]) {
      for (const entry of readdirSync(folder, {withFileTypes: true, recursive: true})) {
        const path = join(entry.parentPath, entry.name);
        if (entry.isFile() && (folder === this.home || !/\/\.git\/|\/prueba\/|\/docs\/|\/reference\//.test(path))) {
          found[path] = `${statSync(path).mode} ${readFileSync(path, 'latin1')}`;
        }
      }
    }
    return found;
  }

  /** Whether the file of the person is as before. */
  leftHomeAlone(): boolean {
    return readFileSync(join(this.home, '.kube/config'), 'utf8') === TRAP;
  }
}

/** The script and the programs that it started. While one of them has its output open, their group is still the one of this test. */
export function kill(run: Run, signal: NodeJS.Signals): void {
  if (!run.hasEnded()) {
    try {
      process.kill(-run.child.pid!, signal);
    } catch {
      // They ended at this moment.
    }
  }
}

/** A call that only asks. Everything else can change something. */
function onlyAsks({program, args}: Call): boolean {
  const words = args.filter((arg) => !arg.startsWith('-')).join(' ');
  return {
    docker: /^(ps|inspect|info|version|images|(container|image|network|volume) (ls|list|inspect)|container port|port)\b/,
    kind: /^(get (clusters|nodes)|version)\b/,
    kubectl: /^version\b/,
    helm: /^version\b/,
  }[program]!.test(words) || (args.length === 1 && args[0] === '--version');
}
