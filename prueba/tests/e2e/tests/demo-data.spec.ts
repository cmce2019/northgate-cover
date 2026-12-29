import {expect, test} from '@playwright/test';
import {readFileSync, writeFileSync} from 'node:fs';
import {join} from 'node:path';
import {Checkout, type Result} from './checkout';
import {git, ROOT} from './readme/readme';

/*
 * What run.sh does with the command that adds the demo data, with a false Docker: nothing starts. readme/commands.spec.ts runs it with the real
 * one, and DemoDataAcceptanceTest reads every row.
 */
const COMMAND = 'com.northgate.app.DemoData';

let checkout: Checkout;
let calls: string;

test.beforeEach(() => {
  checkout = new Checkout();
  calls = join(checkout.path, 'calls.txt');
  answer({});
});

test.afterEach(() => checkout.delete());

test('S09_AC5 only run.sh demo starts the command, after the application, and the usage names it', async () => {
  for (const args of [[], ['agents'], ['stop'], ['reset']]) {
    const other = await run(...args);
    expect(other.code, other.output).toBe(0);
    expect(docker().filter((call) => call.includes(COMMAND)), `./run.sh ${args.join(' ')}`).toEqual([]);
  }

  const demo = await run('demo');
  expect(demo.code, demo.output).toBe(0);
  const found = docker();
  const start = found.findIndex((call) => / up /.test(call));
  const command = found.findIndex((call) => call.includes(COMMAND));
  expect(start, 'the start of the application').toBeGreaterThan(-1);
  expect(command, 'the command after it').toBeGreaterThan(start);
  expect(found.filter((call) => call.includes(COMMAND))).toHaveLength(1);

  const unknown = await run('something');
  expect(unknown.code, unknown.output).toBe(2);
  expect(unknown.output).toMatch(/usage:.*\bdemo\b/i);
  expect(docker()).toEqual([]);
});

test('S09_AC4 when the command fails, run.sh demo fails and says that reset deletes the data', async () => {
  const works = await run('demo');
  expect(works.code, works.output).toBe(0);
  expect(works.output).not.toContain('./run.sh reset');

  answer({[COMMAND]: 1});
  const failed = await run('demo');
  expect(docker().filter((call) => call.includes(COMMAND))).toHaveLength(1);
  expect(failed.code, failed.output).toBe(1);
  expect(failed.output).toContain('The demo data is not complete. ./run.sh reset deletes the data of this copy, then ./run.sh demo tries again.');
  expect(failed.output).not.toContain('Demo data added.');
});

test('S09_AC4 when the application does not start, the command does not run', async () => {
  const works = await run('demo');
  expect(works.code, works.output).toBe(0);
  expect(docker().filter((call) => call.includes(COMMAND))).toHaveLength(1);

  answer({' up ': 1});
  const failed = await run('demo');
  expect(failed.code, failed.output).not.toBe(0);
  expect(docker().filter((call) => call.includes(COMMAND))).toEqual([]);
});

test('S09_AC5 nothing else names the command: not the checks, the images, the workflows, the clusters or the application', async () => {
  const files = (await git('ls-files', '-z', '--cached', '--others', '--exclude-standard')).split('\0').filter(Boolean);
  const starts = (file: string) => ['run.sh', 'verify.sh'].includes(file) || /(^|\/)(compose[^/]*\.yaml|Dockerfile[^/]*|[^/]+\.Dockerfile)$/.test(file)
    || /^(extras\/deploy|extras\/infra|\.github|\.githooks)\//.test(file) || /^prueba\/src\/backend\/(?!.*\/Demo\w*\.java$)/.test(file);
  const names = files.filter(starts).filter((file) => /\bDemoData\b|(?:run\.sh"?|\bcopy) demo\b/.test(readFileSync(join(ROOT, file), 'utf8')));
  // run.sh has it, so the search works.
  expect(names).toEqual(['run.sh']);
});

/** The code with which the calls end that have a text. No volume exists, and everything else works. */
function answer(codes: Record<string, number>): void {
  const cases = Object.entries(codes).map(([text, code]) => `case " $* " in *"${text}"*) exit ${code} ;; esac`).join('\n');
  checkout.replaceTool('docker', `echo "$*" >> "${calls}"\n${cases}\n[ "$1" != volume ]`);
}

/** The calls of Docker since the last start of run.sh. */
const docker = (): string[] => readFileSync(calls, 'utf8').split('\n').filter(Boolean);

function run(...args: string[]): Promise<Result> {
  writeFileSync(calls, '');
  return checkout.run('run.sh', args, {PATH: `${checkout.tools}:/usr/bin:/bin:/usr/sbin:/sbin`});
}
