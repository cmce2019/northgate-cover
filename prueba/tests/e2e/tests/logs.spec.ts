import {expect, test} from '@playwright/test';
import {rmSync, symlinkSync} from 'node:fs';
import {dirname, join, resolve} from 'node:path';
import {execute, type Result} from './checkout';
import {LogsMachine, pod, type Pieces, type State} from './logs-machine';

/*
 * logs.sh with a false Docker and a false cluster (logs-machine.ts), so nothing starts. run.spec.ts runs it with the real application.
 */
const ROOT = resolve(__dirname, '../../../..');

let machine: LogsMachine;

test.beforeEach(() => {
  machine = new LogsMachine();
});

test.afterEach(() => machine.delete());

/** A line as the API writes it. */
const line = (message: string) => `{"@timestamp":"2026-12-28T10:00:00.000Z","log":{"level":"INFO"},"message":"${message}"}\n`;
const says = (message: string): {pieces: Pieces} => ({pieces: [[1, line(message)]]});
const textOf = ({pieces}: {pieces: Pieces}) => pieces.map(([, text]) => text).join('');
const errors = ({stdout, output}: Result) => output.slice(stdout.length);

/** Not JSON, and what a shell changes when it reads a text line by line or into a variable. */
const STRANGE: {pieces: Pieces} = {
  pieces: [
    [2, 'OpenJDK 64-Bit Server VM warning: on the error output\n'],
    [1, `${line('first')}\n  \tat com.northgate.Example(Example.java:1)  \n-n\n-e \\t \\\\ %s %d $HOME \`date\` * "one' \u001b[31mred\u001b[0m ñ €\n`],
    [2, 'java.lang.IllegalStateException: between two lines\n'],
    [1, `${line('x'.repeat(70_000))}${line('last')}\n\n`],
  ],
};

/** The complete logs, one after the other. Nobody says which one is first. */
function expectLogs(...logs: {pieces: Pieces}[]): void {
  const content = machine.content();
  const texts = logs.map(textOf);
  const inOrder = [...texts].sort((one, other) => content.indexOf(one) - content.indexOf(other)).join('');
  // Without the texts in the message, which can be long.
  expect(content.length, 'the length of the file').toBe(inOrder.length);
  expect(content === inOrder, `the file has exactly these logs, one after the other. It starts with ${content.slice(0, 200)}`).toBe(true);
}

/** Exit 0, the path and the number of instances. */
function expectSaid(result: Result, instances: number): void {
  expect(result.code, result.output).toBe(0);
  expect(result.stdout, 'the path of the file').toContain('logs/applog.txt');
  const numbers = result.stdout.replace(/\S*logs\/applog\.txt/g, '').match(/\b\d+\b/g) ?? [];
  expect(numbers, `the number of instances in: ${result.stdout}`).toContain(String(instances));
}

/** Only for the owner, also while the script still writes. */
function expectPrivate(): void {
  expect(machine.mode(), 'the mode of the file').toBe('600');
  const open = machine.calls().flatMap(({files}) => files).filter(({name, mode}) => !['applog.txt', 'notes.txt'].includes(name) && !mode.endsWith('00'));
  expect(open, 'unfinished files that others can read').toEqual([]);
}

test('S61_AC1 S61_AC4 it writes the output of both containers of the API, also of one that ended, for nobody else, and a second call replaces it', async () => {
  machine.leaveOlderFile();
  const ended = says('it ended');
  machine.set({docker: {containers: [machine.container('api-1', STRANGE), machine.container('api-2', ended, {status: 'exited'})]}});
  expectSaid(await machine.run(), 2);
  expectLogs(STRANGE, ended);
  expectPrivate();

  const [later, third, fourth] = [says('later'), says('third'), says('fourth')];
  machine.set({docker: {containers: [later, third, fourth].map((log, index) => machine.container(`new-${index}`, log))}});
  expectSaid(await machine.run(), 3);
  expectLogs(later, third, fourth);
  expectPrivate();
  expect(machine.names(), 'files in logs/').toEqual(['applog.txt', 'notes.txt']);
  machine.expectOnlyReads();
});

test('S61_AC1 it takes no container of another service, another folder, a single command or another slot', async () => {
  const ours = says('ours');
  const other = (name: string, values: Parameters<LogsMachine['container']>[2]) => machine.container(name, says(name), values);
  const containers = [
    other('database', {service: 'db'}), other('page', {service: 'web'}), other('demo data', {oneoff: 'True'}),
    // Another checkout, whose folder has this one as its start.
    other('checkout', {folder: `${machine.folder}-2`}),
    other('slot 1', {project: machine.project(1)}), other('slot 10', {project: machine.project(10)}), other('slot 100', {project: machine.project(100)}),
    other('verify', {project: machine.project(0, '-verify')}),
    machine.container('api-1', ours),
  ];
  machine.set({docker: {containers}});
  expectSaid(await machine.run(), 1);
  expectLogs(ours);
});

for (const {name, env, wanted} of [
  {name: 'HARNESS_SLOT', env: {HARNESS_SLOT: '10'}, wanted: 'slot 10'},
  {name: 'NORTHGATE_VERIFY', env: {NORTHGATE_VERIFY: '1'}, wanted: 'verify 0'},
  {name: 'both', env: {HARNESS_SLOT: '10', NORTHGATE_VERIFY: '1'}, wanted: 'verify 10'},
]) {
  test(`S61_AC1 with ${name} it takes the copy that run.sh starts with it, and no other`, async () => {
    const all = {
      'slot 0': machine.project(0), 'slot 1': machine.project(1), 'slot 10': machine.project(10),
      'verify 0': machine.project(0, '-verify'), 'verify 10': machine.project(10, '-verify'),
    };
    machine.set({docker: {containers: Object.entries(all).map(([copy, project]) => machine.container(copy, says(copy), {project}))}});
    expectSaid(await machine.run([], env), 1);
    expectLogs(says(wanted));
  });
}

test('S61_AC1 S61_AC2 it works in a folder with a space, called from another folder through a link', async () => {
  machine.delete();
  machine = new LogsMachine('two words');
  const [local, inCluster] = [says('local'), says('in the cluster')];
  machine.set({docker: {containers: [machine.container('api-1', local)]}, kubectl: {pods: [pod('api-a', inCluster)]}});
  const link = join(dirname(machine.folder), 'link');
  symlinkSync(machine.folder, link);
  const way = {script: join(link, 'logs.sh'), from: '/'};
  expectSaid(await machine.run([], {}, way), 1);
  expectLogs(local);
  expectSaid(await machine.run(['dev'], {}, way), 1);
  expectLogs(inCluster);
});

test('S61_AC1 S61_AC2 two very long logs arrive complete', async () => {
  test.setTimeout(60_000);
  // 12 MB each, more than one file of Docker.
  const long = (name: string) => ({pieces: [[1, Array.from({length: 60_000}, (_, index) => line(`${name} ${index} ${'.'.repeat(120)}`)).join('')]] as Pieces});
  const [one, other] = [long('one'), long('other')];
  machine.set({docker: {containers: [machine.container('api-1', one), machine.container('api-2', other)]}, kubectl: {pods: [pod('api-a', one), pod('api-b', other)]}});
  expectSaid(await machine.run(), 2);
  expectLogs(one, other);
  machine.set({kubectl: {pods: [pod('api-a', other), pod('api-b', one)]}});
  expectSaid(await machine.run(['dev']), 2);
  expectLogs(other, one);
});

test('S61_AC1 S61_AC2 a log that ends without the end of its line does not join the first line of the next one', async () => {
  const [one, other] = ['{"message":"one"}', '{"message":"other"}'];
  const [first, second] = [one, other].map((text): {pieces: Pieces} => ({pieces: [[1, text]]}));
  machine.set({
    docker: {containers: [machine.container('api-1', first), machine.container('api-2', second)]},
    kubectl: {pods: [pod('api-a', first), pod('api-b', second)]},
  });
  for (const args of [[], ['dev']]) {
    expectSaid(await machine.run(args), 2);
    expect([`${one}\n${other}`, `${other}\n${one}`], ['logs.sh', ...args].join(' ')).toContain(machine.content().replace(/\n$/, ''));
  }
});

test('S61_AC2 S61_AC4 dev writes the logs of every pod of the API, only with the access of development, and without Docker', async () => {
  machine.leaveOlderFile();
  // More than the 10 lines that kubectl gives for a selector.
  const many: {pieces: Pieces} = {pieces: [[1, Array.from({length: 40}, (_, index) => line(`line ${index}`)).join('')]]};
  const strange: {pieces: Pieces} = {pieces: [[1, textOf(STRANGE)]]};
  machine.set({kubectl: {pods: [
    pod('db-0', says('database'), {of: 'db'}), pod('api-a', many), pod('web-a', says('page'), {of: 'web'}), pod('api-b', strange),
  ]}});
  expectSaid(await machine.run(['dev']), 2);
  expectLogs(many, strange);
  expectPrivate();
  expect(machine.names(), 'files in logs/').toEqual(['applog.txt', 'notes.txt']);
  machine.expectOnlyReads();
});

test('S61_AC2 dev leaves out the pods whose container has not started, names them on the error output, and reads one that restarts', async () => {
  const [running, restarting] = [says('running'), says('the last try')];
  machine.set({kubectl: {pods: [
    pod('api-creating', says(''), {status: 'creating'}), pod('api-running', running),
    pod('api-unplaced', says(''), {status: 'unplaced'}), pod('api-restarting', restarting, {status: 'restarting'}),
  ]}});
  const result = await machine.run(['dev']);
  expectSaid(result, 2);
  expectLogs(running, restarting);
  for (const name of ['api-creating', 'api-unplaced']) {
    expect(errors(result).split('\n').filter((text) => text.includes(name)).length, `lines with ${name} in: ${errors(result)}`).toBeGreaterThan(0);
  }
  expect(errors(result), 'pods that were read').not.toMatch(/api-(?:running|restarting)/);
});

const REFUSED = 'The connection to the server was refused: the false cluster is off';
const ENDED = 'unexpected EOF while the log was read';
const START = {local: './run.sh', dev: 'extras/deploy/environment.sh create dev'};

/** Each of these ends with 1. `missing`: it names the command that starts it. `error`: it shows this text, and no command. */
const FAILURES: {when: string; args?: string[]; state: () => Partial<State>; before?: () => void; missing?: string; error?: string; says?: RegExp}[] = [
  {when: 'there is no container', state: () => ({docker: {containers: []}}), missing: START.local},
  {
    when: 'there are only containers of other copies', missing: START.local,
    state: () => ({docker: {containers: [machine.container('a', says('a'), {folder: '/another'}), machine.container('b', says('b'), {project: machine.project(7)})]}}),
  },
  {when: 'Docker does not answer', state: () => ({docker: {containers: [], down: 'error during connect: no answer'}}), error: 'error during connect: no answer'},
  {
    when: 'the list of the containers ends with an error after its first line', error: ENDED,
    state: () => ({docker: {containers: ['a', 'b'].map((name) => machine.container(name, says(name))), list: {only: 1, code: 125, error: ENDED}}}),
  },
  ...['first', 'last'].map((which) => ({
    when: `docker fails in the middle of the ${which} log`, error: ENDED,
    state: () => ({docker: {containers: ['first', 'last'].map((name) =>
      machine.container(name, {...says(name), ...(name === which ? {code: 3, error: ENDED} : {})}))}}),
  })),
  {when: 'there is no pod', args: ['dev'], state: () => ({kubectl: {pods: [pod('db-0', says('database'), {of: 'db'})]}}), missing: START.dev},
  {
    when: 'the access file is missing', args: ['dev'], state: () => ({kubectl: {pods: [pod('api-a', says('a'))]}}),
    before: () => rmSync(machine.access), missing: START.dev,
  },
  {
    when: 'no pod has started yet', args: ['dev'], says: /\bagain\b/i,
    state: () => ({kubectl: {pods: [pod('api-a', says(''), {status: 'creating'}), pod('api-b', says(''), {status: 'unplaced'})]}}),
  },
  {when: 'the cluster does not answer', args: ['dev'], state: () => ({kubectl: {pods: [], down: REFUSED}}), error: REFUSED},
  {
    when: 'the cluster takes the question and never answers', args: ['dev'], state: () => ({kubectl: {pods: [], hangs: true}}),
    error: 'context deadline exceeded',
  },
  ...['first', 'last'].map((which) => ({
    when: `kubectl fails in the middle of the ${which} log`, args: ['dev'], error: ENDED,
    state: () => ({kubectl: {pods: ['first', 'last'].map((name) => pod(name, {...says(name), ...(name === which ? {code: 3, error: ENDED} : {})}))}}),
  })),
];

for (const {when, args = [], state, before, missing, error, says: words} of FAILURES) {
  test(`S61_AC3 ${['logs.sh', ...args].join(' ')} ends with 1 and leaves the older file as it was, if ${when}`, async () => {
    before?.();
    machine.leaveOlderFile();
    machine.set(state());
    const result = await machine.run(args);
    expect(result.code, result.output).toBe(1);
    machine.expectOlderFile();
    machine.expectOnlyReads();
    expect(result.output, 'the log of another cluster').not.toContain('LINE OF ANOTHER CLUSTER');
    if (missing) {
      expect(errors(result), 'the command that starts it').toContain(missing);
    }
    if (error) {
      expect(errors(result), 'the error of the program').toContain(error);
      expect(result.output, 'a command that does not help here').not.toMatch(/run\.sh|environment\.sh/);
    }
    if (words) {
      expect(errors(result)).toMatch(words);
    }
  });
}

test('S61_AC3 a failure without an older file leaves no file, and the next call that works makes one', async () => {
  const good = says('good');
  machine.set({docker: {containers: [machine.container('api-1', good), machine.container('api-2', {...good, code: 1, error: ENDED})]}});
  expect((await machine.run()).code).toBe(1);
  expect(machine.names(), 'files in logs/').toEqual([]);
  machine.set({docker: {containers: [machine.container('api-1', good)]}});
  expectSaid(await machine.run(), 1);
  expectLogs(good);
  expect(machine.names()).toEqual(['applog.txt']);
});

test('S61_AC3 any other argument shows the usage, ends with 2, and asks nobody', async () => {
  machine.leaveOlderFile();
  machine.set({docker: {containers: [machine.container('api-1', says('local'))]}, kubectl: {pods: [pod('api-a', says('in the cluster'))]}});
  for (const args of [['prod'], ['DEV'], ['--help'], [''], ['dev', 'dev'], ['dev', '']]) {
    const result = await machine.run(args);
    expect(result.code, `${JSON.stringify(args)}: ${result.output}`).toBe(2);
    expect(result.output.split('\n'), JSON.stringify(args)).toContain('Usage: ./logs.sh [dev]');
  }
  expect(machine.calls(), 'calls of docker and kubectl').toEqual([]);
  machine.expectOlderFile();
  // The one that is right does ask.
  expect((await machine.run(['dev'])).code).toBe(0);
  expect(machine.calls().length).toBeGreaterThan(0);
});

for (const args of [[], ['dev']]) {
  test(`S61_AC3 Ctrl-C while ${['logs.sh', ...args].join(' ')} reads a log leaves the older file as it was, and no other`, async () => {
    machine.leaveOlderFile();
    const [read, hanging] = [says('read'), {...says('it hangs'), hangs: true}];
    machine.set({
      docker: {containers: [machine.container('api-1', read), machine.container('api-2', hanging)]},
      kubectl: {pods: [pod('api-a', read), pod('api-b', hanging)]},
    });
    const running = machine.start(args);
    const logs = () => machine.calls().filter((call) => call.args.includes('logs')).length;
    try {
      // The second one hangs, so the first one has been read.
      await expect.poll(logs, {timeout: 15_000}).toBe(2);
      // Only now is it certain that there was a file to remove.
      expect(machine.names().length, 'files in logs/ while it reads').toBe(3);
    } finally {
      running.interrupt();
    }
    expect((await running.ended).code).not.toBe(0);
    machine.expectOlderFile();
  });
}

test('S61_AC4 Git ignores logs/, and not logs.sh', async () => {
  const environment = Object.fromEntries(Object.entries(process.env).filter(([name]) => !name.startsWith('GIT_')));
  const ignored = async (file: string) =>
    (await execute('git', ['check-ignore', '--quiet', '--no-index', file], {cwd: ROOT, env: environment})).code;
  expect(await ignored('logs/applog.txt'), 'logs/applog.txt').toBe(0);
  expect(await ignored('logs/applog.txt.a1B2c3'), 'an unfinished file').toBe(0);
  expect(await ignored('logs.sh'), 'logs.sh').toBe(1);
});
