import {spawn, type ChildProcess} from 'node:child_process';
import {chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync} from 'node:fs';
import {homedir, tmpdir} from 'node:os';
import {delimiter, join} from 'node:path';
import {expect} from '@playwright/test';
import {docker, dockerLines, execute, ownSlot, type Result} from '../checkout';
import {NAMESPACE, ROOT, type KubeObject} from './manifests';

/*
 * The cluster of the tests. Its name is also a lock: a second one with this name on the same machine is refused. The tests use
 * their own access file, never ~/.kube/config, and never the clusters northgate-dev and northgate-prod of a person.
 */
export const NAME = 'northgate';
export const NODE = `${NAME}-control-plane`;
export const PORT = 28080 + ownSlot;
export const URL_OF_CLUSTER = `http://localhost:${PORT}`;
export const ACCESS = join(ROOT, '.local', `kind-${NAME}.kubeconfig`);
export const SCRIPT = join(ROOT, 'extras/deploy/cluster.sh');
const PROGRAMS = ['kind', 'kubectl', 'helm'];
/** Ends a call in the list of calls. */
const END = '\u0001';
const TRAP = 'this file is not for cluster.sh\n';

export type Call = {program: string; args: string[]};

export async function nodeId(): Promise<string | undefined> {
  return (await dockerLines('ps', '--all', '--quiet', '--no-trunc', '--filter', `name=^/?${NODE}$`))[0];
}

/** Runs `cluster.sh`, or `environment.sh`, with a home folder of its own, and writes down what it calls and which container it creates. */
export class ClusterScript {
  private readonly folder = realpathSync(mkdtempSync(join(tmpdir(), 'northgate-cluster-')));
  private readonly tools = join(this.folder, 'tools');
  private readonly home = join(this.folder, 'home');
  private readonly created = join(this.folder, 'created.txt');
  private readonly log = join(this.folder, 'calls.txt');
  private readonly running = new Set<ChildProcess>();
  /** Everything that the script said, for the tests that look for a password. */
  output = '';

  private constructor(private readonly path: string, private readonly args: string[]) {}

  static async prepare(path = SCRIPT, args = [NAME]): Promise<ClusterScript> {
    const missing: string[] = [];
    const paths: Record<string, string> = {};
    for (const program of ['docker', ...PROGRAMS]) {
      const {code, stdout} = await execute('/bin/sh', ['-c', `command -v ${program}`]);
      paths[program] = stdout.trim();
      missing.push(...(code === 0 ? [] : [program]));
    }
    expect(missing, 'programs that NORTHGATE_CLUSTER=1 needs and this machine does not have').toEqual([]);
    expect(existsSync(path), `${path} exists`).toBe(true);
    // Not ours, or left by a run that was killed. Nobody but a person can know, so nothing touches it.
    expect(await nodeId(), `a cluster "${NAME}" is already on this machine. If it is of this checkout and nobody uses it, \
delete it with extras/deploy/cluster.sh delete ${NAME}`).toBeUndefined();

    const script = new ClusterScript(path, args);
    mkdirSync(script.tools);
    mkdirSync(join(script.home, '.kube'), {recursive: true});
    writeFileSync(join(script.home, '.kube/config'), TRAP);
    writeFileSync(script.created, '');
    writeFileSync(script.log, '');
    for (const [program, path] of Object.entries(paths)) {
      const file = join(script.tools, program);
      writeFileSync(file, wrapper(program, path, script.log, script.created));
      chmodSync(file, 0o755);
    }
    return script;
  }

  /** A time limit also stops the programs that the script started, so that nothing goes on while the cluster is deleted. */
  async run(command: 'create' | 'delete', minutes: number, path = this.path, slot = ownSlot): Promise<Result> {
    return this.start(command, minutes, path, slot).ended;
  }

  /**
   * A signal for the script and its group, as soon as the state is there. Fails if the script ends before. With Ctrl-C the script waits for a step that
   * changes the node, which is in a session of its own.
   */
  async interrupt(command: 'create' | 'delete', signal: 'SIGINT' | 'SIGKILL', minutes: number, state: string, isThere: () => Promise<boolean>): Promise<Result> {
    const {child, ended} = this.start(command, minutes, this.path, ownSlot);
    let result: Result | undefined;
    void ended.then((one) => { result = one; }, () => undefined);
    while (!result && !await isThere()) {
      await new Promise((done) => setTimeout(done, 100));
    }
    expect(result?.output, `${command} ended before this: ${state}`).toBeUndefined();
    stop(child, signal);
    return ended;
  }

  /** Ctrl-C to `delete` while Docker removes the node. Its event says that it began. */
  async interruptRemoval(id: string): Promise<Result> {
    const events = spawn('docker', ['events', '--since', '1h', '--filter', `container=${id}`, '--filter', 'event=kill', '--format', '{{index .Actor.Attributes "signal"}}']);
    let signals = '';
    events.stdout.on('data', (text: Buffer) => { signals += text; });
    try {
      return await this.interrupt('delete', 'SIGINT', 3, 'Docker began to remove the node', () => Promise.resolve(/^9$/m.test(signals)));
    } finally {
      events.kill();
    }
  }

  private start(command: string, minutes: number, path: string, slot: number): {child: ChildProcess; ended: Promise<Result>} {
    const child = spawn(path, [command, ...this.args], {
      cwd: ROOT, detached: true, stdio: ['ignore', 'pipe', 'pipe'],
      env: {
        ...process.env, PATH: `${this.tools}${delimiter}${process.env['PATH']}`, HARNESS_SLOT: String(slot), KUBECONFIG: undefined,
        HOME: this.home, DOCKER_CONFIG: process.env['DOCKER_CONFIG'] ?? join(homedir(), '.docker'),
      },
    });
    this.running.add(child);
    let [stdout, output] = ['', ''];
    child.stdout.on('data', (text: Buffer) => { stdout += text; output += text; });
    child.stderr.on('data', (text: Buffer) => { output += text; });
    const timer = setTimeout(() => { output += `\nStopped by the test after ${minutes} minutes.`; stop(child); }, minutes * 60_000);
    // `close` comes when every program that has the output of the script has ended, and not only the script.
    const ended = new Promise<Result>((done, fail) => {
      child.on('error', fail);
      child.on('close', (status) => {
        this.output += output;
        done({code: status ?? -1, stdout, output});
      });
    }).finally(() => {
      clearTimeout(timer);
      this.running.delete(child);
    });
    return {child, ended};
  }

  /** Whether Docker gave the ID of a node to the script. Only then can `cleanUp` know that it is ours. */
  hasCreatedNode(): boolean {
    return readFileSync(this.created, 'utf8').trim() !== '';
  }

  calls(): Call[] {
    const calls: Call[] = [];
    let words: string[] = [];
    for (const word of readFileSync(this.log, 'utf8').split('\0')) {
      if (word === END) {
        calls.push({program: words[0], args: words.slice(1)});
        words = [];
      } else {
        words.push(word);
      }
    }
    return calls;
  }

  /** Whether the script left the file of the person alone. */
  leftHomeAlone(): boolean {
    return readFileSync(join(this.home, '.kube/config'), 'utf8') === TRAP;
  }

  /** The images that the script built, by the name it gave them. */
  builtImages(): string[] {
    const names = this.calls().filter(({program, args}) => program === 'docker' && args.includes('build')).flatMap(({args}) =>
      args.flatMap((arg, i) => (arg === '-t' || arg === '--tag' ? [args[i + 1]] : /^--tag=/.test(arg) ? [arg.slice(6)] : [])));
    return [...new Set(names)];
  }

  /**
   * Leaves nothing behind, also if the script is wrong or was stopped halfway. Only what this object saw its own programs
   * create is removed here, by the ID that Docker gave: never a cluster of another checkout with the same name.
   */
  async cleanUp(): Promise<void> {
    try {
      this.running.forEach((child) => stop(child));
      const own = readFileSync(this.created, 'utf8').split('\n').filter((id) => /^[0-9a-f]{64}$/.test(id));
      const result = existsSync(this.path) && own.includes((await nodeId()) ?? '') ? await this.run('delete', 3) : undefined;
      const left = (await dockerLines('ps', '--all', '--quiet', '--no-trunc')).filter((id) => own.includes(id));
      if (left.length > 0) {
        await docker('rm', '--force', '--volumes', ...left);
      }
      const images = await imagesOf(this.builtImages());
      if (images.length > 0 && (await nodeId()) === undefined) {
        await docker('image', 'rm', '--force', ...images);
      }
      if (own.length > 0 && (await nodeId()) === undefined) {
        forgetFiles();
      }
      expect({code: result?.code ?? 0, left, images}, `delete left something: ${result?.output}`)
        .toEqual({code: 0, left: [], images: []});
    } finally {
      rmSync(this.folder, {recursive: true, force: true});
    }
  }
}

const LOCAL_FILES = ['kubeconfig', 'kubeconfig.lock', 'id', 'log'].map((file) => join(ROOT, '.local', `kind-${NAME}.${file}`));
/** What the script keeps of the cluster in this checkout. */
export const localFiles = (): string[] => LOCAL_FILES.filter((file) => existsSync(file));
export const forgetFiles = (): void => LOCAL_FILES.forEach((file) => rmSync(file, {force: true}));

function stop(child: ChildProcess, signal: 'SIGINT' | 'SIGKILL' = 'SIGKILL'): void {
  try {
    process.kill(-child.pid!, signal);
  } catch {
    // It ended by itself.
  }
}

/**
 * Bash 3.2. Each argument ends with a zero byte, which no argument can have. kind creates the node with the docker of the PATH,
 * so the ID that Docker answers is the proof that the container is ours.
 */
const wrapper = (program: string, path: string, log: string, created: string): string => `#!/bin/bash
printf '%s\\0' '${program}' "$@" $'\\001' >>'${log}'
if [ '${program}' = docker ] && { [ "$1" = run ] || [ "$1" = create ]; }; then
  set -o pipefail
  '${path}' "$@" | tee -a '${created}'
  exit $?
fi
exec '${path}' "$@"
`;

export async function imagesOf(names: string[]): Promise<string[]> {
  const all = await dockerLines('image', 'ls', '--format', '{{.Repository}}:{{.Tag}}');
  return all.filter((image) => names.includes(image));
}

/** The kubectl of the tests, always with the access file and the context of this cluster. */
export async function kubectl(...args: string[]): Promise<Result> {
  return execute('kubectl', ['--kubeconfig', ACCESS, '--context', `kind-${NAME}`, ...args]);
}

/** In the namespace of the application. A failure never shows the arguments of a program with a password: there are none. */
export async function kube(...args: string[]): Promise<string> {
  const {code, stdout, output} = await kubectl('--namespace', NAMESPACE, ...args);
  if (code !== 0) {
    throw new Error(`kubectl ${args.join(' ')}: ${output}`);
  }
  return stdout.trim();
}

export async function get<T = KubeObject>(...args: string[]): Promise<T> {
  return JSON.parse(await kube('get', ...args, '--output', 'json')) as T;
}
export const list = async (...args: string[]): Promise<KubeObject[]> => (await get<{items: KubeObject[]}>(...args)).items;

export async function apply(...objects: object[]): Promise<void> {
  const {code, output} = await new Promise<{code: number; output: string}>((done, fail) => {
    const child = spawn('kubectl', ['--kubeconfig', ACCESS, '--context', `kind-${NAME}`, 'apply', '--filename', '-']);
    let output = '';
    child.stdout.on('data', (text: Buffer) => { output += text; });
    child.stderr.on('data', (text: Buffer) => { output += text; });
    child.on('error', fail);
    child.on('close', (code) => done({code: code ?? -1, output}));
    child.stdin.end(JSON.stringify({apiVersion: 'v1', kind: 'List', items: objects}));
  });
  expect(code, output).toBe(0);
}

export const isReady = ({status}: KubeObject): boolean =>
  (status.conditions ?? []).some((one: {type: string; status: string}) => one.type === 'Ready' && one.status === 'True');

/** The pods of a workload that are not ending. */
export async function podsOf(kind: string, name: string): Promise<KubeObject[]> {
  const {spec} = await get(kind, name);
  const selector = Object.entries(spec.selector.matchLabels as Record<string, string>).map(([key, value]) => `${key}=${value}`).join(',');
  return (await list('pods', '--selector', selector))
    .filter(({metadata}) => (metadata as {deletionTimestamp?: string}).deletionTimestamp === undefined);
}

/** The pod that receives the traffic from outside. The program of the gateway makes it, with the label of Gateway API. */
export async function gatewayPod(): Promise<KubeObject> {
  const pods = await list('pods', '--selector', 'gateway.networking.k8s.io/gateway-name');
  const real = pods.filter(({metadata}) => metadata.labels?.['northgate.test/probe'] === undefined);
  expect(real.length, 'pods of the gateway').toBe(1);
  return real[0];
}

/** The pod that gives the gateway its configuration. */
export async function controlPod(): Promise<KubeObject> {
  const {code, stdout, output} = await kubectl('--namespace', 'nginx-gateway', 'get', 'pods', '--output', 'json');
  expect(code, output).toBe(0);
  const pods = (JSON.parse(stdout) as {items: KubeObject[]}).items.filter((pod) => pod.status.phase === 'Running' && isReady(pod));
  expect(pods.length, 'pods that control the gateway').toBe(1);
  return pods[0];
}

/** One of the passwords, read where the workload reads it. Never give the value to `expect`. */
export async function passwordOf(kind: string, name: string, variable: string): Promise<string> {
  const {spec} = await get(kind, name);
  const key = (spec.template.spec.containers as {env?: {name: string; valueFrom?: {secretKeyRef?: {name: string; key: string}}}[]}[])
    .flatMap(({env = []}) => env).find((one) => one.name === variable)?.valueFrom?.secretKeyRef;
  expect(key, `the Secret of ${variable} in ${name}`).toBeDefined();
  const {data = {}} = await get('secret', key!.name);
  expect(Object.keys(data), `the keys of the Secret ${key!.name}`).toContain(key!.key);
  return Buffer.from(data[key!.key], 'base64').toString('utf8');
}

/** The four of a cluster, by the name that run.sh gives them. */
export async function passwords(): Promise<Record<string, string>> {
  return {
    DB_PASSWORD: await passwordOf('statefulset', 'db', 'POSTGRES_PASSWORD'),
    DB_APP_PASSWORD: await passwordOf('deployment', 'api', 'DB_PASSWORD'),
    AGENT_A_PASSWORD: await passwordOf('deployment', 'keycloak', 'AGENT_A_PASSWORD'),
    AGENT_B_PASSWORD: await passwordOf('deployment', 'keycloak', 'AGENT_B_PASSWORD'),
  };
}
