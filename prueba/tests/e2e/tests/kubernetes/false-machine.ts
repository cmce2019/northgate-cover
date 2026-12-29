import {execFileSync, spawn, type ChildProcess} from 'node:child_process';
import {appendFileSync, chmodSync, existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, statSync, symlinkSync, writeFileSync} from 'node:fs';
import {join} from 'node:path';
import {expect} from '@playwright/test';
import {type Checkout, type Result} from '../checkout';
import {ReservedPort} from '../ports';
import {look, now, skipped} from './false-state.cjs';
import {gitCheckout} from './manifests';
import {WebServer} from './other-program';

/*
 * A copy of the checkout with false programs in the PATH, so nothing of script.spec.ts and environment.spec.ts can reach a cluster, Docker or ~/.kube/config of
 * this machine. What the programs say comes from a small state, which false-program.cjs reads and changes.
 */
export const NAME = 'northgate';
export const PROGRAMS = ['docker', 'kind', 'kubectl', 'helm'];
/** The false git gives it every question that is not for the server. */
export const REAL_GIT = ['/usr/bin/git', '/bin/git'].find((file) => existsSync(file));
const TRAP = 'this file is not for cluster.sh\n';
/** Nothing here waits longer: most of the 180 s in which the gateway has to answer are skipped, and none of the 30 s of the lock. */
const LONGEST_RUN = 100_000;
/**
 * The log of a real gateway has a request some moments after its answer. Not for aks.sh: when it waits with `kubectl wait`, its SECONDS learn of those
 * minutes only with its next `sleep`, and they would count for the gateway.
 */
const LOG_DELAY = 200;
/** The false one gives it its work. */
const SED = ['/usr/bin/sed', '/bin/sed'].find((file) => existsSync(file));

/** How a script asked the server of Git: the variables and the folder that `git` got. */
export type Question = {run: string; args: string[]; env: NodeJS.ProcessEnv; folder: string};
/** `marks` only for aks.sh: `@aks` or `@local`, the cluster of the call, and the kinds that it sends. */
export type Call = {marks?: string[]; run: string; program: string; args: string[]; access: string; id: string | null; host?: string; context?: string};
/**
 * `mark` is the place in the node that says which checkout made it. The scripts before 2026-12-27 also gave it a `try`. `isHalfMade` is a node
 * without its network, which never gets ready. `appears`: see `look` in false-state.cjs.
 */
export type Node = {
  id: string; mark?: string; try?: string; isRunning: boolean; isPublished: boolean; port: number; isHalfMade?: boolean;
  removal?: Removal & {start: number}; appears?: {after: number; start?: number};
};
/** The node of another cluster on the same Docker, with the images of its label. `mark` is the one of the checkout that created it. */
export type Other = {name: string; id: string; mark: string; port: number; isRunning: boolean; images: string[]};
/** How many seconds Docker shows a node in each state while it removes it. */
export type Removal = {running: number; removing: number; dead: number};
export type Modes = {
  /** Docker needs this time to remove a node, and goes on when the command that asked for it is gone. Without it a node is gone at once. */
  removal?: Removal;
  /** `kind create cluster` fails and begins to remove its own node. */
  createRemovesItsNode?: boolean;
  /**
   * `docker run` of `kind` sends its request, and Docker makes the node later, also when `kind` is gone. A `kind` that lives ends when the node is there.
   * Without it: these seconds after the first `docker ps` that did not show it. 0 is just after that look.
   */
  appearsAfter?: number;
  /** `kind create cluster` makes a node that never gets ready. */
  isHalfMade?: boolean;
  /** Another node, for example of another checkout, that gets the name just after a node was removed. */
  nextNode?: Node;
  /** The address of the active Docker context: the first question gets the first one, and so on. Without it the question fails. */
  contexts?: string[];
  /** The image of the node was never downloaded. */
  hasNoNodeImage?: boolean;
  /** `docker ps` shows the node, and it is gone before the next question. */
  isGoneAfterPs?: boolean;
  /** `docker ps` shows the node, and Docker never describes it. */
  inspectFails?: boolean;
  /** The API of the cluster takes the connection and never answers. */
  isClusterSilent?: boolean;
  /** The log of the gateway stays empty, as when another program answers at the port. */
  isLogEmpty?: boolean;
  /** `docker inspect` needs this time for each answer, as the real one while it stops the programs of a node. */
  inspectSeconds?: number;
  /** The gateway does not accept this one, such as `httproute/api`, and says why in the message of this condition. */
  refused?: {object: string; condition: 'Accepted' | 'ResolvedRefs' | 'Programmed'; message: string};
};
/** A Deployment of the application with the reason of its condition `Progressing`. `isHopeless` is one that a new start does not help. */
export type Deployment = {name: string; reason: 'NewReplicaSetAvailable' | 'ReplicaSetUpdated' | 'ProgressDeadlineExceeded'; isAvailable?: boolean; isHopeless?: boolean};
export type Release = {namespace: string; name: string; labels: Record<string, string>};
/** What Argo CD says of its application, with the message of its last operation or of an error with Git. */
export type ArgoStatus = {
  sync: 'Synced' | 'OutOfSync' | 'Unknown'; health: 'Healthy' | 'Progressing' | 'Degraded' | 'Missing';
  phase?: 'Running' | 'Succeeded' | 'Failed' | 'Error'; message?: string; condition?: string;
  resources?: {kind: string; name: string; status?: string; hookPhase?: string; message: string}[];
};
/** What Argo CD says from so many milliseconds after the start. */
export type Steps = {after: number; status: ArgoStatus}[];
/**
 * It needs `refreshSeconds` to look at Git, or 1. With `answerSeconds` each question for the application needs that time, so minutes pass soon.
 * kubectl writes `warning` in its error output each time, and works.
 */
export type Argocd = {afterCreate?: Steps; afterRefresh?: Steps; afterOperation?: Steps; refreshSeconds?: number; answerSeconds?: number; warning?: string};
export type Cluster = {
  objects: Record<string, string>; releases: Release[]; namespaces?: string[];
  /** The values of each Secret that a script made or that the test puts there. They open nothing. */
  secrets?: Record<string, Record<string, string>>;
  application?: {name: string; since: number; status?: ArgoStatus; steps?: Steps};
};
/** One call that goes wrong. The expression is for the program and its arguments. Only the first `times` calls fail, and each needs `seconds` of the clock. */
export type Fault = {at: RegExp; does: 'hold' | 'fail'; when: 'before' | 'after'; times?: number; seconds?: number};
/** `path` is another way to write the folder of the checkout, and `env` changes variables. `args` come after the command. */
type Options = {fault?: Fault; slot?: string; proxy?: string; path?: string; env?: NodeJS.ProcessEnv; args?: string[]; script?: Script};
export type Script = 'cluster.sh' | 'environment.sh' | 'aks.sh';
/** Where each script is in `extras/deploy/`. */
const pathOf = (script: Script): string => (script === 'aks.sh' ? 'aks/aks.sh' : script);

/** An object as a script sent it to a cluster. The values of a Secret are in Base64, as Kubernetes keeps them. */
export type Sent = {apiVersion: string; kind: string; metadata: {name: string; namespace?: string; labels?: Record<string, string>}; data?: Record<string, string>; [field: string]: any};
/** The objects by `<namespace>/<kind>/<name>`. */
export type World = {objects: Record<string, Sent>; applications: Record<string, {name: string; half: 'backend' | 'page'; spec: any}>};
/** A token that a script asked for. `run` is the one of the script, and `duration` what it asked for. */
export type Token = {token: string; account: string; namespace: string; where: 'aks' | 'local'; run: string; duration?: string};
/**
 * The cluster of the backend, for aks.sh: its address, its authority in Base64, and when each token ends, whatever the script asks for. AKS can refuse
 * the tokens of an account, or be out of reach.
 */
export type Aks = {server: string; ca: string; tokensEnd: string; tokens: Token[]; refuses?: string[]; isSilent?: boolean; world?: World};
/** The seconds are the ones of the clock of the script: see false-clock.sh. */
export type Ended = Result & {errors: string; seconds: number};
export type Run = {id: string; command: string; child: ChildProcess; ended: Promise<Ended>; hasEnded: () => boolean; output: () => string};

export class FalseMachine {
  /** A port at which nothing answers. The clusters of this machine get it, and no other test until `delete`. */
  port = 0;
  private reserved: ReservedPort | undefined;
  /** The folder of the Docker that is used now. */
  state: string;
  readonly home: string;
  /** What the gateway answers at HEALTH and LOGIN. */
  status: (path: string) => number = () => 200;
  private readonly dockers = new Set<string>();
  private readonly runs: Run[] = [];
  private gateway: WebServer | undefined;
  private timer: NodeJS.Timeout | undefined;
  private isBusy = false;
  /** The cluster that the programs know. */
  name = NAME;

  private constructor(readonly checkout: Checkout, private readonly script: Script) {
    this.state = join(checkout.tools, '../state');
    this.home = join(checkout.tools, '../home');
  }

  static async start(script: Script = 'cluster.sh'): Promise<FalseMachine> {
    const machine = new FalseMachine(await gitCheckout(), script);
    const {checkout: {path, tools}, home} = machine;
    expect(existsSync(join(path, 'extras/deploy', pathOf(script))), `extras/deploy/${pathOf(script)} exists`).toBe(true);
    machine.reserved = await ReservedPort.reserve();
    machine.port = machine.reserved.port;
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
    for (const file of ['calls.txt', 'gateway-log.txt', 'skipped.txt', 'inputs.txt', 'operations.txt', 'restarts.txt', 'questions.txt']) {
      writeFileSync(join(this.state, file), '');
    }
    this.memory = 8 * 1024 ** 3;
    this.images = [];
    this.node = null;
    this.cluster = {objects: {}, releases: []};
    this.modes = {};
    this.deployments = ['api', 'keycloak', 'web'].map((name) => ({name, reason: 'NewReplicaSetAvailable'}));
    this.dockers.add(this.state);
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
    // A program in a session of its own is still there.
    this.runs.forEach((run) => this.killHeld(run));
    await this.untilFree();
    await expect.poll(() => this.isBusy).toBe(false);
    await this.gateway?.stop();
    await this.reserved?.release();
    this.checkout.delete();
  }

  install(...programs: string[]): void {
    for (const program of programs) {
      const file = join(this.checkout.tools, program);
      // Not through a link to the program of the system.
      rmSync(file, {force: true});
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
  /** Without the one of `name`. */
  get others(): Other[] { return existsSync(join(this.state, 'others.json')) ? this.read('others.json') : []; }
  set others(others: Other[]) { this.write('others.json', others); }
  get images(): string[] { return this.read('images.json'); }
  set images(images: string[]) { this.write('images.json', images); }
  set modes(modes: Modes) { this.write('modes.json', modes); }
  /** The ones of `northgate`. */
  set deployments(deployments: Deployment[]) { this.write('deployments.json', deployments); }
  set memory(bytes: number) { writeFileSync(join(this.state, 'memory.txt'), String(bytes)); }

  /** Some seconds pass for Docker, and nobody waits for them. */
  pass(seconds: number): void {
    appendFileSync(join(this.state, 'skipped.txt'), `test ${seconds * 100}\n`);
  }

  /** The seconds that the scripts of this Docker did not wait until now. */
  get skippedSeconds(): number { return skipped(this.state) / 1000; }

  /** Until no false program works any more, on any Docker, also none whose script is gone. */
  async untilFree(): Promise<void> {
    const isAlive = (pid: string): boolean => {
      try {
        return process.kill(Number(pid), 0);
      } catch {
        return false;
      }
    };
    const files = () => [...this.dockers].map((state) => join(state, 'pids.txt')).filter((file) => existsSync(file));
    await expect.poll(() => files().flatMap((file) => readFileSync(file, 'utf8').split('\n').filter(Boolean)).filter(isAlive),
      {message: 'programs that still work', timeout: 30_000, intervals: [50]}).toEqual([]);
  }

  /** The time of the clock of the scripts, which Argo CD has too. */
  get now(): number { return now(this.state); }
  /** What the server of Git has, by the complete name. */
  set remote(remote: {refs: Record<string, string>; isGone?: boolean; isPrivate?: boolean}) { this.write('remote.json', remote); }
  /** What Argo CD does with a new application, when somebody asks it to look at Git again, and with an operation that somebody starts. */
  set argocd(argocd: Argocd) { this.write('argocd.json', argocd); }
  /** The same for the two applications of aks.sh. `answerSeconds` is for each question. */
  set halves(halves: {backend: Argocd; page: Argocd; answerSeconds?: number}) { this.write('argocd.json', halves); }
  get aks(): Aks { return this.read('aks.json'); }
  set aks(aks: Aks) { this.write('aks.json', aks); }
  /** What is in the local cluster of aks.sh. */
  get inLocal(): World { return this.read<{world?: World}>('cluster.json').world ?? {objects: {}, applications: {}}; }

  set origin(address: string | undefined) {
    const git = (...args: string[]) => execFileSync('git', ['-C', this.checkout.path, 'remote', ...args], {encoding: 'utf8'});
    if (git() !== '') {
      git('remove', 'origin');
    }
    if (address !== undefined) {
      git('add', 'origin', address);
    }
  }

  /** What the script gave to kubectl through its standard input, without the passwords. */
  inputs(run: string): string[] {
    return this.lines<{run: string; input: string}>('inputs.txt').filter((one) => one.run === run).map(({input}) => input);
  }

  /** The operations of Argo CD that the script started. */
  operations(): Record<string, any>[] {
    return this.lines('operations.txt');
  }

  /**
   * The Deployments that the script started again, each with how many operations it had started before that. For aks.sh also the run of the script,
   * and the run that made the access of the page that was in the local cluster at that moment.
   */
  restarts(): {name: string; operations: number; run?: string; accessOf?: string}[] {
    return this.lines('restarts.txt');
  }

  questions(run: string): Question[] {
    return this.lines<Question>('questions.txt').filter((one) => one.run === run);
  }

  private lines<T>(file: string): T[] {
    return readFileSync(join(this.state, file), 'utf8').split('\n').filter(Boolean).map((line) => JSON.parse(line) as T);
  }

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

  local(file: 'id' | 'kubeconfig' | 'kubeconfig.lock' | 'log'): string {
    return join(this.checkout.path, '.local', `kind-${this.name}.${file}`);
  }

  /** The file that tells `stop` of harness.json that there may be a cluster. What is in it does not matter. */
  get idFile(): string | undefined {
    return existsSync(this.local('id')) ? readFileSync(this.local('id'), 'utf8').trim() : undefined;
  }

  /** Every file that this checkout keeps of the cluster. */
  get localFiles(): string[] {
    const folder = join(this.checkout.path, '.local');
    return existsSync(folder) ? readdirSync(folder).filter((file) => file.startsWith(`kind-${this.name}`)) : [];
  }

  /** What a checkout keeps of its cluster. Older scripts wrote an ID or other lines, so any text can be there. */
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
            const log = () => existsSync(this.state) && appendFileSync(join(this.state, 'gateway-log.txt'), `${JSON.stringify({event: 'request', path})}\n`);
            if (this.script === 'aks.sh') {
              log();
            } else {
              setTimeout(log, LOG_DELAY);
            }
          }, (path) => this.status(path));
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

  /** Starts the script in a process group of its own, as a terminal does. */
  start(command: string, {fault, slot = String(this.port - 28080), proxy, path = this.checkout.path, env, args = [NAME], script = this.script}: Options = {}): Run {
    const id = `${this.runs.length + 1}`;
    const {state} = this;
    const started = performance.now();
    const fakes = {
      FAKE_STATE: state, FAKE_ID: this.local('id'), FAKE_NAME: this.name, FAKE_SED: SED, FAKE_GIT: REAL_GIT, FAKE_SCRIPT: script,
      FAKE_RUN: id, FAKE_AT: fault?.at.source, FAKE_DO: fault?.does, FAKE_WHEN: fault?.when,
      FAKE_TIMES: fault?.times?.toString(), FAKE_SECONDS: fault?.seconds?.toString(),
    };
    // The false git gets no variable of this machine. In one step, because the git of another script can read it now.
    const file = join(this.checkout.tools, 'git.json');
    writeFileSync(`${file}.new`, JSON.stringify(fakes));
    renameSync(`${file}.new`, file);
    const child = spawn(join(path, 'extras/deploy', pathOf(script)), [command, ...args], {
      cwd: path, detached: true, stdio: ['ignore', 'pipe', 'pipe'],
      env: {
        ...process.env, BASE_URL: undefined, PATH: this.checkout.tools, HOME: this.home, KUBECONFIG: undefined, DOCKER_HOST: `unix://${state}/docker.sock`, DOCKER_CONTEXT: undefined, HARNESS_SLOT: slot,
        http_proxy: proxy, ALL_PROXY: proxy, all_proxy: undefined, NO_PROXY: undefined, no_proxy: undefined,
        BASH_ENV: join(__dirname, 'false-clock.sh'), ...fakes, ...env,
      },
    });
    let [stdout, errors, hasEnded] = ['', '', false];
    child.stdout.on('data', (text: Buffer) => { stdout += text; });
    child.stderr.on('data', (text: Buffer) => { errors += text; });
    const run: Run = {
      id, command, child, hasEnded: () => hasEnded, output: () => stdout + errors,
      // `close` comes when every program that has the output of the script has ended. A step whose output is a file can go on after it: see `untilFree`.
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
    const file = this.heldFile(run);
    await expect.poll(() => existsSync(file) || run.hasEnded(), {message: 'the program that waits was started', timeout: 30_000, intervals: [50]}).toBe(true);
    expect(existsSync(file), run.hasEnded() ? `It ended before: ${(await run.ended).output}` : '').toBe(true);
  }

  letGoOn(run: Run): void {
    writeFileSync(join(this.state, `go-on-${run.id}`), '');
  }

  private heldFile(run: Run): string {
    return join(this.state, `held-${run.id}.txt`);
  }

  /** Kills only the program that waits, and neither its script nor another program. */
  killHeld(run: Run): void {
    if (existsSync(this.heldFile(run)) && !existsSync(join(this.state, `go-on-${run.id}`))) {
      try {
        process.kill(Number(readFileSync(this.heldFile(run), 'utf8')), 'SIGKILL');
      } catch {
        // The signal for its group already ended it.
      }
    }
  }

  /**
   * Stops the script while one of its programs works, with a signal for the whole group, as a terminal sends it. Then a program that the signal
   * did not reach goes on, and can still work when this returns.
   */
  async interrupt(command: string, at: RegExp, signal: NodeJS.Signals, when: Fault['when'] = 'after', options: Options = {}): Promise<Ended> {
    const run = this.start(command, {...options, fault: {at, does: 'hold', when}});
    await this.held(run);
    kill(run, signal);
    this.letGoOn(run);
    return run.ended;
  }

  calls(run?: string): Call[] {
    const calls = this.callsOf(this.state);
    return run === undefined ? calls : calls.filter((call) => call.run === run);
  }

  /** The calls that can change something. */
  changes(run?: string): string[] {
    return this.calls(run).filter((call) => !onlyAsks(call, this.script)).map(({program, args}) => `${program} ${args.join(' ')}`);
  }

  /** What a `create` of this test did to delete a node, on every Docker, and each call of `kind delete`: always nothing. */
  forbiddenCalls(): string[] {
    const creates = new Set(this.runs.filter(({command}) => command === 'create').map(({id}) => id));
    return [...this.dockers].flatMap((state) => this.callsOf(state)).map(({run, program, args}) => ({run, line: `${program} ${args.join(' ')}`}))
      .filter(({run, line}) => line.startsWith('kind delete') || (creates.has(run) && /^docker (container )?rm\b/.test(line))).map(({line}) => line);
  }

  private callsOf(state: string): Call[] {
    return readFileSync(join(state, 'calls.txt'), 'utf8').split('\n').filter(Boolean).map((line) => JSON.parse(line) as Call);
  }

  /** The calls that create or delete the cluster, or start its node, in their order. */
  clusterChanges(run: string): string[] {
    return this.changes(run).flatMap((call) => /^(kind (?:create|delete)|docker (?:container )?(?:(?:re)?start|rm))\b/.exec(call)?.[1] ?? []);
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

// A second create of an environment may have to ask its cluster before it changes something.
const KUBECTL_ASKS: Record<Script, RegExp> = {
  'cluster.sh': /^version\b/, 'environment.sh': /^(version|get)\b/, 'aks.sh': /^(version|get|auth (whoami|can-i)|config (view|current-context))\b/,
};

/** A call that only asks. Everything else can change something. */
function onlyAsks({program, args}: Call, script: Script): boolean {
  // aks.sh names one of two clusters in each call, before the verb.
  const isValue = (i: number) => (program === 'git' && args[i - 1] === '-c') || (script === 'aks.sh' && program === 'kubectl' && ['--kubeconfig', '--context', '--namespace', '-n'].includes(args[i - 1]));
  const words = args.filter((arg, i) => !arg.startsWith('-') && !isValue(i)).join(' ');
  return {
    docker: /^(ps|inspect|info|version|images|(container|context|image|network|volume) (ls|list|inspect)|container port|port)\b/,
    kind: /^(get (clusters|nodes)|version)\b/,
    kubectl: KUBECTL_ASKS[script],
    helm: /^version\b/,
    sed: /^/,
    git: /^ls-remote\b/,
  }[program]!.test(words) || (args.length === 1 && args[0] === '--version');
}
