import {expect, test, type Page} from '@playwright/test';
import {randomUUID} from 'node:crypto';
import {existsSync, readFileSync, rmSync, statSync, writeFileSync} from 'node:fs';
import {join} from 'node:path';
import {backendUserTests} from './backend-user';
import {Checkout, docker, dockerLines, execute, ownSlot, projectPrefix, type Result} from './checkout';
import {expectDiscovery, forgetTokens, logIn} from './login/login';
import {HIDDEN, hideAgentPasswords, loginTestsAfterReset, loginTestsOfOneCopy, loginTestsOfTwoCopies, type Copy} from './login/own-copy-login';

// Two copies started with run.sh from a clean checkout. Their slots are never the own one: a person may be using it.
const slotA = ownSlot + 100;
const slotB = ownSlot + 200;

type Container = {
  Id: string;
  Name: string;
  /** The ID of its image, also when the name of the image is now the one of another. */
  Image: string;
  Config: {Image: string; User: string; Labels: Record<string, string>};
  HostConfig: {ReadonlyRootfs: boolean; PortBindings: Record<string, {HostPort: string}[]> | null};
  State: {StartedAt: string; Health: {Status: string}};
};

// The first start builds the images.
test.describe.configure({mode: 'serial', timeout: 20 * 60_000});
// The trace of a failed test would have its tokens.
test.use({trace: 'off'});

let checkout: Checkout;
/** The IDs of the images of `web` in copy B, before and after a change of the page. The first one has no name any more. */
let webImages: string[] = [];

test.beforeAll(() => {
  checkout = new Checkout();
  // Only Docker: no Java, Maven or Node from the PATH of the developer.
  checkout.link(/^docker(-credential-.*)?$/);
});

test.afterAll(async () => {
  try {
    for (const slot of [slotA, slotB]) {
      const result = await run(slot, ['reset']);
      expect(result.code, result.output).toBe(0);
    }
  } finally {
    checkout.delete();
  }
});

test('E01_AC1 E18_AC1 a clean checkout starts with only Docker, and a second time', async () => {
  for (let time = 1; time <= 2; time++) {
    const result = await run(slotA);
    expect(result.code, result.output).toBe(0);
    expect(lastLine(result)).toBe(`Northgate Cover: ${url(slotA)}`);
    expect(result.output).not.toContain(HIDDEN);
    await expectDiscovery(url(slotA));
    // Healthy means that the first request already works.
    await expectHealth(slotA, 200, 'UP');
    expect((await fetch(url(slotA))).status).toBe(200);
  }
});

test('E01_AC4 E18_AC1 two copies run at once, share nothing, and only Nginx publishes a port', async () => {
  const started = await run(slotB);
  expect(started.code, started.output).toBe(0);
  expect(lastLine(started)).toBe(`Northgate Cover: ${url(slotB)}`);

  const [projectA, projectB] = [await project(slotA), await project(slotB)];
  expect(projectA).not.toBe(projectB);
  for (const [slot, name] of [[slotA, projectA], [slotB, projectB]] as const) {
    await expectHealth(slot, 200, 'UP');
    const all = await containers(name);
    expect(service(all, 'api')).toHaveLength(2);
    const published = all.filter((c) => Object.values(c.HostConfig.PortBindings ?? {}).flat().length > 0);
    expect(published.map((c) => c.Config.Labels['com.docker.compose.service'])).toEqual(['web']);
    expect(Object.values(published[0].HostConfig.PortBindings!).flat().map((b) => b.HostPort)).toEqual([String(8080 + slot)]);
  }
  for (const kind of ['network', 'volume'] as const) {
    const [ofA, ofB] = [await resources(kind, projectA), await resources(kind, projectB)];
    expect(ofA.length, kind).toBeGreaterThan(0);
    expect(ofB.length, kind).toBeGreaterThan(0);
    expect(ofA.filter((name) => ofB.includes(name)), kind).toEqual([]);
  }

  await sql(projectA, "create table e01_probe (value text); insert into e01_probe values ('from A')");
  expect(await sql(projectB, "select coalesce(to_regclass('public.e01_probe')::text, 'missing')")).toBe('missing');
});

test('E01_AC1 a second run keeps the data', async () => {
  const again = await run(slotA);
  expect(again.code, again.output).toBe(0);
  expect(await sql(await project(slotA), 'select value from e01_probe')).toBe('from A');
});

test('E01_AC8 containers do not run as root and cannot write to their root filesystem', async () => {
  const all = await containers(await project(slotA));
  expect(new Set(all.map((c) => c.Config.Labels['com.docker.compose.service']))).toEqual(new Set(['db', 'api', 'web', 'keycloak']));
  for (const c of all) {
    expect(['', '0', 'root'], `user of ${c.Name}`).not.toContain(c.Config.User.split(':')[0]);
    const users = (await dockerLines('top', c.Id, '-eo', 'pid,uid')).slice(1).map((line) => line.trim().split(/\s+/)[1]);
    expect(users.length, c.Name).toBeGreaterThan(0);
    expect(users, `processes of ${c.Name}`).not.toContain('0');
    expect(c.HostConfig.ReadonlyRootfs, `read-only root of ${c.Name}`).toBe(true);
  }
});

loginTestsOfTwoCopies(copyOf(slotA), copyOf(slotB));

test('E01_AC3 E16_AC1 the API and the page follow the database down and up', async ({page}) => {
  const all = await containers(await project(slotA));
  const [db] = service(all, 'db');
  await logIn(page, url(slotA));
  await expectPage(page, slotA, 'Service: available');

  await docker('stop', db.Id);
  await expectHealth(slotA, 503, 'DOWN');
  await expectPage(page, slotA, 'Service: unavailable');

  await docker('start', db.Id);
  // Nginx sends each request to the next instance, and each instance finds the database again by itself.
  const instances = service(all, 'api');
  expect(instances).toHaveLength(2);
  await Promise.all(instances.map((c) => expect.poll(() => answersItself(c), {message: c.Name, timeout: 60_000}).toBe(true)));
  // From here on one 503 is a failure.
  for (let call = 1; call <= 20; call++) {
    await test.step(`call ${call} of 20`, () => expectHealth(slotA, 200, 'UP'));
  }
  await expectPage(page, slotA, 'Service: available');

  const now = await containers(await project(slotA));
  expect(starts(now, 'api', 'web'), 'nothing else was restarted').toEqual(starts(all, 'api', 'web'));
});

test('E16_AC2 E18_AC1 new API containers also restart web, and a run without changes restarts nothing', async () => {
  const name = await project(slotA);
  await expect.poll(async () => (await containers(name)).map((c) => c.State.Health.Status), {timeout: 60_000})
    .toEqual(['healthy', 'healthy', 'healthy', 'healthy', 'healthy']);
  const before = await containers(name);

  const changed = await run(slotA, [], {NORTHGATE_TIME_ZONE: 'Atlantic/Canary'});
  expect(changed.code, changed.output).toBe(0);
  await expectHealth(slotA, 200, 'UP');

  const after = await containers(name);
  expectNewApi(before, after);
  const [web] = service(after, 'web');
  expect(web.Id, 'web is the same container').toBe(service(before, 'web')[0].Id);
  for (const api of service(after, 'api')) {
    expect(Date.parse(web.State.StartedAt), `web started after ${api.Name}`).toBeGreaterThan(Date.parse(api.State.StartedAt));
  }

  const again = await run(slotA, [], {NORTHGATE_TIME_ZONE: 'Atlantic/Canary'});
  expect(again.code, again.output).toBe(0);
  const all = ['db', 'api', 'web', 'keycloak'];
  expect(starts(await containers(name), ...all), 'nothing was restarted').toEqual(starts(after, ...all));
});

test('E16_AC3 run.sh replaces the API while web is still unhealthy from a database that just returned', async () => {
  const name = await project(slotA);
  const before = await containers(name);
  const [db] = service(before, 'db');

  await docker('stop', db.Id);
  await expect.poll(async () => service(await containers(name), 'web')[0].State.Health.Status, {timeout: 120_000}).toBe('unhealthy');
  await docker('start', db.Id);

  const result = await run(slotA, [], {NORTHGATE_TIME_ZONE: 'Europe/Paris'});
  expect(result.code, result.output).toBe(0);
  await expectHealth(slotA, 200, 'UP');
  // Without new API containers the run would prove nothing.
  expectNewApi(before, await containers(name));
});

// In this place because the next test starts from any state of the API. The copy B runs too, in the same folder.
test('S61_AC1 S61_AC4 logs.sh writes the lines of both API containers of this copy, also of a stopped one, and nothing else', async () => {
  const [first, second] = service(await containers(await project(slotA)), 'api');
  const [ofB] = service(await containers(await project(slotB)), 'api');
  const sent = {first: await requestTo(first), second: await requestTo(second), B: await requestTo(ofB)};
  const file = await collectLogs(2);
  expect(linesWith(file, sent.first), 'the request to the first instance').toHaveLength(1);
  expect(linesWith(file, sent.second), 'the request to the second instance').toHaveLength(1);
  expect(linesWith(file, sent.B), 'the request to another copy').toEqual([]);

  const later = await requestTo(first);
  await docker('stop', first.Id);
  try {
    const again = await collectLogs(2);
    expect([sent.first, later, sent.second].map((id) => linesWith(again, id).length), 'one line of each request').toEqual([1, 1, 1]);
    const console = new Set((await Promise.all([first, second].map(consoleOf))).join('').split('\n'));
    expect(again.split('\n').filter((line) => !console.has(line)), 'lines that are not on a console').toEqual([]);
  } finally {
    await docker('start', first.Id);
  }
  await expect.poll(() => answersItself(first), {message: first.Name, timeout: 60_000}).toBe(true);
});

test('S14_AC9 run.sh starts both stopped API containers at once and the next request works', async () => {
  const before = await startWithDefaultSettings();
  await docker('stop', ...before);
  await expectRunRepairs();
  expect(await apiIds(), 'the same API containers').toEqual(before);
});

test('S14_AC9 run.sh starts both stopped API containers while web is unhealthy and the next request works', async () => {
  const before = await startWithDefaultSettings();
  await docker('stop', ...before);
  const name = await project(slotA);
  await expect.poll(async () => service(await containers(name), 'web')[0].State.Health.Status, {timeout: 120_000}).toBe('unhealthy');
  await expectRunRepairs();
  expect(await apiIds(), 'the same API containers').toEqual(before);
});

test('S14_AC9 run.sh creates both removed API containers and the next request works', async () => {
  const before = await startWithDefaultSettings();
  await docker('rm', '-f', ...before);
  await expectRunRepairs();
  const after = await apiIds();
  expect(after).toHaveLength(2);
  expect(after.filter((id) => before.includes(id)), 'removed containers').toEqual([]);
});

test('E05_AC5 after a change of the page, run.sh starts the new one', async () => {
  const name = await project(slotB);
  const ids = (all: Container[], ...names: string[]) => names.flatMap((one) => service(all, one)).map((c) => `${c.Name} ${c.Id}`).sort();
  const first = await containers(name);
  // Compose 2.38.2 with Bake starts each build one run too late. After only one start that does not show.
  const again = await run(slotB);
  expect(again.code, again.output).toBe(0);
  const before = await containers(name);
  // Soft, to see also below whether the new page answers.
  const all = ['db', 'api', 'web', 'keycloak'];
  expect.soft(ids(before, ...all), 'a run without changes replaces no container').toEqual(ids(first, ...all));

  const file = join(checkout.path, 'prueba/src/frontend/src/index.html');
  const page = readFileSync(file, 'utf8');
  const changed = page.replace(/<title>.*<\/title>/, '<title>E05 AC5 changed page</title>');
  expect(changed).not.toBe(page);
  writeFileSync(file, changed);
  try {
    const result = await run(slotB);
    expect(result.code, result.output).toBe(0);
  } finally {
    writeFileSync(file, page);
  }

  const after = await containers(name);
  const [[old], [web]] = [service(before, 'web'), service(after, 'web')];
  webImages = [old.Image, web.Image];
  const served = await (await fetch(url(slotB))).text();
  expect(served.match(/<title>.*<\/title>/)?.[0], 'the page that web serves').toBe('<title>E05 AC5 changed page</title>');
  expect(web.Image, 'web runs the image that its tag names').toBe(await docker('image', 'inspect', '--format', '{{.Id}}', web.Config.Image));
  expect(web.Image, 'the image of web is a new one').not.toBe(old.Image);
  expect(ids(after, 'api'), 'the same API containers').toEqual(ids(before, 'api'));
});

test('E01_AC4 reset removes one copy and the other still answers', async () => {
  const name = await project(slotB);
  const images = await ownImages(name);
  expect(images.length).toBeGreaterThanOrEqual(3);

  const reset = await run(slotB, ['reset']);
  expect(reset.code, reset.output).toBe(0);
  // Also by ID: the image of before the change of the page lost its name (E05_AC5).
  await expectNothingLeft(name, [...images, ...webImages]);

  await expectHealth(slotA, 200, 'UP');
  expect(await sql(await project(slotA), 'select value from e01_probe')).toBe('from A');

  const nothing = await run(slotB, ['reset']);
  expect(nothing.code, nothing.output).toBe(0);
});

loginTestsOfOneCopy(copyOf(slotA));

test('E01_AC1 a volume without its password file is not deleted', async () => {
  const name = await project(slotA);
  const images = await ownImages(name);
  const volumes = await resources('volume', name);
  const stopped = await run(slotA, ['stop']);
  expect(stopped.code, stopped.output).toBe(0);
  const passwords = join(checkout.path, '.local', `${name}.env`);
  expect(existsSync(passwords), passwords).toBe(true);
  rmSync(passwords);

  const result = await run(slotA);
  expect(result.code, result.output).toBe(1);
  expect(result.output).toContain('./run.sh reset');
  expect(await resources('volume', name)).toEqual(volumes);

  const reset = await run(slotA, ['reset']);
  expect(reset.code, reset.output).toBe(0);
  await expectNothingLeft(name, images);
});

// Last: they change a migration of the checkout. The copy B was deleted before, so they start with an empty database.
backendUserTests({url: url(slotB), checkout: () => checkout, run: () => run(slotB), project: () => project(slotB)});
loginTestsAfterReset(copyOf(slotB));

/** The settings of the person who runs the tests must not reach the copies. */
async function run(slot: number, args: string[] = [], env: NodeJS.ProcessEnv = {}): Promise<Result> {
  const result = await checkout.run('run.sh', args, {
    HARNESS_SLOT: String(slot), PATH: `${checkout.tools}:/usr/bin:/bin:/usr/sbin:/sbin`, NORTHGATE_TIME_ZONE: undefined, ...env,
  });
  forgetTokens();
  return hideAgentPasswords(checkout.path, result);
}

/** What logs.sh writes for the copy A. */
async function collectLogs(instances: number): Promise<string> {
  expect(existsSync(join(checkout.path, 'logs.sh')), 'logs.sh is in the root folder').toBe(true);
  const result = await checkout.run('logs.sh', [], {HARNESS_SLOT: String(slotA), PATH: `${checkout.tools}:/usr/bin:/bin:/usr/sbin:/sbin`});
  expect(result.code, result.output).toBe(0);
  expect(result.stdout).toContain('logs/applog.txt');
  expect(result.stdout.replace(/\S*logs\/applog\.txt/g, '')).toMatch(new RegExp(`\\b${instances}\\b`));
  const file = join(checkout.path, 'logs/applog.txt');
  expect((statSync(file).mode & 0o777).toString(8), 'the mode of the file').toBe('600');
  return readFileSync(file, 'utf8');
}

const linesWith = (text: string, part: string): string[] => text.split('\n').filter((line) => line.includes(part));

/** Both streams. */
async function consoleOf(container: Container): Promise<string> {
  const {code, output} = await execute('docker', ['logs', container.Id]);
  expect(code, container.Name).toBe(0);
  return output;
}

/** One request to this API container, not through Nginx. Returns its ID when the line is in the log: it is written after the answer. */
async function requestTo(api: Container): Promise<string> {
  const id = randomUUID();
  // Without a token the answer is 401, for which wget ends with 1.
  await execute('docker', ['exec', api.Id, 'wget', '-q', '-T', '5', '-O', '/dev/null', '--header', `X-Correlation-Id: ${id}`, 'http://127.0.0.1:8080/api/v1/quotes']);
  await expect.poll(async () => linesWith(await consoleOf(api), id).length, {message: `the line in the log of ${api.Name}`, timeout: 10_000}).toBe(1);
  return id;
}

function copyOf(slot: number): Copy {
  return {url: url(slot), folder: () => checkout.path, run: (...args) => run(slot, args), project: () => project(slot)};
}

/**
 * The test before may have left another setting. Compose would then replace the API and restart web, and the tests of
 * S14_AC9 would prove nothing. Returns the IDs of both API containers.
 */
async function startWithDefaultSettings(): Promise<string[]> {
  const result = await run(slotA);
  expect(result.code, result.output).toBe(0);
  const ids = await apiIds();
  expect(ids).toHaveLength(2);
  return ids;
}

async function apiIds(): Promise<string[]> {
  return service(await containers(await project(slotA)), 'api').map((c) => c.Id).sort();
}

/** run.sh without changes, while an open page keeps asking. Then every request works, without a wait, and the data is there. */
async function expectRunRepairs(): Promise<void> {
  // Without these requests, Nginx only sometimes remembers that the instances failed. Their answers do not count.
  const ask = () => void fetch(`${url(slotA)}/api/v1/health`, {signal: AbortSignal.timeout(5000)})
    .then((response) => response.text()).catch(() => undefined);
  const page = setInterval(ask, 200);
  ask();
  const result = await run(slotA).finally(() => clearInterval(page));
  expect(result.code, result.output).toBe(0);
  for (let call = 1; call <= 21; call++) {
    await test.step(`request ${call} of 21`, () => expectHealth(slotA, 200, 'UP'));
  }
  expect(await sql(await project(slotA), 'select value from e01_probe')).toBe('from A');
}

function url(slot: number): string {
  return `http://localhost:${8080 + slot}`;
}

function lastLine(result: Result): string | undefined {
  return result.stdout.trimEnd().split('\n').at(-1);
}

/** Asks one API container, not through Nginx. The state in Docker is not enough: it stays healthy during a short stop. */
async function answersItself(api: Container): Promise<boolean> {
  return (await execute('docker', ['exec', api.Id, 'wget', '-q', '-T', '5', '-O', '/dev/null', 'http://127.0.0.1:8080/api/v1/health'])).code === 0;
}

/** The time limit is part of E01_AC3. */
async function expectHealth(slot: number, code: number, value: string): Promise<void> {
  const response = await fetch(`${url(slot)}/api/v1/health`, {signal: AbortSignal.timeout(5000)});
  expect(response.status).toBe(code);
  expect(response.headers.get('content-type')).toMatch(/^application\/json/);
  expect(((await response.json()) as {status: string}).status).toBe(value);
}

async function expectPage(page: Page, slot: number, text: string): Promise<void> {
  await page.goto(url(slot));
  await expect(page.getByText(text)).toBeVisible({timeout: 10_000});
}

/** The Compose project of a slot of this checkout. */
async function project(slot: number): Promise<string> {
  const names = await dockerLines('ps', '--all', '--filter', `label=com.docker.compose.project.working_dir=${checkout.path}`,
    '--format', '{{.Label "com.docker.compose.project"}}');
  const pattern = new RegExp(`^${projectPrefix}-${slot}-[0-9a-f]{6}$`);
  const found = [...new Set(names)].filter((name) => pattern.test(name));
  expect(found, `one project ${pattern} in ${names}`).toHaveLength(1);
  return found[0];
}

async function containers(name: string): Promise<Container[]> {
  const ids = await dockerLines('ps', '--quiet', '--no-trunc', '--filter', `label=com.docker.compose.project=${name}`);
  expect(ids.length, name).toBeGreaterThan(0);
  return JSON.parse(await docker('inspect', ...ids)) as Container[];
}

function service(all: Container[], name: string): Container[] {
  return all.filter((c) => c.Config.Labels['com.docker.compose.service'] === name);
}

/** Which containers run, and since when. */
function starts(all: Container[], ...names: string[]): string[] {
  return names.flatMap((name) => service(all, name)).map((c) => `${c.Name} ${c.Id} ${c.State.StartedAt}`).sort();
}

function expectNewApi(before: Container[], after: Container[]): void {
  const [old, now] = [before, after].map((all) => service(all, 'api').map((c) => c.Id));
  expect(now, 'API containers').toHaveLength(2);
  expect(now.filter((id) => old.includes(id)), 'API containers that were not replaced').toEqual([]);
}

function resources(kind: 'network' | 'volume', name: string): Promise<string[]> {
  return dockerLines(kind, 'ls', '--filter', `label=com.docker.compose.project=${name}`, '--format', '{{.Name}}');
}

/** Images built for a copy. The one of the database may be the public one. */
async function ownImages(name: string): Promise<string[]> {
  const all = await containers(name);
  return [...new Set([...service(all, 'api'), ...service(all, 'web'), ...service(all, 'keycloak')].map((c) => c.Config.Image))];
}

async function sql(name: string, statement: string): Promise<string> {
  const [db] = service(await containers(name), 'db');
  return docker('exec', db.Id, 'sh', '-c',
    'psql -v ON_ERROR_STOP=1 -qtAX -U "${POSTGRES_USER:-postgres}" -d "${POSTGRES_DB:-${POSTGRES_USER:-postgres}}" -c "$1"', 'sql', statement);
}

async function expectNothingLeft(name: string, images: string[]): Promise<void> {
  const label = `label=com.docker.compose.project=${name}`;
  expect(await dockerLines('ps', '--all', '--quiet', '--filter', label), 'containers').toEqual([]);
  expect(await resources('network', name), 'networks').toEqual([]);
  expect(await resources('volume', name), 'volumes').toEqual([]);
  expect(await dockerLines('image', 'ls', '--quiet', '--filter', label), 'images').toEqual([]);
  for (const image of images) {
    expect((await execute('docker', ['image', 'inspect', image])).code, image).not.toBe(0);
  }
}
