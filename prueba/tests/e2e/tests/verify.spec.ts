import {expect, test} from '@playwright/test';
import {existsSync, readFileSync, writeFileSync} from 'node:fs';
import {join} from 'node:path';
import {Checkout, execute, type Result} from './checkout';

/*
 * verify.sh in a copy of the checkout, where Maven, npm and npx are replaced by scripts that write down their call and
 * answer what the test wants. The real tools run in verify.sh itself: calling them here would never end.
 * Docker is real except for starting and building, which fail, so no copy of the application starts.
 */
let checkout: Checkout;
let calls: string;

test.beforeEach(async () => {
  checkout = new Checkout();
  calls = join(checkout.path, 'calls.txt');
  writeFileSync(calls, '');
  const docker = (await execute('/bin/sh', ['-c', 'command -v docker'])).stdout.trim();
  checkout.replaceTool('docker', `echo "docker $*" >> "${calls}"
for word in "$@"; do case "$word" in up|build|run|create|start|buildx|bake) exit 1;; esac; done
exec "${docker}" "$@"`);
  checkout.replaceTool('npx', `echo "npx $*" >> "${calls}"`);
  answer('mvnw', 0);
  answer('npm', 0);
});

test.afterEach(() => checkout.delete());

// "all" is the name verify.sh uses inside for no argument. It is not an argument.
for (const argument of ['something', 'all']) {
  test(`E01_AC5 the unknown argument "${argument}" prints the usage and exits 2`, async () => {
    const result = await verify(argument);
    expect(result.code, result.output).toBe(2);
    expect(result.output).toMatch(/usage/i);
    for (const part of ['architecture', 'backend', 'frontend']) {
      expect(result.output).toContain(part);
    }
    expect(readFileSync(calls, 'utf8')).toBe('');
  });
}

for (const [part, tool, other] of [['architecture', 'mvnw', 'npm'], ['backend', 'mvnw', 'npm'], ['frontend', 'npm', 'mvnw']] as const) {
  test(`E01_AC5 ${part} runs alone and fails when its checks fail`, async () => {
    const passed = await verify(part);
    expect(passed.code, passed.output).toBe(0);
    expect(called(tool)).toBeGreaterThan(0);
    expect(called(other)).toBe(0);

    answer(tool, 1);
    const failed = await verify(part);
    expect(failed.code, failed.output).not.toBe(0);
  });
}

const STEPS = {
  architecture: ['mvnw -B -ntp clean test -Dgroups=architecture'],
  backend: ['mvnw -B -ntp -Pquality clean test org.pitest:pitest-maven:mutationCoverage'],
  frontend: ['npm ci', 'npm run api:check', 'npm run format:check', 'npm run lint', 'npm run build', 'npm test'],
};

// With several Maven projects, a part could be accepted and leave out a project, the format or the mutations.
for (const [part, steps] of Object.entries(STEPS)) {
  test(`S21_AC4 ${part} has the same steps as before the projects`, async () => {
    const result = await verify(part);
    expect(result.code, result.output).toBe(0);
    expect(buildCalls()).toEqual(steps);
  });
}

test('S21_AC4 without arguments verify.sh has the steps of every part, in the same order', async () => {
  await verify();
  const steps = Object.values(STEPS).flat();
  expect(buildCalls().slice(0, steps.length)).toEqual(steps);
});

test('E01_AC5 without arguments it runs all parts and then its own copy of the application', async () => {
  const result = await verify();
  // Both Maven parts, npm, and the start of the application, which cannot work here.
  expect(called('mvnw'), result.output).toBeGreaterThanOrEqual(2);
  expect(called('npm'), result.output).toBeGreaterThan(0);
  expect(readFileSync(calls, 'utf8')).toMatch(/^docker .*\b(up|build|bake)\b/m);
  expect(result.code, result.output).not.toBe(0);
});

for (const tool of ['mvnw', 'npm'] as const) {
  test(`E01_AC5 without arguments it fails when ${tool} fails`, async () => {
    answer(tool, 1);
    const result = await verify();
    expect(called(tool), result.output).toBeGreaterThan(0);
    expect(result.code, result.output).not.toBe(0);
  });
}

function answer(tool: 'mvnw' | 'npm', code: number): void {
  const script = `echo "${tool} $*" >> "${calls}"\nexit ${code}`;
  if (tool === 'npm') {
    checkout.replaceTool('npm', script);
    return;
  }
  const wrapper = join(checkout.path, 'prueba/src/backend/mvnw');
  expect(existsSync(wrapper), wrapper).toBe(true);
  checkout.writeScript(wrapper, script);
}

function buildCalls(): string[] {
  return readFileSync(calls, 'utf8').split('\n').filter((line) => /^(mvnw|npm) /.test(line));
}

function called(tool: string): number {
  return readFileSync(calls, 'utf8').split('\n').filter((line) => line.startsWith(`${tool} `) || line === tool).length;
}

function verify(...args: string[]): Promise<Result> {
  return checkout.run('verify.sh', args, {PATH: `${checkout.tools}:${process.env.PATH}`});
}
