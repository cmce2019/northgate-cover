import {expect, test} from '@playwright/test';
import {mkdirSync, mkdtempSync, realpathSync, renameSync, rmSync, writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {docker} from '../checkout';
import {RecordedDocker, Registry, savedImage} from './images';
import {NAMES, publishJob, REPOSITORY, runPublish, TOKEN, type Arch, type Published} from './publish';
import {push, readWorkflow, VERIFY} from './workflows';

/*
 * The steps of `publish` as they are in `verify.yaml`, with the real Docker, six images of a few bytes and a registry on this machine.
 * Nothing leaves it. What only GitHub can show: its rights, `ghcr.io`, and a job that is repeated there.
 */
const LIMIT = 5 * 60_000;
test.describe.configure({mode: 'serial', timeout: LIMIT});

const ARCHITECTURES: Arch[] = ['amd64', 'arm64'];
const [ONE, TWO] = [1, 2].map((commit) => String(commit).repeat(40));
const repository = (name: string) => `${REPOSITORY.toLowerCase()}/${name}`;

let folder: string;
let recorded: RecordedDocker;
let registry: Registry;
let env: Record<string, string>;
/** The folder of each machine, with its three files, and the image IDs that they have. */
const images = {} as Record<Arch, string>;
const tested = {} as Record<string, Record<string, string>>;

test.beforeAll(async () => {
  // The limit of the tests is not the one of this hook, nor of the last one.
  test.setTimeout(LIMIT);
  publishJob(readWorkflow(VERIFY));
  folder = realpathSync(mkdtempSync(join(tmpdir(), 'northgate-publish-')));
  recorded = await RecordedDocker.in(folder);
  env = {...await recorded.withoutLogin(), PATH: `${recorded.tools}:${process.env.PATH}`};
  registry = await Registry.start(recorded.label);

  for (const arch of ARCHITECTURES) {
    images[arch] = join(folder, `left-by-${arch}`);
    mkdirSync(images[arch]);
    for (const name of NAMES) {
      const context = join(folder, `${name}-${arch}`);
      mkdirSync(context);
      writeFileSync(join(context, 'what'), `${name} for ${arch} of ${recorded.id}\n`);
      writeFileSync(join(context, 'Dockerfile'), 'FROM scratch\nCOPY what /what\n');
      await docker('build', '--quiet', '--provenance=false', '--platform', `linux/${arch}`, '--label', recorded.label,
        '--tag', recorded.tested(name), context);
      const tar = join(images[arch], `northgate-${name}.tar`);
      await docker('save', '--output', tar, recorded.tested(name));
      tested[name] = {...tested[name], [`linux/${arch}`]: (await savedImage(tar)).config};
      // The machine of `publish` has none of them.
      await docker('image', 'rm', recorded.tested(name));
    }
  }
  expect(new Set(Object.values(tested).flatMap((one) => Object.values(one))).size, 'six different images').toBe(6);
});

test.beforeEach(() => {
  recorded.refuseNothing();
  recorded.forgetCalls();
});

test.afterAll(async () => {
  test.setTimeout(LIMIT);
  try {
    await recorded?.delete();
    await registry?.release();
  } finally {
    if (folder !== undefined) {
      rmSync(folder, {recursive: true, force: true});
    }
  }
});

const publish = (branch: string, commit: number) =>
  runPublish(readWorkflow(VERIFY), {run: push(branch, commit), images, registry: registry.address, env, temp: folder});

const allTags = async () => Object.fromEntries(await Promise.all(NAMES.map(async (name) => [name, await registry.tags(repository(name))])));
const digestsOf = async (tag: string) =>
  Object.fromEntries(await Promise.all(NAMES.map(async (name) => [name, (await registry.manifest(repository(name), tag)).digest])));
const withBoth = (tag: string) => [tag, `${tag}-amd64`, `${tag}-arm64`];

/** One tag with exactly the two images that were tested, and the outputs name it with its digest. */
async function expectVersion(result: Published, tag: string): Promise<void> {
  expect(result.code, result.output).toBe(0);
  const digests = await digestsOf(tag);
  for (const name of NAMES) {
    expect(await registry.platforms(repository(name), tag), `${name}:${tag}`).toEqual(tested[name]);
  }
  expect(result.outputs).toEqual(Object.fromEntries(NAMES.map((name) =>
    [name, `${registry.address}/${repository(name)}:${tag}@${digests[name]}`])));
  for (const name of NAMES) {
    expect(result.summary).toContain(`${registry.address}/${repository(name)}`);
    expect(result.summary).toContain(digests[name]);
  }
}

test('E08_AC1 E08_AC3 a push to main leaves one tag for each image, with the tested image of both architectures', async () => {
  await expectVersion(await publish('main', 1), `main-${ONE}`);
  const tags = withBoth(`main-${ONE}`);
  // No other tag: one such as `main` or `latest` would move with each version.
  expect(await allTags()).toEqual({api: tags, web: tags, keycloak: tags});
});

test('E08_AC2 the token goes only through standard input, and nothing is built or started', async () => {
  const result = await publish('main', 1);
  expect(result.code, result.output).toBe(0);
  const calls = recorded.called();
  expect(calls.filter((call) => call.startsWith('login '))).toEqual([expect.stringContaining('--password-stdin')]);
  expect([...calls, result.output, result.summary, ...Object.values(result.outputs)].join('\n')).not.toContain(TOKEN);
  expect(calls.filter((call) => /^(image )?push /.test(call))).toHaveLength(6);
  expect(calls.filter((call) => /^((container|image|buildx) )?(build|bake|run|create|start|exec|compose)\b/.test(call))).toEqual([]);
});

test('E08_AC1 E08_AC4 the same commit in release has tags of its own, and the ones of main do not move', async () => {
  const before = await digestsOf(`main-${ONE}`);
  await expectVersion(await publish('release', 1), `release-${ONE}`);
  expect(await digestsOf(`main-${ONE}`)).toEqual(before);
  const tags = [...withBoth(`main-${ONE}`), ...withBoth(`release-${ONE}`)];
  expect(await allTags()).toEqual({api: tags, web: tags, keycloak: tags});
});

test('E08_AC1 E08_AC4 a publish that fails gives no version and changes no other one, and repeated it is complete', async () => {
  const version = `main-${TWO}`;
  const before = [await digestsOf(`main-${ONE}`), await digestsOf(`release-${ONE}`)];
  const nothing = {api: '', web: '', keycloak: ''};
  const joined = async () => Object.values(await allTags()).flat().filter((tag) => tag === version);

  const last = join(images.arm64, 'northgate-keycloak.tar');
  renameSync(last, `${last}.away`);
  try {
    const missing = await publish('main', 2);
    expect(missing.code, missing.output).not.toBe(0);
    expect(missing.outputs, 'an image is missing').toEqual(nothing);
    expect(await joined(), 'an image is missing').toEqual([]);
  } finally {
    renameSync(`${last}.away`, last);
  }

  // One after each kind of call: the login, the first image, the last image, and two of three tags.
  for (const [call, from, tags] of [['login', 1, 0], ['?(image )push', 2, 0], ['?(image )push', 6, 0], ['buildx imagetools create', 3, 2]] as const) {
    recorded.forgetCalls();
    recorded.refuse(call, from);
    const result = await publish('main', 2);
    expect(result.output, `${call} ${from}`).toContain('refused by the test');
    expect(result.code, `${call} ${from}`).not.toBe(0);
    expect(result.outputs, `${call} ${from}`).toEqual(nothing);
    expect(await joined(), `${call} ${from}`).toHaveLength(tags);
  }

  recorded.refuseNothing();
  await expectVersion(await publish('main', 2), version);
  expect([await digestsOf(`main-${ONE}`), await digestsOf(`release-${ONE}`)]).toEqual(before);
});
