import {expect, test} from '@playwright/test';
import {spawn} from 'node:child_process';
import {appendFileSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync} from 'node:fs';
import {constants as system} from 'node:os';
import {join} from 'node:path';
import {Checkout, type Result} from '../checkout';

/*
 * What `./verify.sh` downloads before its first check, and what it says before it removes its copy of the application, in a copy of the
 * checkout. Docker, Maven, npm, npx and sleep are false: they write down their call and answer what the test wants. The false Docker
 * knows which images are here, and only by their complete name. So nothing here has a network, a container or a wait.
 */
const POSTGRES = 'postgres:18-alpine@sha256:8b91ad9fee480dd9c050dd82285299bd6922db2a7cf19afb00fdb936ec561ce5';
const MAVEN = 'docker.io/library/maven:3.9-eclipse-temurin-25@sha256:93b8a14ea2f412782e4e842651273b4d903e35cc496284f178fbbe2d67d00976';
const JAVA = 'docker.io/library/eclipse-temurin:25-jre-alpine@sha256:69c2a26e9894016e274c880fa542956d005b3755f84db765145185e87405bd89';
const NODE = 'docker.io/library/node:24-alpine@sha256:deb5d6677935319519001805859a80efb24b45a7e9e291f574809f3b938eba6f';
const NGINX = 'docker.io/nginxinc/nginx-unprivileged:1.30-alpine@sha256:f5116ed4606f3eb015dd4a8e28cb9b351476dc0ad4bc6e9f93b19cec130cdf03';
const KEYCLOAK = 'quay.io/keycloak/keycloak:26.8.4@sha256:d6fa62cdbf02f731d58ecc23d26dc90d3696a7bd839d6452189ad19b454bb165';
const TERRAFORM = 'hashicorp/terraform:1.17.3@sha256:6d6999dfef9c3b8c2e2b34bd13cd8c5f856b17565933d505c62add4893891a0f';
/** Written by hand: a search that finds too few cannot also change what is expected. Who changes a base image changes it here too. */
const IMAGES = [POSTGRES, MAVEN, JAVA, NODE, NGINX, KEYCLOAK, TERRAFORM].sort();

const LIMIT = 'Error response from daemon: toomanyrequests: Data limit exceeded';
const REMOVING = 'Removing the copy of the application. If Docker does not answer, Ctrl-\\ ends this, and the next ./verify.sh removes what is left.';
/** For a state on a machine with much to do. */
const WAIT = {timeout: 20_000};
const BROWSER_TESTS = 'the false browser tests ran';
const DOWNLOADING = 'the false download runs';
const WAITING = 'the false wait runs';

let checkout: Checkout;
/** What the false tools write down and read. */
let state: string;

test.beforeEach(() => {
  checkout = new Checkout();
  state = join(checkout.path, '../state');
  mkdirSync(state);
  forget();
  const tool = (name: string, more = '') => `echo "${name} $*" >>"${state}/calls"
[ -f "${state}/at-first-check" ] || cp "${state}/here" "${state}/at-first-check"
${more}
if [ -f "${state}/fails" ] && [[ "${name} $*" == *"$(cat "${state}/fails")"* ]]; then exit 1; fi`;
  checkout.writeScript(join(checkout.path, 'prueba/src/backend/mvnw'), tool('mvnw'));
  checkout.replaceTool('npm', tool('npm'));
  checkout.replaceTool('npx', tool('npx', `if [ "$1 $2" = "playwright test" ]; then
  echo "${BROWSER_TESTS}"
  while [ -f "${state}/browser-tests-wait" ]; do /bin/sleep 0.05; done
fi`));
  // A wait that Ctrl-C ends dies by the signal, as the real one.
  checkout.replaceTool('sleep', `echo "sleep $*" >>"${state}/calls"
if [ -f "${state}/sleep-waits" ]; then echo "${WAITING}"; exec /bin/sleep 20; fi`);
  checkout.replaceTool('docker', `echo "docker $*" >>"${state}/calls"
if [ "$1" = context ]; then echo unix:///nowhere; exit; fi
if [ -f "${state}/stopped" ]; then cat "${state}/stopped" >&2; exit 1; fi
if [ "$1" = image ] && [[ "$2" == inspect || "$2" == pull ]]; then shift; fi
name="\${!#}"
if [[ "$1" == inspect || "$1" == pull ]] && [[ "$name" == -* ]]; then echo "docker $1 requires an image" >&2; exit 1; fi
case "$1" in
  inspect)
    # An image with the same tag is always here, of an earlier version. Only the digest says which one it is.
    if [[ "$name" == *@* ]] && ! grep -qxF -- "$name" "${state}/here"; then echo "Error: No such image: $name" >&2; exit 1; fi ;;
  pull)
    if [ -f "${state}/pull-waits" ]; then
      # The real one answers Ctrl-C with 1 and does not die by the signal, so Bash goes on after it (tried with Docker 29).
      trap 'rm -f "${state}/pull-waits"; exit 1' INT
      echo "${DOWNLOADING}"
      while [ -f "${state}/pull-waits" ]; do /bin/sleep 0.05; done
    fi
    if [ -f "${state}/refusals" ]; then
      while read -r image times; do
        if [ "$image" = "$name" ] && [ "$(grep -c "^docker .*pull .*$name\\$" "${state}/calls")" -le "$times" ]; then
          cat "${state}/answer" >&2
          exit 1
        fi
      done <"${state}/refusals"
    fi
    echo "$name" >>"${state}/here"
    echo "$name" ;;
  volume) exit 1 ;;
  compose)
    if [[ " $* " == *" down "* ]]; then
      echo "the false Docker removes"
      if [ -f "${state}/second-removal-waits" ] && [ "$(grep -c ' down ' "${state}/calls")" -eq 2 ]; then
        while [ -f "${state}/second-removal-waits" ]; do /bin/sleep 0.05; done
      fi
    fi
    if [ -f "${state}/fails" ] && [[ " $* " == *"$(cat "${state}/fails")"* ]]; then exit 1; fi ;;
esac
exit 0`);
});

test.afterEach(() => checkout.delete());

test('E31_AC1 every base image is here before the first check, and each one that was not is downloaded once', async () => {
  const none = await verify();
  expect(none.code, none.output).toBe(0);
  expect(pulled()).toEqual(IMAGES);
  expect(atFirstCheck()).toEqual(IMAGES);
  expect(sleeps()).toEqual([]);

  for (const missing of [[NGINX], [POSTGRES, KEYCLOAK, TERRAFORM]]) {
    forget();
    have(IMAGES.filter((image) => !missing.includes(image)));
    const some = await verify();
    expect(some.code, some.output).toBe(0);
    expect(pulled()).toEqual([...missing].sort());
    expect(atFirstCheck()).toEqual(IMAGES);
  }
});

test('E31_AC1 with every image here nothing is downloaded, so without a network the checks run', async () => {
  const answer = 'dial tcp: lookup registry-1.docker.io: no such host';
  refuse(IMAGES, 1000, answer);
  have(IMAGES);
  const all = await verify();
  expect(all.code, all.output).toBe(0);
  expect(pulled()).toEqual([]);
  expect(all.output).toContain(BROWSER_TESTS);

  // With one missing, the same network ends the run.
  forget();
  refuse(IMAGES, 1000, answer);
  have(IMAGES.filter((image) => image !== JAVA));
  expect((await verify()).code).toBe(1);
  expect(pulled()).toEqual([JAVA, JAVA, JAVA]);
});

test('E31_AC1 the names come from the files that use them: another digest, another service, and a FROM with --platform or AS', async () => {
  const digest = (sign: string) => `@sha256:${sign.repeat(64)}`;
  const otherNode = NODE.replace(/@.*/, digest('1'));
  const service = `quay.io/new/service:1${digest('2')}`;
  const [platform, stage, last] = [`docker.io/new/platform:2${digest('3')}`, `new/stage:3${digest('4')}`, `docker.io/new/last:4${digest('5')}`];
  const frontend = join(checkout.path, 'prueba/src/frontend/Dockerfile');
  writeFileSync(frontend, readFileSync(frontend, 'utf8').replace(NODE, otherNode));
  const compose = join(checkout.path, 'compose.yaml');
  writeFileSync(compose, readFileSync(compose, 'utf8').replace('\nservices:\n', `\nservices:\n  new:\n    image: ${service}\n`));
  mkdirSync(join(checkout.path, 'prueba/src/new'));
  writeFileSync(join(checkout.path, 'prueba/src/new/Dockerfile'), [
    `FROM --platform=$BUILDPLATFORM ${platform} AS build`, `FROM ${stage} AS other`, 'FROM build AS again', `FROM --platform=linux/amd64 ${last}`, '',
  ].join('\n'));

  have(IMAGES);
  const result = await verify();
  expect(result.code, result.output).toBe(0);
  // Not the names of the images that we build, not a stage, and only the name of the image without the platform.
  expect(pulled()).toEqual([otherNode, service, platform, stage, last].sort());
});

for (const [times, waits] of [[1, [5]], [2, [5, 15]]] as const) {
  test(`E31_AC2 a download refused ${times === 1 ? 'once' : 'twice'} is tried again after ${waits.join(' s and after ')} s, and then the checks run`, async () => {
    refuse([NGINX], times);
    const one = await verify();
    expect(one.code, one.output).toBe(0);
    expect(callsOf(NGINX)).toEqual(['pull', ...waits.flatMap((seconds) => [`sleep ${seconds}`, 'pull'])]);
    expect(pulled()).toEqual([...IMAGES, ...waits.map(() => NGINX)].sort());
    expect(atFirstCheck()).toEqual(IMAGES);
    expect(one.output).toContain(BROWSER_TESTS);

    // Each image has three tries of its own.
    forget();
    refuse(IMAGES, times);
    const every = await verify();
    expect(every.code, every.output).toBe(0);
    expect(pulled()).toEqual(IMAGES.flatMap((image) => Array<string>(times + 1).fill(image)));
    expect(sleeps()).toEqual(IMAGES.flatMap(() => waits));
    expect(atFirstCheck()).toEqual(IMAGES);
  });
}

for (const [name, file, moment, waits] of [
  ['a download', 'pull-waits', DOWNLOADING, []],
  ['the wait after a refused download', 'sleep-waits', WAITING, [5]],
] as const) {
  test(`E31_AC2 one Ctrl-C during ${name} ends the run with 130, without another try and without a check`, async () => {
    refuse(IMAGES, waits.length);
    writeFileSync(join(state, file), '');
    const run = start();
    await expect.poll(run.text, WAIT).toContain(moment);
    run.send('SIGINT');
    const {code, output} = await run.ended;
    expect(code, output).toBe(130);
    expect(pulled()).toHaveLength(1);
    expect(sleeps()).toEqual(waits);
    expect(checksIn(calls())).toEqual([]);
    expect(output).not.toMatch(/no check has run|in 3 tries/i);
    expect(output).not.toContain('Removing the copy');
    expect(removals()).toBe(0);
  });
}

for (const [name, answer] of [
  ['the registry refuses', LIMIT],
  ['there is no network', 'Error response from daemon: Get "https://registry-1.docker.io/v2/": dial tcp: lookup registry-1.docker.io: no such host'],
  ['the image does not exist', 'Error response from daemon: manifest unknown'],
]) {
  test(`E31_AC3 when ${name} three times, no check starts, and the output has the answer, the image and that no check has run`, async () => {
    have(IMAGES.filter((image) => image !== KEYCLOAK));
    refuse([KEYCLOAK], 1000, answer);
    expectNoCheck(await verify(), KEYCLOAK, answer);
    expect(callsOf(KEYCLOAK)).toEqual(['pull', 'sleep 5', 'pull', 'sleep 15', 'pull']);

    // Refused one time less, the same run gets to the end.
    forget();
    have(IMAGES.filter((image) => image !== KEYCLOAK));
    refuse([KEYCLOAK], 2, answer);
    const passed = await verify();
    expect(passed.code, passed.output).toBe(0);
    expect(passed.output).not.toMatch(/no check has run/i);
  });
}

test('E31_AC3 a registry that refuses every image ends the run after the three tries of the first one, so in 20 s and not in 140', async () => {
  refuse(IMAGES, 1000);
  const result = await verify();
  const [first] = pulled();
  expect(IMAGES).toContain(first);
  expectNoCheck(result, first, LIMIT);
  expect(callsOf(first)).toEqual(['pull', 'sleep 5', 'pull', 'sleep 15', 'pull']);
});

test('E31_AC3 when Docker does not run, no check starts and the output has its answer', async () => {
  const answer = 'Cannot connect to the Docker daemon at unix:///nowhere. Is the docker daemon running?';
  have(IMAGES);
  writeFileSync(join(state, 'stopped'), `${answer}\n`);
  const result = await verify();
  const [first] = pulled();
  expect(IMAGES).toContain(first);
  expectNoCheck(result, first, answer);
  expect(pulled()).toEqual([first, first, first]);

  rmSync(join(state, 'stopped'));
  forget();
  have(IMAGES);
  expect((await verify()).code).toBe(0);
});

test('E31_AC3 after a refused download the folder of E08 has no image of an earlier run', async () => {
  const folder = join(checkout.path, '../images');
  mkdirSync(folder);
  const tar = join(folder, 'northgate-api.tar');
  writeFileSync(tar, 'of the run before');
  refuse([MAVEN], 1000);
  const result = await verify([], {NORTHGATE_IMAGES: folder});
  expectNoCheck(result, MAVEN, LIMIT);
  expect(existsSync(tar)).toBe(false);
});

for (const [name, call] of [
  ['architecture', 'mvnw -B -ntp clean test -Dgroups=architecture'],
  ['the backend', 'mvnw -B -ntp -Pquality '],
  ['the frontend', 'npm run lint'],
  ['the download of the browser', 'npx playwright install'],
  ['the start of the application', ' up --detach '],
  ['the run of the browser tests', 'npx playwright test'],
]) {
  test(`E31_AC4 after a download with three tries, ${name} fails once and ends the run`, async () => {
    refuse([POSTGRES], 2);
    writeFileSync(join(state, 'fails'), call);
    const failed = await verify();
    expect(failed.code, failed.output).not.toBe(0);
    expect(callsOf(POSTGRES)).toEqual(['pull', 'sleep 5', 'pull', 'sleep 15', 'pull']);
    expect(sleeps(), 'waits').toEqual([5, 15]);
    // The last thing that the run checks is the one that fails, and it comes once.
    const checks = checksIn(calls());
    expect(checks.filter((line) => line.includes(call))).toHaveLength(1);
    expect(checks.at(-1)).toContain(call);
  });
}

test('E31_AC4 with architecture, backend or frontend nothing is downloaded, and a check that fails is run once', async () => {
  for (const [part, call] of [['architecture', 'mvnw '], ['backend', 'mvnw '], ['frontend', 'npm run lint']]) {
    forget();
    refuse(IMAGES, 1000);
    const passed = await verify([part]);
    expect(passed.code, `${part}\n${passed.output}`).toBe(0);
    expect(pulled(), part).toEqual([]);
    expect(checksIn(calls()).length, part).toBeGreaterThan(0);

    forget();
    writeFileSync(join(state, 'fails'), call);
    expect((await verify([part])).code, part).not.toBe(0);
    expect(calls().filter((line) => line.includes(call)), part).toHaveLength(1);
    expect(sleeps(), part).toEqual([]);
    rmSync(join(state, 'fails'));
  }
  // The complete run does want them.
  forget();
  refuse(IMAGES, 1000);
  expect((await verify()).code).toBe(1);
  expect(pulled()).toHaveLength(3);
});

test('E31_AC5 the line comes once, after the browser tests and before the removal, when they pass and when they fail', async () => {
  have(IMAGES);
  const passed = await start().ended;
  expect(passed.code, passed.output).toBe(0);
  expectLineBeforeTheRemoval(passed);

  forget();
  have(IMAGES);
  writeFileSync(join(state, 'fails'), 'npx playwright test');
  const failed = await start().ended;
  expect(failed.code, failed.output).not.toBe(0);
  expectLineBeforeTheRemoval(failed);

  // Nothing to remove, so no line.
  forget();
  const part = await verify(['backend']);
  expect(part.output).not.toContain('Removing the copy');
});

for (const signal of ['SIGINT', 'SIGTERM'] as const) {
  test(`E31_AC5 the line comes once and before the removal after ${signal === 'SIGINT' ? 'Ctrl-C' : 'kill'} during the browser tests`, async () => {
    have(IMAGES);
    writeFileSync(join(state, 'browser-tests-wait'), '');
    const run = start();
    await expect.poll(run.text, WAIT).toContain(BROWSER_TESTS);
    expect(run.text()).not.toContain('Removing the copy');
    run.send(signal);
    // Bash answers `kill` only when the program that it waits for has ended.
    rmSync(join(state, 'browser-tests-wait'));
    const result = await run.ended;
    expect(result.code, result.output).not.toBe(0);
    expectLineBeforeTheRemoval(result);
  });
}

test('E31_AC5 while Docker does not answer the line can be read, and what it says is true', async () => {
  have(IMAGES);
  writeFileSync(join(state, 'second-removal-waits'), '');
  const run = start();
  await expect.poll(removals, WAIT).toBe(2);
  await expect.poll(() => run.text().split('\n'), WAIT).toContain(REMOVING);
  // Docker still does not answer.
  run.send('SIGQUIT');
  expect((await run.ended).code).not.toBe(0);

  rmSync(join(state, 'second-removal-waits'));
  forget();
  have(IMAGES);
  expect((await verify()).code).toBe(0);
  const compose = calls().filter((line) => line.startsWith('docker compose '));
  expect(compose[0], 'the next run first removes').toMatch(/ down /);
});

test('E31_AC5 the copy is removed also when nobody reads the output any more', async () => {
  have(IMAGES);
  writeFileSync(join(state, 'browser-tests-wait'), '');
  const run = start();
  await expect.poll(run.text, WAIT).toContain(BROWSER_TESTS);
  expect(removals(), 'the one before the start').toBe(1);
  // As in `./verify.sh 2>&1 | tee log`, where Ctrl-C also ends tee.
  run.stopReading();
  run.send('SIGINT');
  // Bash ignores Ctrl-C if it comes just when the sleep in the loop of the false npx ends, and the loop would go on.
  rmSync(join(state, 'browser-tests-wait'));
  expect((await run.ended).code).not.toBe(0);
  expect(removals()).toBe(2);
});

function expectNoCheck({code, output}: Result, image: string, answer: string): void {
  expect(code, output).toBe(1);
  expect(output).toContain(answer);
  expect(output).toContain(image);
  expect(output).toMatch(/no check has run/i);
  expect(checksIn(calls())).toEqual([]);
  // A wait after the last try would be for nothing.
  expect(sleeps()).toEqual([5, 15]);
  expect(output).not.toContain(REMOVING);
}

function expectLineBeforeTheRemoval({output}: Result): void {
  const lines = output.split('\n');
  expect(lines.filter((line) => line === REMOVING), output).toHaveLength(1);
  const line = lines.indexOf(REMOVING);
  expect(line, output).toBeGreaterThan(lines.indexOf(BROWSER_TESTS));
  expect(lines.indexOf(BROWSER_TESTS), output).toBeGreaterThanOrEqual(0);
  expect(line, output).toBeLessThan(lines.lastIndexOf('the false Docker removes'));
  expect(removals()).toBe(2);
}

/** Another run: no call, no image, and nothing that is refused. */
function forget(): void {
  for (const file of ['at-first-check', 'refusals', 'fails', 'browser-tests-wait', 'pull-waits', 'sleep-waits']) {
    rmSync(join(state, file), {force: true});
  }
  writeFileSync(join(state, 'calls'), '');
  writeFileSync(join(state, 'here'), '');
}

function have(images: string[]): void {
  writeFileSync(join(state, 'here'), images.map((image) => `${image}\n`).join(''));
}

/** The registry refuses the first downloads of each of these images with this answer. It does not name the image. */
function refuse(images: string[], times: number, answer = LIMIT): void {
  writeFileSync(join(state, 'answer'), `${answer}\n`);
  images.forEach((image) => appendFileSync(join(state, 'refusals'), `${image} ${times}\n`));
}

function linesOf(file: string): string[] {
  return readFileSync(join(state, file), 'utf8').split('\n').filter((line) => line !== '');
}

const calls = () => linesOf('calls');
const atFirstCheck = () => linesOf('at-first-check').sort();
const removals = () => calls().filter((line) => / down /.test(line)).length;
const isPull = (line: string) => /^docker (image )?pull /.test(line);
const pulled = () => calls().filter(isPull).map((line) => line.split(' ').at(-1)!).sort();
/** A `sleep 0` is not a wait. */
const sleeps = () => calls().filter((line) => /^sleep /.test(line)).map((line) => parseFloat(line.split(' ')[1])).filter((seconds) => seconds > 0);
/** Maven, npm, npx and the start of the application. */
const checksIn = (lines: string[]) => lines.filter((line) => /^(mvnw|npm|npx) |^docker compose .* up /.test(line));

/** From the first download of this image to its last one, with the waits between them. */
function callsOf(image: string): string[] {
  const all = calls().filter((line) => /^sleep [^0]/.test(line) || isPull(line));
  const mine = (line: string) => isPull(line) && line.endsWith(` ${image}`);
  return all.slice(all.findIndex(mine), all.findLastIndex(mine) + 1).map((line) => (mine(line) ? 'pull' : line));
}

/** In CI this test runs inside a `./verify.sh` that has the variable. */
const environment = () => ({PATH: `${checkout.tools}:${process.env.PATH}`, NORTHGATE_IMAGES: undefined});

function verify(args: string[] = [], env: NodeJS.ProcessEnv = {}): Promise<Result> {
  return checkout.run('verify.sh', args, {...environment(), ...env});
}

/** `./verify.sh 2>&1` as in a terminal: one output, so its order is right, and it can be read while the program runs. */
function start() {
  const program = spawn('/bin/bash', ['-c', 'exec ./verify.sh 2>&1'], {
    cwd: checkout.path, env: {...process.env, BASE_URL: undefined, ...environment()}, detached: true, stdio: ['ignore', 'pipe', 'ignore'],
  });
  let output = '';
  program.stdout.setEncoding('utf8').on('data', (text: string) => (output += text));
  return {
    text: () => output,
    /** To every program that the command started, as a key of the terminal does: Ctrl-\ is SIGQUIT. `kill` gets only to the command. */
    send: (signal: 'SIGINT' | 'SIGTERM' | 'SIGQUIT') =>
      process.kill(signal === 'SIGTERM' ? program.pid! : -program.pid!, signal),
    stopReading: () => program.stdout.destroy(),
    ended: new Promise<Result>((done, fail) => {
      program.once('error', fail);
      program.once('close', (code, signal) => done({code: code ?? 128 + system.signals[signal!], stdout: output, output}));
    }),
  };
}
