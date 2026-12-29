import {randomUUID} from 'node:crypto';
import {cpSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {expect} from '@playwright/test';
import {docker, dockerLines, execute} from '../checkout';
import {FalseGitHub, forbiddenIn, type Outputs} from '../ci/deploy';
import {RecordedDocker, savedImage} from '../ci/images';
import {NAMES, runPublish, type Arch} from '../ci/publish';
import {push, readWorkflow, VERIFY} from '../ci/workflows';
import {NODE} from './cluster';
import {IMAGES_FILE, imagesFile, madeUp, reference, type Image, type Version} from './deployed';
import {DEPLOY, ROOT} from './manifests';

/*
 * What GitHub and ghcr.io are for a real environment: a server of Git with the branch deployed/prod, and a registry. Both are containers in the
 * network of kind, so the pods and the node find them by their name. Only the origin of the images is false, never the application.
 */
const REGISTRY = 'registry:3@sha256:b16f50434f3fc0f545c4b340b166b0d80f229c027859729bff1407396d006586';
/**
 * Argo CD lists the branches as every Git does, so plain files are not enough: `git http-backend` has to answer. The image that builds the API
 * has it, and Perl to listen, so nothing is installed and no image is built. Without a user it only lets others read.
 */
const GIT_SERVER = String.raw`use IO::Socket::INET;
my $server = IO::Socket::INET->new(LocalPort => 80, Listen => 64, ReuseAddr => 1) or die $@;
$SIG{CHLD} = 'IGNORE';
while (1) {
  my $client = $server->accept or next;
  next if fork;
  $SIG{CHLD} = 'DEFAULT';
  my ($method, $path, $query) = <$client> =~ m{^(\w+) ([^ ?]*)\??(\S*)};
  my %sent;
  while (<$client> =~ /^([^:]+): *(.*?)\r?$/) { $sent{lc $1} = $2 }
  read $client, my $body, $sent{'content-length'} || 0;
  open my $input, '+>', undef;
  print $input $body;
  seek $input, 0, 0;
  open STDIN, '<&', $input;
  @ENV{qw(REQUEST_METHOD PATH_INFO QUERY_STRING CONTENT_TYPE CONTENT_LENGTH HTTP_CONTENT_ENCODING)} =
    ($method, $path, $query, map { $sent{$_} // '' } qw(content-type content-length content-encoding));
  my $answer = qx(git http-backend);
  my ($status) = $answer =~ /\AStatus: (.*?)\r?\n/;
  print $client 'HTTP/1.0 ', $status || '200 OK', "\r\n", $answer;
  exit;
}`;
/** `git` does not read a repository of another user without the last three. */
const GIT_SETTINGS = {GIT_PROJECT_ROOT: '/srv', GIT_HTTP_EXPORT_ALL: '1', GIT_CONFIG_COUNT: '1', GIT_CONFIG_KEY_0: 'safe.directory', GIT_CONFIG_VALUE_0: '*'};

/** The image with Maven, by the name and digest of the Dockerfile. */
function imageOfMaven(): string {
  const image = /^FROM (\S*\bmaven:\S+@sha256:[0-9a-f]{64})/m.exec(readFileSync(join(ROOT, 'prueba/src/backend/Dockerfile'), 'utf8'))?.[1];
  expect(image, 'the image with Maven of the Dockerfile').toBeDefined();
  return image!;
}

const PARTS = {'northgate-api': 'backend', 'northgate-keycloak': 'keycloak', 'northgate-web': 'frontend'} as const;

/** What the job `publish` made of a commit of `release`, with the image ID that each image had before. */
export type Published = {commit: string; outputs: Outputs; version: Version; imageIds: Record<string, string>};

/** A version whose API is another one: a layer on top of the real image. */
type Layer = {settings?: Record<string, string>; migration: {file: string; sql: string}};

export class ReleaseServers {
  private readonly folder = realpathSync(mkdtempSync(join(tmpdir(), 'northgate-release-')));
  private readonly id = randomUUID().slice(0, 8);
  private readonly git = `northgate-git-${this.id}`;
  private readonly registry = `northgate-registry-${this.id}`;
  private readonly label = `northgate.test=${this.id}`;
  private readonly bare = join(this.folder, 'repository.git');
  private place = '';
  /** The tag of version 1, with its commit of `release`, as the job of CI gives it. */
  private first = '';
  /** The address for `--repository`, which only the pods reach. */
  readonly address = `http://${this.git}/repository.git`;

  /** The network and the node are there only after kind has begun. */
  async start(): Promise<void> {
    await docker('run', '--detach', '--name', this.git, '--network', 'kind', '--label', this.label,
      ...Object.entries(GIT_SETTINGS).flatMap(([name, value]) => ['--env', `${name}=${value}`]), '--entrypoint', 'perl', imageOfMaven(), '-e', GIT_SERVER);
    // Docker pushes without HTTPS only to its own machine, so this one has a port, which Docker chooses.
    await docker('run', '--detach', '--name', this.registry, '--network', 'kind', '--label', this.label, '--publish', '127.0.0.1::5000', REGISTRY);
    const [port] = (await docker('port', this.registry, '5000/tcp')).split('\n').map((line) => line.split(':').at(-1));
    this.place = `127.0.0.1:${port}`;
    // For the node that address is its own, so it needs to know where the registry is.
    const hosts = `/etc/containerd/certs.d/${this.place}`;
    await docker('exec', NODE, 'sh', '-c', `mkdir -p '${hosts}' && printf '%s\\n' '[host."http://${this.registry}:5000"]' >'${hosts}/hosts.toml'`);
    await this.command('init', '--quiet', '--bare', this.bare);
  }

  /** The three images of this checkout, as the job of CI builds them. */
  async checkout(): Promise<Version> {
    this.first = await this.approve('Release 1');
    const images: [string, Image][] = [];
    for (const [name, source] of Object.entries(PARTS)) {
      const tag = this.tagOf(name, this.first);
      await docker('build', '--quiet', '--label', this.label, '--tag', tag, join(ROOT, 'prueba/src', source));
      images.push([name, await this.push(tag)]);
    }
    return Object.fromEntries(images) as Version;
  }

  /** The API with one more migration. */
  async api(tag: string, base: Version, {settings = {}, migration}: Layer): Promise<Version> {
    const all = {SPRING_FLYWAY_LOCATIONS: 'classpath:db/migration,filesystem:/more', ...settings};
    const env = Object.entries(all).map(([name, value]) => `${name}=${value}`).join(' ');
    return {...base, 'northgate-api': await this.layer('northgate-api', tag, `COPY more /more\nENV ${env}`, {[`more/${migration.file}`]: migration.sql})};
  }

  /** The same Keycloak and Nginx with other digests. */
  async others(tag: string, base: Version): Promise<Version> {
    const other = (name: string) => this.layer(name, tag, `LABEL northgate.version=${tag}`);
    return {...base, 'northgate-keycloak': await other('northgate-keycloak'), 'northgate-web': await other('northgate-web')};
  }

  private tagOf(name: string, tag: string): string {
    return `${this.place}/northgate/${name.replace('northgate-', '')}:release-${tag}`;
  }

  private async layer(name: string, tag: string, lines: string, files: Record<string, string> = {}): Promise<Image> {
    await this.build(this.tagOf(name, tag), {Dockerfile: `FROM ${this.tagOf(name, this.first)}\n${lines}\n`, ...files});
    return this.push(this.tagOf(name, tag));
  }

  private async build(tag: string, files: Record<string, string>, ...options: string[]): Promise<void> {
    const context = mkdtempSync(join(this.folder, 'image-'));
    write(context, files);
    await docker('build', '--quiet', '--label', this.label, ...options, '--tag', tag, context);
  }

  private async push(tag: string): Promise<Image> {
    const digest = /digest: (sha256:[0-9a-f]{64})/.exec(await docker('push', tag))?.[1];
    expect(digest, `the digest of ${tag}`).toBeDefined();
    const [, newName, newTag] = /^(.+):([^:]+)$/.exec(tag)!;
    return {newName, newTag, digest: digest!};
  }

  /**
   * One more commit in the branch, with the folder extras/deploy/ of this checkout and the images of the version. `more` goes at the end of the file
   * with the images, which is a Component and can have patches, and `change` can change the other files.
   */
  async publish(message: string, version: Version, {more = '', change}: {more?: string; change?: (deploy: string) => void} = {}): Promise<string> {
    return this.commit('deployed/prod', message, (tree) => {
      cpSync(DEPLOY, join(tree, 'deploy'), {recursive: true});
      write(join(tree, 'deploy'), {[IMAGES_FILE]: imagesFile(version) + more});
      change?.(join(tree, 'deploy'));
    });
  }

  /**
   * The images of this version as CI publishes them, with the steps of `publish` as they are in `verify.yaml`. The other machine left images
   * without a program, so a node that took the wrong one would start nothing.
   */
  async publishAsCI(version: Version): Promise<Published> {
    const commit = await this.approve('Release 2');
    const folder = mkdtempSync(join(this.folder, 'publish-'));
    const recorded = await RecordedDocker.in(folder);
    const own = await docker('version', '--format', '{{.Server.Arch}}') as Arch;
    const images = {} as Record<Arch, string>;
    const imageIds: Record<string, string> = {};
    for (const arch of ['amd64', 'arm64'] as const) {
      images[arch] = join(folder, arch);
      mkdirSync(images[arch]);
      for (const name of NAMES) {
        const [tested, tar] = [recorded.tested(name), join(images[arch], `northgate-${name}.tar`)];
        if (arch === own) {
          const {newName, newTag} = version[`northgate-${name}`];
          await docker('tag', `${newName}:${newTag}`, tested);
        } else {
          await this.build(tested, {Dockerfile: 'FROM scratch\nCOPY what /what\n', what: `${name} for ${arch}`}, '--platform', `linux/${arch}`);
        }
        await docker('save', '--output', tar, tested);
        if (arch === own) {
          imageIds[`northgate-${name}`] = (await savedImage(tar)).config;
        }
        await docker('image', 'rm', tested);
      }
    }
    const env = {...await recorded.withoutLogin(), PATH: `${recorded.tools}:${process.env.PATH}`};
    const {code, output, outputs} = await runPublish(readWorkflow(VERIFY),
      {run: {...push('release', 1), sha: commit}, images, registry: this.place, env, temp: folder});
    expect(code, output).toBe(0);
    const parts = NAMES.map((name): [string, Image] => {
      const [, newName, newTag, digest] = /^(.+):([^:@]+)@(sha256:[0-9a-f]{64})$/.exec(outputs[name]) ?? [];
      return [`northgate-${name}`, {newName, newTag, digest}];
    });
    return {commit, outputs: outputs as Outputs, version: Object.fromEntries(parts) as Version, imageIds};
  }

  /** The commit that the step of `deploy` writes, which arrives at the Git server without a change. */
  async deployAsCI({commit, outputs}: Published): Promise<string> {
    const github = new FalseGitHub(mkdtempSync(join(this.folder, 'deploy-')), this.bare);
    const result = await github.deploy(readWorkflow(VERIFY), commit, outputs);
    expect(result.code, result.output).toBe(0);
    expect(forbiddenIn(result)).toEqual([]);
    await this.serve();
    return this.command(`--git-dir=${this.bare}`, 'rev-parse', '--verify', 'refs/heads/deployed/prod');
  }

  /**
   * One more version of development, in deployed/dev. Nobody built its images, and the answer has their names: a cluster that follows
   * deployed/prod never asks for one of them.
   */
  async publishDevelopment(message: string): Promise<string[]> {
    const version = madeUp(message);
    await this.commit('deployed/dev', message, (tree) => {
      cpSync(DEPLOY, join(tree, 'deploy'), {recursive: true});
      write(join(tree, 'deploy'), {'overlays/dev/images/kustomization.yaml': imagesFile(version)});
    });
    return Object.values(version).map(reference);
  }

  /** The commits of a branch, the last one first. */
  async history(branch: string): Promise<string[]> {
    return (await this.command(`--git-dir=${this.bare}`, 'rev-list', `refs/heads/${branch}`)).split('\n');
  }

  /** A commit with these files, in any branch. */
  async publishFiles(branch: string, files: Record<string, string>): Promise<string> {
    return this.commit(branch, 'Files of a test', (tree) => write(tree, files));
  }

  /** One more commit of `release`, with the folder extras/deploy/ of this checkout and a file that no environment gets. */
  private approve(message: string): Promise<string> {
    return this.commit('release', message, (tree) => {
      cpSync(DEPLOY, join(tree, 'extras/deploy'), {recursive: true});
      write(tree, {'README.md': message});
    });
  }

  private async commit(branch: string, message: string, fill: (tree: string) => void): Promise<string> {
    const tree = mkdtempSync(join(this.folder, 'tree-'));
    fill(tree);
    const git = (...args: string[]) => this.command(`--git-dir=${this.bare}`, `--work-tree=${tree}`, ...args);
    await git('read-tree', '--empty');
    await git('add', '--all', '--force', '.');
    return this.move(branch, await git('write-tree'), message);
  }

  /** What the commands of "Roll back" do. rollback.spec.ts executes the ones of the README. */
  async rollBack(commit: string): Promise<string> {
    return this.move('deployed/prod', `${commit}^{tree}`, `Roll back to ${commit}`);
  }

  private async move(branch: string, tree: string, message: string): Promise<string> {
    const git = (...args: string[]) => this.command(`--git-dir=${this.bare}`, ...args);
    const parent = (await git('for-each-ref', '--format=%(objectname)', `refs/heads/${branch}`));
    const commit = await git('commit-tree', tree, ...(parent === '' ? [] : ['-p', parent]), '-m', message);
    await git('update-ref', `refs/heads/${branch}`, commit);
    await this.serve();
    return commit;
  }

  /** Never a push. The objects arrive before the branch names them. */
  private async serve(): Promise<void> {
    await docker('cp', '--quiet', `${this.bare}/.`, `${this.git}:/srv/repository.git`);
  }

  private async command(...args: string[]): Promise<string> {
    const {code, stdout, output} = await execute('git', args, {env: {
      ...process.env, GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_NOSYSTEM: '1',
      GIT_AUTHOR_NAME: 'Test', GIT_AUTHOR_EMAIL: 'test@example.com', GIT_COMMITTER_NAME: 'Test', GIT_COMMITTER_EMAIL: 'test@example.com',
    }});
    expect(code, output).toBe(0);
    return stdout.trim();
  }

  /** Only what has the label of this object. */
  async delete(): Promise<void> {
    try {
      const containers = await dockerLines('ps', '--all', '--quiet', '--filter', `label=${this.label}`);
      if (containers.length > 0) {
        await docker('rm', '--force', '--volumes', ...containers);
      }
      const images = await dockerLines('image', 'ls', '--quiet', '--filter', `label=${this.label}`);
      if (images.length > 0) {
        await docker('image', 'rm', '--force', ...new Set(images));
      }
    } finally {
      rmSync(this.folder, {recursive: true, force: true});
    }
  }
}

function write(folder: string, files: Record<string, string>): void {
  for (const [name, text] of Object.entries(files)) {
    mkdirSync(join(folder, name, '..'), {recursive: true});
    writeFileSync(join(folder, name), text);
  }
}

/** The overlay of development in the place of the one of production, with the images of the version. */
export function asDevelopment(deploy: string): void {
  const images = readFileSync(join(deploy, IMAGES_FILE), 'utf8');
  rmSync(join(deploy, 'overlays/prod'), {recursive: true});
  cpSync(join(deploy, 'overlays/dev'), join(deploy, 'overlays/prod'), {recursive: true});
  write(deploy, {[IMAGES_FILE]: images});
}

/** Another configuration of Nginx that does the same. */
export function anotherWebConf(deploy: string): void {
  const file = join(deploy, 'base/web.conf');
  writeFileSync(file, `${readFileSync(file, 'utf8')}# Of another version.\n`);
}
