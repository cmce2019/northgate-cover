import {expect, test} from '@playwright/test';
import {existsSync, mkdirSync, readFileSync, rmSync, writeFileSync} from 'node:fs';
import {join} from 'node:path';
import {Checkout, dockerLines, ownSlot, type Result} from '../checkout';
import {RecordedDocker, REGISTRY_IMAGE, savedImage} from './images';
import {filesIn, NAMES, TARS} from './publish';

/*
 * `NORTHGATE_IMAGES=<folder> ./verify.sh` in a copy of the checkout. Maven, npm and npx are false, as in `verify.spec.ts`. `verify.sh`,
 * `run.sh` and Docker are the real ones, but `compose.yaml` has containers that only wait, so a start takes seconds.
 * With the real images it cannot run inside `./verify.sh`: the reviewer does it once.
 */
test.describe.configure({timeout: 5 * 60_000});

const SLOT = ownSlot + 500;
const PORT = 18080 + SLOT;

let checkout: Checkout;
let recorded: RecordedDocker;
/** With a space. No test starts with it. */
let folder: string;

test.beforeEach(async () => {
  checkout = new Checkout();
  recorded = await RecordedDocker.in(join(checkout.path, '..'));
  folder = join(checkout.path, '../images of the run');
  writeFileSync(join(checkout.path, 'compose.yaml'), smallApplication());
  answer({});
});

test.afterEach(async () => {
  try {
    const result = await checkout.run('run.sh', ['reset'], {NORTHGATE_VERIFY: '1', HARNESS_SLOT: String(SLOT)});
    expect(result.code, result.output).toBe(0);
  } finally {
    // Also after a reset that failed.
    try {
      await recorded.delete();
    } finally {
      checkout.delete();
    }
  }
});

test('E08_AC5 the folder has the images of the containers that the browser tests used, and a later failure in any part removes only them', async () => {
  // What is there is always of the last run. A file of the person is not of this script.
  leaveFilesOfBefore();
  const other = join(folder, 'notes.txt');
  writeFileSync(other, 'of a person');
  const passed = await verify();
  expect(passed.code, passed.output).toBe(0);
  expect(filesIn(folder)).toEqual([...TARS, 'notes.txt'].sort());
  expect(readFileSync(join(checkout.path, 'too-early.txt'), 'utf8'), 'the images before the last check ended').not.toContain('.tar');
  for (const name of NAMES) {
    const saved = await savedImage(join(folder, `northgate-${name}.tar`));
    expect(saved.tags, name).toEqual([recorded.tested(name)]);
    // Saved by the false browser tests, from the container itself.
    expect(saved.config, name).toBe((await savedImage(join(checkout.path, `used-${name}.tar`))).config);
  }
  expect(await dockerLines('image', 'ls', '--quiet', '--filter', `label=${recorded.label}`), 'images that stay').toEqual([]);
  expect(await dockerLines('ps', '--all', '--quiet', '--filter', `label=${recorded.label}`), 'containers that stay').toEqual([]);

  const parts: [name: string, fails: () => void][] = [
    ['architecture', () => answer({mvnw: 'architecture'})],
    ['backend', () => answer({mvnw: '-Pquality'})],
    ['frontend', () => answer({npm: 'run lint'})],
    ['the browser', () => answer({npx: 'playwright install'})],
    ['the start of the application', () => recorded.refuse('compose * up')],
    ['the browser tests', () => answer({npx: 'playwright test'})],
    ['the first image', () => recorded.refuse('?(image )save')],
    ['the last image', () => recorded.refuse('?(image )save', 3)],
    // The first one is before the start.
    ['the end of the copy', () => recorded.refuse('compose * down', 2)],
  ];
  for (const [name, fails] of parts) {
    await test.step(name, async () => {
      leaveFilesOfBefore();
      recorded.forgetCalls();
      fails();
      const failed = await verify();
      expect.soft(failed.code, `${name}\n${failed.output}`).not.toBe(0);
      expect.soft(TARS.filter((tar) => existsSync(join(folder, tar))), name).toEqual([]);
      expect.soft(readFileSync(other, 'utf8'), name).toBe('of a person');
      recorded.refuseNothing();
      answer({});
    });
  }
});

test('E08_AC5 a folder that cannot be created fails before the first check', async () => {
  writeFileSync(join(checkout.path, '../a file'), '');
  const failed = await verify([], {NORTHGATE_IMAGES: join(checkout.path, '../a file/images')});
  expect(failed.code, failed.output).not.toBe(0);
  expect(existsSync(join(checkout.path, 'maven.txt')), 'Maven was called').toBe(false);
  // One that can be created gets to the checks.
  answer({mvnw: 'architecture'});
  expect((await verify()).code).not.toBe(0);
  expect(existsSync(join(checkout.path, 'maven.txt')), 'Maven was called').toBe(true);
  expect(existsSync(folder)).toBe(true);
});

test('E08_AC5 without the variable, or for one part, verify.sh passes as before and does not touch the folder', async () => {
  const complete = await verify([], {NORTHGATE_IMAGES: undefined});
  expect(complete.code, complete.output).toBe(0);
  for (const name of NAMES) {
    expect(existsSync(join(checkout.path, `used-${name}.tar`)), `the browser tests used ${name}`).toBe(true);
  }
  for (const part of ['architecture', 'backend', 'frontend']) {
    const result = await verify([part]);
    expect(result.code, `${part}\n${result.output}`).toBe(0);
  }
  expect(recorded.called().filter((call) => /^(image )?(save|tag) /.test(call))).toEqual([]);
  expect(existsSync(folder), 'the folder').toBe(false);

  leaveFilesOfBefore();
  for (const [part, fails] of [['backend', {}], ['backend', {mvnw: '-Pquality'}], ['frontend', {npm: 'run lint'}]] as const) {
    answer(fails);
    expect((await verify([part])).code, part).toBe(Object.keys(fails).length);
    expect(TARS.map((tar) => readFileSync(join(folder, tar), 'utf8')), part).toEqual(TARS.map(() => 'of the run before'));
  }
  answer({});
  rmSync(folder, {recursive: true});

  // The same copy with the variable does leave them, in a folder that is not there.
  const saved = await verify();
  expect(saved.code, saved.output).toBe(0);
  expect(filesIn(folder)).toEqual([...TARS].sort());
});

function leaveFilesOfBefore(): void {
  mkdirSync(folder, {recursive: true});
  TARS.forEach((tar) => writeFileSync(join(folder, tar), 'of the run before'));
}

function verify(args: string[] = [], env: NodeJS.ProcessEnv = {}): Promise<Result> {
  return checkout.run('verify.sh', args, {
    PATH: `${recorded.tools}:${checkout.tools}:${process.env.PATH}`, HARNESS_SLOT: String(SLOT), NORTHGATE_IMAGES: folder, ...env,
  });
}

/** Each tool ends well, and fails for a call that has the given text. */
function answer(fails: {mvnw?: string; npm?: string; npx?: string}): void {
  const script = (text = 'nothing has this text') => `case "$*" in *"${text}"*) exit 1 ;; esac`;
  checkout.writeScript(join(checkout.path, 'prueba/src/backend/mvnw'), `echo "$*" >>"${join(checkout.path, 'maven.txt')}"\n${script(fails.mvnw)}`);
  checkout.replaceTool('npm', script(fails.npm));
  checkout.replaceTool('npx', `${script(fails.npx)}
if [ "$1 $2" = "playwright test" ]; then
  . "${join(checkout.path, 'browser-tests.sh')}"
fi`);
  // The images of the containers, and then the name of one of them is of another image: only the container shows what was tested.
  writeFileSync(join(checkout.path, 'browser-tests.sh'), `set -e
docker="${recorded.real}"
web=$("$docker" ps --quiet --filter publish=${PORT})
project=$("$docker" inspect --format '{{index .Config.Labels "com.docker.compose.project"}}' "$web")
for name in ${NAMES.join(' ')}; do
  container=$("$docker" ps --quiet --filter "label=com.docker.compose.project=$project" --filter "label=com.docker.compose.service=$name" | head -n 1)
  "$docker" save --output "${checkout.path}/used-$name.tar" "$("$docker" inspect --format '{{.Image}}' "$container")"
done
find "${folder}" -type f >"${checkout.path}/too-early.txt" 2>/dev/null || true
"$docker" tag "$("$docker" inspect --format '{{.Config.Image}}' "$container")" "$("$docker" inspect --format '{{.Config.Image}}' "$web")"
`);
}

/** The services of `compose.yaml` that `run.sh` and `verify.sh` know, each with an image of its own. */
function smallApplication(): string {
  const build = (name: string) => `
    image: northgate-${name}:\${IMAGE_TAG:-local}
    build:
      context: prueba/tests/e2e
      dockerfile_inline: |
        FROM ${REGISTRY_IMAGE}
        LABEL ${recorded.label} what=${name}
    entrypoint: [sleep, "3600"]
    init: true
    stop_grace_period: 0s
    labels: ["${recorded.label}"]`;
  return `services:
  api:${build('api')}
    deploy:
      replicas: 2
  keycloak:${build('keycloak')}
  web:${build('web')}
    ports: ["\${WEB_PORT}:8080"]
networks:
  default:
    labels: ["${recorded.label}"]
`;
}
