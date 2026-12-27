import {randomBytes} from 'node:crypto';
import {chmodSync, existsSync, mkdirSync, readFileSync, rmSync, symlinkSync, writeFileSync} from 'node:fs';
import {createServer, type AddressInfo} from 'node:net';
import {join} from 'node:path';
import {docker, dockerLines, execute, type Result} from '../checkout';
import {byName} from '../order';

/** Small, and it has a shell. The tests use it as a registry, and to have containers that only wait. */
export const REGISTRY_IMAGE = 'registry:3@sha256:b16f50434f3fc0f545c4b340b166b0d80f229c027859729bff1407396d006586';
const LABEL = 'northgate.test';

/**
 * A place in a script of the test where it says that it is there, and waits for the test. A signal ends the script there, also when its
 * parent ignores signals: `docker compose down` does the same, and leaves its containers (tried with Compose 5.8.1).
 */
export class Moment {
  private readonly reachedFile: string;
  private readonly passedFile: string;
  /** Bash for the script. */
  readonly wait: string;

  constructor(folder: string) {
    const path = join(folder, `moment-${randomBytes(6).toString('hex')}`);
    this.reachedFile = `${path}-reached`;
    this.passedFile = `${path}-passed`;
    // Node gives each signal its usual effect again when it starts, and Bash cannot. Without the folder the test has ended.
    writeFileSync(`${path}.js`, `const {existsSync, writeFileSync} = require('node:fs');
writeFileSync(${JSON.stringify(this.reachedFile)}, '');
setInterval(() => {
  if (existsSync(${JSON.stringify(this.passedFile)})) process.exit(0);
  if (!existsSync(__filename)) process.exit(1);
}, 20);
`);
    this.wait = `"${process.execPath}" "${path}.js" || exit 130`;
  }

  /** Fails if the program ends without getting here. */
  async reached(ended: Promise<Result>): Promise<void> {
    let result: Result | undefined;
    void ended.then((value) => (result = value), () => undefined);
    while (!existsSync(this.reachedFile)) {
      expectRight(result === undefined, `it ended with ${result?.code} before the moment of the test\n${result?.output}`);
      await new Promise((done) => setTimeout(done, 20));
    }
  }

  /** Whoever still waits goes on. */
  pass(): void {
    writeFileSync(this.passedFile, '');
  }
}

/**
 * The real Docker, behind a script that writes down each call and can refuse one, or wait before it. Each test has names of its own
 * for the images `northgate-<name>:tested`: another checkout on this machine can have them at the same time.
 */
export class RecordedDocker {
  readonly id = randomBytes(6).toString('hex');
  readonly label = `${LABEL}=${this.id}`;
  private readonly calls: string;
  private readonly refused: string;
  private readonly paused: string;

  private constructor(readonly folder: string, readonly tools: string, readonly real: string) {
    this.calls = join(folder, 'docker-calls.txt');
    this.refused = join(folder, 'docker-refused.txt');
    this.paused = join(folder, 'docker-paused.txt');
    this.forgetCalls();
  }

  static async in(folder: string): Promise<RecordedDocker> {
    const tools = join(folder, 'docker-tools');
    mkdirSync(tools, {recursive: true});
    const recorded = new RecordedDocker(folder, tools, (await execute('/bin/sh', ['-c', 'command -v docker'])).stdout.trim());
    const script = join(tools, 'docker');
    writeFileSync(script, `#!/bin/bash
echo "docker $*" >>"${recorded.calls}"
this="$* "
# If this call is like the one in the file: how many are missing until its number.
missing() {
  [ -f "$1" ] && read -r number call <"$1" && [[ "$this" == $call" "* ]] || return 1
  while read -r _ line; do if [[ "$line " == $call" "* ]]; then number=$((number - 1)); fi; done <"${recorded.calls}"
}
if missing "${recorded.refused}" && [ "$number" -le 0 ]; then
  echo "docker $call: refused by the test" >&2
  exit 1
fi
if missing "${recorded.paused}" && [ "$number" -eq 0 ]; then . "${recorded.paused}.sh"; fi
words=()
for word in "$@"; do
  if [[ $word =~ ^northgate-(api|web|keycloak):tested$ ]]; then word=$word-${recorded.id}; fi
  words+=("$word")
done
exec "${recorded.real}" "\${words[@]}"
`);
    chmodSync(script, 0o755);
    return recorded;
  }

  /** From this call on, each one that starts like this pattern of Bash fails. The first is 1. Counted from the last `forgetCalls`. */
  refuse(call: string, from = 1): void {
    writeFileSync(this.refused, `${from} ${call}\n`);
  }

  /** The call with this number that starts like this pattern of Bash waits before Docker gets it. Only one call at a time can wait. */
  pause(call: string, number: number): Moment {
    const moment = new Moment(this.folder);
    writeFileSync(`${this.paused}.sh`, `${moment.wait}\n`);
    writeFileSync(this.paused, `${number} ${call}\n`);
    return moment;
  }

  refuseNothing(): void {
    rmSync(this.refused, {force: true});
  }

  forgetCalls(): void {
    writeFileSync(this.calls, '');
  }

  /** Without the word `docker`. */
  called(): string[] {
    return readFileSync(this.calls, 'utf8').split('\n').filter((line) => line !== '').map((line) => line.replace(/^docker /, ''));
  }

  /** The name that an image `northgate-<name>:tested` has in this test. */
  tested(name: string): string {
    return `northgate-${name}:tested-${this.id}`;
  }

  /** A folder of its own for the login: the one of the person has their passwords, and can write them in the keys of the system. */
  async withoutLogin(): Promise<{DOCKER_CONFIG: string; DOCKER_HOST: string}> {
    const config = join(this.folder, 'docker-config');
    mkdirSync(join(config, 'cli-plugins'), {recursive: true});
    writeFileSync(join(config, 'config.json'), '{}');
    const plugins = JSON.parse(await docker('info', '--format', '{{json .ClientInfo.Plugins}}')) as {Name: string; Path: string}[];
    for (const {Name, Path} of plugins.filter((plugin) => plugin.Name === 'buildx')) {
      symlinkSync(Path, join(config, 'cli-plugins', `docker-${Name}`));
    }
    const host = process.env.DOCKER_HOST || await docker('context', 'inspect', '--format', '{{.Endpoints.docker.Host}}');
    return {DOCKER_CONFIG: config, DOCKER_HOST: host};
  }

  /** Every container, network and image of this test, also the ones that lost their name. No other one has its label. */
  async delete(): Promise<void> {
    const mine = ['--filter', `label=${this.label}`];
    try {
      const containers = await dockerLines('ps', '--all', '--quiet', ...mine);
      if (containers.length > 0) {
        await docker('rm', '--force', '--volumes', ...containers);
      }
      const networks = await dockerLines('network', 'ls', '--quiet', ...mine);
      if (networks.length > 0) {
        await docker('network', 'rm', ...networks);
      }
    } finally {
      const images = new Set(await dockerLines('image', 'ls', '--all', '--quiet', '--no-trunc', ...mine));
      if (images.size > 0) {
        await docker('image', 'rm', '--force', ...images);
      }
    }
  }
}

type Saved = {config: string; tags: string[]};

/** The image ID of the story, which is the digest of the configuration, and the tags of an image that was saved. */
export async function savedImage(tar: string): Promise<Saved> {
  const {code, stdout, output} = await execute('tar', ['-xOf', tar, 'manifest.json']);
  expectRight(code === 0, `${tar}: ${output}`);
  const images = JSON.parse(stdout) as {Config: string; RepoTags: string[] | null}[];
  expectRight(images.length === 1, `${tar} has ${images.length} images, not 1`);
  // `blobs/sha256/<digest>` or `<digest>.json`: it depends on how Docker stores images.
  const [digest] = /[0-9a-f]{64}/.exec(images[0].Config) ?? [];
  expectRight(digest !== undefined, `${tar} has the configuration ${images[0].Config}`);
  return {config: `sha256:${digest}`, tags: images[0].RepoTags ?? []};
}

function expectRight(right: boolean, message: string): asserts right {
  if (!right) {
    throw new Error(message);
  }
}

/** A port that nobody has on this machine. Docker can still have it in a machine of its own, so the caller tries again. */
function freePort(): Promise<number> {
  return new Promise((done, fail) => {
    const server = createServer().once('error', fail).listen(0, '127.0.0.1', () => {
      const {port} = server.address() as AddressInfo;
      server.close(() => done(port));
    });
  });
}

type Manifest = {config?: {digest: string}; manifests?: {digest: string; platform?: {os: string; architecture: string}}[]};
const KINDS = [
  'vnd.oci.image.index.v1', 'vnd.docker.distribution.manifest.list.v2', 'vnd.oci.image.manifest.v1', 'vnd.docker.distribution.manifest.v2',
].map((kind) => `application/${kind}+json`).join(', ');

/** An empty registry without a login, only for this machine. */
export class Registry {
  private constructor(readonly address: string) {}

  static async start(label: string): Promise<Registry> {
    for (let attempt = 1; ; attempt++) {
      const address = `127.0.0.1:${await freePort()}`;
      const started = await execute('docker', ['run', '--detach', '--label', label, '--env', 'OTEL_TRACES_EXPORTER=none',
        '--publish', `${address}:5000`, REGISTRY_IMAGE]);
      if (started.code === 0) {
        const registry = new Registry(address);
        await registry.ready();
        return registry;
      }
      if (attempt === 5 || !/port is already allocated|address already in use/.test(started.output)) {
        throw new Error(started.output);
      }
    }
  }

  private async ready(): Promise<void> {
    const end = Date.now() + 60_000;
    while (!(await fetch(`http://${this.address}/v2/`).then(({ok}) => ok, () => false))) {
      expectRight(Date.now() < end, `the registry ${this.address} does not answer`);
      await new Promise((done) => setTimeout(done, 100));
    }
  }

  /** Every tag of a repository, and none if it does not exist. */
  async tags(repository: string): Promise<string[]> {
    const answer = await fetch(`http://${this.address}/v2/${repository}/tags/list`);
    if (answer.status === 404) {
      return [];
    }
    expectRight(answer.ok, `the tags of ${repository}: ${answer.status}`);
    return ((await answer.json()) as {tags: string[] | null}).tags?.toSorted(byName) ?? [];
  }

  async manifest(repository: string, reference: string): Promise<{digest: string; manifest: Manifest}> {
    const answer = await fetch(`http://${this.address}/v2/${repository}/manifests/${reference}`, {headers: {Accept: KINDS}});
    expectRight(answer.ok, `${repository}:${reference}: ${answer.status}`);
    return {digest: answer.headers.get('docker-content-digest')!, manifest: (await answer.json()) as Manifest};
  }

  /** The image ID for each platform of a joined tag. An entry that is not an image is here too, with its name. */
  async platforms(repository: string, tag: string): Promise<Record<string, string | undefined>> {
    const {manifest} = await this.manifest(repository, tag);
    const entries = await Promise.all((manifest.manifests ?? []).map(async ({digest, platform}) =>
      [`${platform?.os}/${platform?.architecture}`, (await this.manifest(repository, digest)).manifest.config?.digest]));
    return Object.fromEntries(entries);
  }
}
