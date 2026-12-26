import {expect, test} from '@playwright/test';
import {existsSync, readdirSync, readFileSync, statSync, writeFileSync} from 'node:fs';
import {join} from 'node:path';
import {Checkout, type Result} from '../checkout';
import {passwordsIn, type Passwords} from './login';

/*
 * How run.sh makes, keeps and shows the passwords of the agents, in clean copies of the checkout. Docker is replaced by a script that
 * says yes to everything and starts nothing, so these tests need no containers. That the passwords work is proven with
 * real ones, in login-server.spec.ts and own-copy-login.ts.
 */
const checkouts: Checkout[] = [];

test.afterEach(() => checkouts.splice(0).forEach((checkout) => checkout.delete()));

class Copy {
  private readonly checkout = new Checkout();

  constructor() {
    checkouts.push(this.checkout);
    // There is no volume yet: with one and without its password file, run.sh rightly refuses to start.
    this.checkout.replaceTool('docker', `echo "$*" >> "${this.calls}"\n[ "$1 $2" != "volume inspect" ]`);
  }

  private get calls(): string {
    return join(this.checkout.tools, 'docker-calls');
  }

  dockerCalls(): string {
    return existsSync(this.calls) ? readFileSync(this.calls, 'utf8') : '';
  }

  run(...args: string[]): Promise<Result> {
    return this.checkout.run('run.sh', args, {PATH: `${this.checkout.tools}:/usr/bin:/bin:/usr/sbin:/sbin`, NORTHGATE_VERIFY: undefined});
  }

  async start(): Promise<Result> {
    const result = await this.run();
    expect(result.code, 'exit code of ./run.sh').toBe(0);
    return result;
  }

  files(): string[] {
    const folder = join(this.checkout.path, '.local');
    return existsSync(folder) ? readdirSync(folder).map((name) => join(folder, name)) : [];
  }

  file(): string {
    expect(this.files()).toHaveLength(1);
    return this.files()[0];
  }

  text(): string {
    return readFileSync(this.file(), 'utf8');
  }

  passwords(): Passwords {
    return passwordsIn(this.file());
  }

  /** The two lines, or a failure that does not show them. */
  async expectAgents(): Promise<void> {
    const {code, stdout, output} = await this.run('agents');
    expect(code, 'exit code of ./run.sh agents').toBe(0);
    const passwords = this.passwords();
    expect(stdout === `agent-a ${passwords['agent-a']}\nagent-b ${passwords['agent-b']}\n`, 'exactly the two lines').toBe(true);
    expect(output === stdout, 'nothing else on the error output').toBe(true);
  }
}

test('E18_AC4 before the first start agents exits 1, names run.sh and creates nothing', async () => {
  const copy = new Copy();
  const {code, stdout, output} = await copy.run('agents');
  expect(code, output).toBe(1);
  expect(stdout).toBe('');
  expect(output).toContain('./run.sh');
  expect(output, 'a message about the start, not the usage').not.toMatch(/usage/i);
  expect(copy.files()).toEqual([]);
});

test('E18_AC4 agents prints exactly the two agents with their passwords, only from the file', async () => {
  const copy = new Copy();
  const started = await copy.start();
  const passwords = copy.passwords();
  for (const password of Object.values(passwords)) {
    expect(/^[A-Za-z0-9]{16}$/.test(password), '16 letters and numbers, because a person types them').toBe(true);
    // The output of CI is public.
    expect(started.output.includes(password), 'run.sh prints a password').toBe(false);
  }
  const [text, calls] = [copy.text(), copy.dockerCalls()];
  await copy.expectAgents();
  expect(copy.text() === text, 'the file is the same').toBe(true);
  expect(copy.dockerCalls(), 'it does not use Docker').toBe(calls);
});

test('E19_AC1 a start says who can log in and how to see the passwords, before its last line with the address', async () => {
  const copy = new Copy();
  const {stdout} = await copy.start();
  const lines = stdout.trimEnd().split('\n');
  // Not the lines themselves: a failure could show a password.
  expect(/^Northgate Cover: http:\/\/localhost:\d+$/.test(lines.at(-1) ?? ''), 'the last line is the address').toBe(true);
  expect(lines.at(-2) === 'Log in as agent-a or agent-b. ./run.sh agents shows their passwords.', 'the line before it').toBe(true);
});

test('E18_AC4 the passwords are random and different in each copy, and after a reset', async () => {
  const [one, other] = [new Copy(), new Copy()];
  await one.start();
  await other.start();
  const all = [one, other].flatMap((copy) => copy.text().trim().split('\n').map((line) => line.replace(/^[^=]*=/, '')));
  // The database has two in each copy too.
  expect(all).toHaveLength(8);
  expect(new Set(all).size, 'different passwords').toBe(8);

  const before = Object.values(one.passwords());
  expect((await one.run('reset')).code).toBe(0);
  expect((await one.run('agents')).code, 'after a reset there are none').toBe(1);
  await one.start();
  expect(Object.values(one.passwords()).filter((password) => before.includes(password)).length, 'passwords from before the reset').toBe(0);
});

test('E18_AC4 another start keeps the passwords', async () => {
  const copy = new Copy();
  await copy.start();
  const text = copy.text();
  await copy.start();
  expect(copy.text() === text, 'the file is the same').toBe(true);
  await copy.expectAgents();
});

for (const [name, kept] of Object.entries({
  'from before this story': /^DB_/,
  'with only the first agent': /^(DB_|AGENT_A_)/,
  'with only the second agent': /^(DB_|AGENT_B_)/,
})) {
  test(`E18_AC4 a password file ${name} gets what is missing and nothing else changes`, async () => {
    const copy = new Copy();
    await copy.start();
    const old = copy.text().split('\n').filter((line) => kept.test(line)).map((line) => `${line}\n`).join('');
    writeFileSync(copy.file(), old);
    // Without both agents it shows none, also not the one that the file has. No failure here shows the output or the file.
    const none = await copy.run('agents');
    expect(none.code, 'exit code of ./run.sh agents without both agents').toBe(1);
    expect(none.stdout === '', 'nothing on the standard output').toBe(true);
    expect(none.output.includes('./run.sh'), 'the message names ./run.sh').toBe(true);
    const values = old.trimEnd().split('\n').map((line) => line.replace(/^[^=]*=/, ''));
    expect(values.filter((value) => none.output.includes(value)).length, 'passwords in the message').toBe(0);
    expect(copy.text() === old, 'agents leaves the file the same').toBe(true);

    await copy.start();
    const text = copy.text();
    expect(text.startsWith(old), 'the lines from before are the same').toBe(true);
    expect(text.trimEnd().split('\n').map((line) => line.replace(/=.*/, '')).sort())
      .toEqual(['AGENT_A_PASSWORD', 'AGENT_B_PASSWORD', 'DB_APP_PASSWORD', 'DB_PASSWORD']);
    expect(statSync(copy.file()).mode & 0o077, 'permissions of other users on the password file').toBe(0);
    await copy.expectAgents();
  });
}
