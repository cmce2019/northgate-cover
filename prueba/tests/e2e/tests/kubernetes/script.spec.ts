import {existsSync, readFileSync, rmSync, statSync, writeFileSync} from 'node:fs';
import {createServer, type Server, type Socket} from 'node:net';
import {join} from 'node:path';
import {expect, test} from '@playwright/test';
import {FalseMachine, kill, NAME, PROGRAMS, type Ended, type Node, type Release, type Removal} from './false-machine';
import {freePort, WebServer} from './other-program';

/*
 * deploy/cluster.sh with false programs: see false-machine.ts. Each test has its own copy of the checkout and its own port, so
 * they can run at the same time. Many run `create` to its end, which needs about 4 s here, and the ones about the lock need the 10 s that
 * it waits. A `sleep` of the script is short, and its SECONDS and the false Docker go on as if it was not: see false-clock.sh.
 * The time is for three of them on a machine that is busy with other checks.
 */
test.describe.configure({mode: 'parallel', timeout: 120_000});

const [OURS, OTHER] = ['a1'.repeat(32), 'b2'.repeat(32)];
/** The random text of one `kind create cluster`, in the file and in the node. */
const [TRY, OTHER_TRY] = ['d4'.repeat(24), 'e5'.repeat(24)];
const IMAGE = 'northgate-api:of-an-earlier-commit';
const NOTHING_CHANGED = 'Nothing was changed.';
const LAST_LINE = `create did not finish. Correct the reason above and run it again: it goes on and keeps the data. If it fails again in the same way: \
deploy/cluster.sh delete ${NAME}, and then create. That deletes the data.`;
const LAST_LINE_OF_DELETE = `delete did not finish. Correct the reason above and run it again: deploy/cluster.sh delete ${NAME}`;
const NODE = `${NAME}-control-plane`;
const WAITS = `Docker may still be removing the old cluster ${NAME}. Waiting, at most 60 s.`;
const USAGE = 'Usage: deploy/cluster.sh create|delete <name>';
const PASSWORDS = 'secret/northgate-passwords';
const MIB = 1024 ** 2;

let machine: FalseMachine;
test.beforeEach(async () => { machine = await FalseMachine.start(); });
test.afterEach(() => machine.delete());

const lastLine = (text: string): string | undefined => text.trimEnd().split('\n').at(-1);
const address = (): string => `Northgate Cover: http://localhost:${machine.port}`;
const node = (changed: Partial<Node> = {}): Node =>
  ({id: OURS, mark: machine.mark, isRunning: true, isPublished: true, port: machine.port, ...changed});

const mountOf = (text: string): string => `/northgate-try-${text}`;
const linesOf = (text: string, line: string): number => text.split('\n').filter((one) => one === line).length;

/** The file says that a `kind create cluster` began and did not end, and names the node that it made. */
function expectUnfinished(file: string | null | undefined, made: Node | null): void {
  expect(file).toMatch(/^unfinished [0-9a-f]{16,}$/);
  expect(made?.try, 'the node has the try of the file').toBe(mountOf(file!.split(' ')[1]));
}

/** A cluster of this checkout that works and has data. */
function withData(changed: Partial<Node> = {}): void {
  machine.node = node(changed);
  machine.remember(OURS);
  machine.cluster = {
    objects: {[PASSWORDS]: 'of the first create', 'configmap/northgate-address': 'of the first create'},
    releases: [release('ngf.v1', {owner: 'helm', status: 'deployed', version: '1'})],
  };
}
const release = (name: string, labels: Record<string, string>, namespace = 'nginx-gateway'): Release => ({namespace, name: `sh.helm.release.v1.${name}`, labels});

function expectWorked(ended: Ended): void {
  expect(ended.code, ended.output).toBe(0);
  expect(lastLine(ended.stdout)).toBe(address());
  expect(ended.output).not.toContain('did not finish');
}

/** A command that one of the checks at the start refuses. */
function expectRefused(ended: Ended & {id: string}, before: Record<string, string>): void {
  expect(ended.code, ended.output).not.toBe(0);
  expect(ended.output).toContain(NOTHING_CHANGED);
  expect(ended.output, 'the line of a create that has begun').not.toContain('did not finish');
  expect(machine.changes(ended.id)).toEqual([]);
  expect(machine.files()).toEqual(before);
}

for (const [command, missing] of [
  ['create', ['kind']], ['create', ['kubectl']], ['create', ['helm']], ['create', ['kind', 'kubectl', 'helm']], ['create', ['perl']], ['delete', ['perl', 'git']],
] as const) {
  test(`E06_AC7 without ${missing.join(', ')} ${command} changes nothing and names what is missing`, async () => {
    machine.install(...PROGRAMS);
    missing.forEach((program) => machine.uninstall(program));
    const before = machine.files();
    const result = await machine.run(command);
    for (const program of missing) {
      // The word, and not only a part of the name of a file such as kind-northgate.
      expect(result.output).toMatch(new RegExp(`(^|[\\s'"\`:,(])${program}([\\s'"\`:,.)]|$)`, 'm'));
    }
    // Not the message of Bash, which names one program after the first steps were done.
    expect(result.output).not.toMatch(/command not found/);
    expectRefused(result, before);
  });
}

for (const command of ['create', 'delete']) {
  for (const [name, remembered] of [
    ['when this checkout never created one', undefined],
    ['when this checkout created one before, with another ID', OURS],
    ['when a create of this checkout was killed and left an empty file', ''],
    // As after somebody copied the files of the other checkout. Only the node says whose it is.
    ['also with the ID of that cluster in our file', OTHER],
    ['also with the try of that cluster in our file', `unfinished ${TRY}`],
  ] as const) {
    test(`E06_AC7 ${command} does not touch a cluster of another checkout, ${name}`, async () => {
      machine.install(...PROGRAMS);
      if (remembered !== undefined) {
        machine.remember(remembered);
      }
      const before = machine.files();
      for (const mark of [`/northgate-checkout-${'c'.repeat(40)}`, undefined]) {
        machine.node = node({id: OTHER, mark, try: mountOf(TRY)});
        const result = await machine.run(command);
        expect(result.output).toContain(NAME);
        expect(machine.calls(result.id).length, 'it asked which cluster runs').toBeGreaterThan(0);
        expectRefused(result, before);
      }
    });
  }
}

// Without this one, a script that refuses every cluster would pass the tests above.
for (const [criterion, name, remembered] of [
  ['E06_AC7', '', OURS],
  ['E06_AC8', ', also when .local/ is gone', undefined],
  ['E06_AC8', ', also when its create did not end', ''],
  ['E06_AC8', ', also when its create did not end and wrote its try', `unfinished ${TRY}`],
] as const) {
  test(`${criterion} delete deletes the cluster that this checkout created, and does not use ~/.kube/config${name}`, async () => {
    machine.install(...PROGRAMS);
    machine.node = node({try: mountOf(TRY)});
    machine.images = [IMAGE];
    if (remembered !== undefined) {
      machine.remember(remembered);
    }
    const result = await machine.run('delete');
    expect(result.code, result.output).toBe(0);
    const deleted = machine.calls().filter(({program, args}) => program === 'kind' && args.includes('delete'));
    expect(deleted.length, machine.changes().join('\n')).toBe(1);
    const {args, access, id} = deleted[0];
    // The next command waits if this one is stopped here.
    expect(id, 'the file when kind deletes').toBe([remembered, 'deleting'].filter(Boolean).join('\n'));
    expect(args.join(' ')).toMatch(new RegExp(`(--name|-n)[ =]${NAME}( |$)`));
    // kind removes the cluster from a file with accesses, which is ~/.kube/config if nobody says another one.
    expect(`${args.join(' ')} KUBECONFIG=${access}`).toContain(machine.local('kubeconfig'));
    expectNothingLeft();
    expect(machine.leftHomeAlone()).toBe(true);
  });
}

function expectNothingLeft(): void {
  const files = (['id', 'kubeconfig'] as const).filter((file) => existsSync(machine.local(file)));
  expect({node: machine.node, images: machine.images, files}).toEqual({node: null, images: [], files: []});
}

test('E06_AC1 delete exits 0 when there is no cluster', async () => {
  machine.install(...PROGRAMS);
  const result = await machine.run('delete');
  expect(result.code, result.output).toBe(0);
  expect(machine.calls().filter(({program, args}) => program === 'docker' && args.includes('rm') && !args.includes('image'))).toEqual([]);
  expect(machine.leftHomeAlone()).toBe(true);
});

test('E06_AC1 delete of a cluster that is gone needs only Docker, and removes our images and files', async () => {
  machine.install('docker');
  machine.remember(OURS);
  machine.images = [IMAGE];
  const result = await machine.run('delete');
  expect(result.code, result.output).toBe(0);
  expectNothingLeft();
});

test('E06_AC7 create leaves a trace before kind starts, and the complete ID as soon as the cluster answers', async () => {
  machine.install(...PROGRAMS);
  machine.publish();
  expectWorked(await machine.run('create'));
  const idAt = (what: string, isIt: (line: string) => boolean): string | null => {
    const call = machine.calls().find(({program, args}) => isIt(`${program} ${args.join(' ')}`));
    expect(call, what).toBeDefined();
    return call!.id;
  };
  expectUnfinished(idAt('kind create cluster', (line) => line.startsWith('kind create cluster')), machine.node);
  expectUnfinished(idAt('the question whether the cluster answers', (line) => line.includes('/readyz')), machine.node);
  expect(idAt('helm upgrade', (line) => /^helm .*\bupgrade\b/.test(line))).toBe(machine.node!.id);
  expect(machine.idFile).toBe(machine.node!.id);
  expect(machine.node!.mark, 'the mark of this checkout').toBe(machine.mark);
});

const KIND_CREATE = /^kind create cluster/;

test('E06_AC7 create leaves no trace when kind fails and no node is there', async () => {
  machine.install(...PROGRAMS);
  const result = await machine.run('create', {fault: {at: KIND_CREATE, does: 'fail', when: 'before'}});
  expect(result.code, result.output).not.toBe(0);
  expect(machine.calls().find(({program, args}) => program === 'kind' && args[0] === 'create')?.id).toMatch(/^unfinished [0-9a-f]{16,}$/);
  expect(machine.idFile).toBeUndefined();
  expect(lastLine(result.errors)).toBe(LAST_LINE);
});

for (const [name, signal] of [['failed', undefined], ['got Ctrl-C', 'SIGINT'], ['lost its terminal', 'SIGHUP'], ['was ended', 'SIGTERM'], ['was killed', 'SIGKILL']] as const) {
  test(`E06_AC8 when kind ${name} and left its node, create starts from nothing and finishes`, async () => {
    machine.install(...PROGRAMS);
    machine.publish();
    const stopped = signal ? await machine.interrupt('create', KIND_CREATE, signal)
      : await machine.run('create', {fault: {at: KIND_CREATE, does: 'fail', when: 'after'}});
    expect(stopped.code, stopped.output).not.toBe(0);
    const left = machine.node;
    expect(left, 'the node that kind left').not.toBeNull();
    // `stop` of harness.json deletes the cluster of a story only if this file is there.
    const file = machine.idFile;
    expectUnfinished(file, left);
    // A closed terminal shows nothing, and a kill -9 leaves no time to say something.
    if (signal !== 'SIGHUP' && signal !== 'SIGKILL') {
      expect(lastLine(stopped.errors)).toBe(LAST_LINE);
    }

    // The new cluster gets the port of the node that was left, and not the one of the slot.
    const again = await machine.run('create', {slot: '4321'});
    expectWorked(again);
    expect(again.stdout.split('\n')).toContain(
      `An earlier create was stopped before the cluster ${NAME} was complete. It has no data, so it is deleted and created again.`);
    expect(machine.clusterChanges(again.id)).toEqual(['kind delete', 'kind create']);
    expect(machine.calls(again.id).find(({program, args}) => program === 'kind' && args[0] === 'delete')!.id).toBe(`${file}\ndeleting`);
    expect(machine.node!.id).not.toBe(left!.id);
    expect(machine.node!.try, 'each try has its own text').not.toBe(left!.try);
    expect(machine.idFile).toBe(machine.node!.id);
  });
}

test('E06_AC8 the trace stays when kind fails and Docker does not answer', async () => {
  machine.install(...PROGRAMS);
  const run = machine.start('create', {fault: {at: KIND_CREATE, does: 'hold', when: 'after'}});
  await machine.held(run);
  // kind ends with an error because Docker stopped, and nobody can ask if its node is there.
  machine.isDockerGone = true;
  process.kill(Number(readFileSync(join(machine.state, `held-${run.id}.txt`), 'utf8')), 'SIGKILL');
  const result = await run.ended;
  expect(result.code, result.output).not.toBe(0);
  expectUnfinished(machine.idFile, machine.node);
  expect(lastLine(result.errors)).toBe(LAST_LINE);
});

// The data is in the node, so a node with data must be the same one at the end.
for (const [step, at, signal, isRemembered] of [
  ['helm changes the gateway', /^helm .*\bupgrade\b/, 'SIGHUP', true],
  ['the images are built', /^docker (buildx )?build\b/, 'SIGINT', false],
  ['the images go into the node', /^kind load\b/, 'SIGKILL', true],
  ['the database starts', /^kubectl .*statefulset\/db\b/, 'SIGTERM', false],
  ['the migrations run', /^kubectl .*\bget job\b/, 'SIGINT', true],
  ['the application starts', /^kubectl .*\brollout\b.*deployment\/api\b/, 'SIGKILL', false],
] as const) {
  test(`E06_AC8 create never deletes a cluster with data${isRemembered ? '' : ' whose .local/ is gone'}, and finishes after an error and ${signal} while ${step}`, async () => {
    machine.install(...PROGRAMS);
    machine.publish();
    withData();
    if (!isRemembered) {
      rmSync(join(machine.checkout.path, '.local'), {recursive: true});
    }
    const passwords = machine.cluster.objects[PASSWORDS];
    const failed = await machine.run('create', {fault: {at, does: 'fail', when: 'before'}});
    expect(failed.code, failed.output).not.toBe(0);
    expect(lastLine(failed.errors)).toBe(LAST_LINE);
    const stopped = await machine.interrupt('create', at, signal);
    expect(stopped.code, stopped.output).not.toBe(0);
    if (signal !== 'SIGHUP' && signal !== 'SIGKILL') {
      expect(lastLine(stopped.errors)).toBe(LAST_LINE);
    }
    expectWorked(await machine.run('create'));
    expect(machine.changes().filter((call) => /^kind (delete|create)/.test(call))).toEqual([]);
    expect(machine.node!.id).toBe(OURS);
    expect(machine.cluster.objects[PASSWORDS] === passwords, 'the passwords of the first create').toBe(true);
    expect(machine.idFile).toBe(OURS);
  });
}

test('E06_AC8 create keeps the passwords of a first create that was killed just after it made them', async () => {
  machine.install(...PROGRAMS);
  machine.publish();
  await machine.interrupt('create', /<Secret>/, 'SIGKILL');
  const [passwords, id] = [machine.cluster.objects[PASSWORDS], machine.node!.id];
  expect(passwords).toBeDefined();
  expectWorked(await machine.run('create'));
  expect(machine.cluster.objects[PASSWORDS] === passwords, 'the same passwords').toBe(true);
  expect(machine.node!.id).toBe(id);
});

test('E06_AC8 create ends with an error when Docker stops while helm works, and finishes when Docker is back', async () => {
  machine.install(...PROGRAMS);
  machine.publish();
  withData();
  const run = machine.start('create', {fault: {at: /^helm .*\bupgrade\b/, does: 'hold', when: 'after'}});
  await machine.held(run);
  machine.isDockerGone = true;
  machine.letGoOn(run);
  const stopped = await run.ended;
  expect(stopped.code, stopped.output).not.toBe(0);
  expect(lastLine(stopped.errors)).toBe(LAST_LINE);
  machine.isDockerGone = false;
  machine.node = node({isRunning: false, isPublished: false});
  const again = await machine.run('create');
  expectWorked(again);
  expect(machine.clusterChanges(again.id)).toEqual(['docker restart']);
  expect(machine.node.id).toBe(OURS);
});

for (const isRemembered of [true, false]) {
  test(`E06_AC8 create starts a stopped node again and keeps it${isRemembered ? '' : ', also when .local/ is gone'}, with an access file that nobody else can read`, async () => {
    machine.install(...PROGRAMS);
    machine.publish();
    withData({isRunning: false, isPublished: false});
    if (!isRemembered) {
      rmSync(join(machine.checkout.path, '.local'), {recursive: true});
    }
    // The port of the cluster and not the one of the slot.
    const result = await machine.run('create', {slot: '4321'});
    expectWorked(result);
    expect(machine.clusterChanges(result.id)).toEqual(['docker restart']);
    expect(machine.node!.id).toBe(OURS);
    expect(machine.idFile).toBe(OURS);
    expect(statSync(machine.local('kubeconfig')).mode & 0o777).toBe(0o600);
    expect(machine.leftHomeAlone()).toBe(true);
    expect(result.output, 'no command was stopped').not.toContain(WAITS);
  });
}

/** A program that is not a web server: it ends each connection without a word, or keeps it open and never says one. */
async function silentProgram(host: string, port: number, keepsOpen = false): Promise<{stop: () => Promise<void>}> {
  const open = new Set<Socket>();
  const server: Server = createServer((socket) => {
    open.add(socket);
    socket.on('error', () => undefined);
    if (!keepsOpen) {
      socket.destroy();
    }
  });
  await new Promise<void>((done, fail) => {
    server.on('error', fail);
    server.listen({host, port, ipv6Only: true}, done);
  });
  return {stop: () => new Promise((done) => {
    server.close(() => done());
    open.forEach((socket) => socket.destroy());
  })};
}

for (const [taken, start] of [
  ['another program has it at 127.0.0.1', (port: number) => silentProgram('127.0.0.1', port)],
  ['another program has it at ::1', (port: number) => WebServer.start('::1', port)],
  ['a program at 127.0.0.1 accepts the connection and never answers', (port: number) => silentProgram('127.0.0.1', port, true)],
] as const) {
  for (const isThere of [false, true]) {
    test(`E06_AC8 create changes nothing and names the port when ${taken} and ${isThere ? 'the node is stopped' : 'there is no cluster'}`, async () => {
      machine.install(...PROGRAMS);
      if (isThere) {
        withData({isRunning: false, isPublished: false});
      }
      const [before, nodeBefore] = [machine.files(), machine.node];
      const other = await start(machine.port);
      try {
        // A node keeps its port, whatever the slot is now.
        const result = await machine.run('create', isThere ? {slot: '4321'} : {});
        expect(result.output).toContain(String(machine.port));
        // By itself: it asks for at most 5 s, and the test would stop it after 80.
        expect(result.seconds).toBeLessThan(40);
        expectRefused(result, before);
        expect(machine.node).toEqual(nodeBefore);
      } finally {
        await other.stop();
      }
      machine.publish();
      const again = await machine.run('create');
      expectWorked(again);
      expect(machine.clusterChanges(again.id)).toEqual([isThere ? 'docker restart' : 'kind create']);
    });
  }
}

test('E06_AC8 create goes on with a node that runs and answers at its port, and does not start it again', async () => {
  machine.install(...PROGRAMS);
  machine.publish();
  withData();
  const result = await machine.run('create');
  expectWorked(result);
  expect(machine.clusterChanges(result.id)).toEqual([]);
});

test('E06_AC8 create asks its own port and not the proxy of the person', async () => {
  machine.install(...PROGRAMS);
  // Nothing answers at the proxy. Through it, a taken port looks free, and an application that works looks stopped.
  const proxy = `http://127.0.0.1:${await freePort()}`;
  const before = machine.files();
  const other = await WebServer.start('127.0.0.1', machine.port);
  try {
    const result = await machine.run('create', {proxy});
    expect(result.output).toContain(String(machine.port));
    expectRefused(result, before);
  } finally {
    await other.stop();
  }
  machine.publish();
  expectWorked(await machine.run('create', {proxy}));
});

test('E06_AC8 create never prints the address of another program that answers 200, and works when that one is gone', async () => {
  machine.install(...PROGRAMS);
  machine.publish();
  // The other program had the port when the node started, so Docker does not listen there, and nobody is told.
  withData({isPublished: false});
  const other = await WebServer.start('127.0.0.1', machine.port);
  try {
    const result = await machine.run('create');
    expect(result.code, result.output).not.toBe(0);
    expect(result.stdout).not.toContain('Northgate Cover:');
    expect(result.errors).toContain(String(machine.port));
    expect(lastLine(result.errors)).toBe(LAST_LINE);
    // It fails at once after ten answers, and does not wait for the 60 s that a slow gateway may need.
    expect(result.seconds).toBeLessThan(55);
  } finally {
    await other.stop();
  }
  // The node runs and its port is closed: it has to start again to get it.
  const again = await machine.run('create');
  expectWorked(again);
  expect(machine.clusterChanges(again.id)).toEqual(['docker restart']);
  expect(machine.node!.id).toBe(OURS);
});

for (const [working, at] of [['create', KIND_CREATE], ['delete', /^kind delete cluster/]] as const) {
  test(`E06_AC8 while ${working} runs, another create and delete are refused within 15 s and change nothing`, async () => {
    machine.install(...PROGRAMS);
    machine.publish();
    if (working === 'delete') {
      withData();
    }
    const first = machine.start(working, {fault: {at, does: 'hold', when: 'before'}});
    await machine.held(first);
    const before = machine.files();
    for (const refused of await Promise.all([machine.run('create'), machine.run('delete')])) {
      expect(refused.seconds).toBeLessThan(15);
      expectRefused(refused, before);
    }
    expect(first.hasEnded(), 'the first one goes on').toBe(false);
    machine.letGoOn(first);
    const ended = await first.ended;
    expect(ended.code, ended.output).toBe(0);
    expect(machine.node === null).toBe(working === 'delete');
  });
}

test('E06_AC8 a delete waits for the programs of a create that is being killed, and then deletes everything', async () => {
  machine.install(...PROGRAMS);
  const first = machine.start('create', {fault: {at: KIND_CREATE, does: 'hold', when: 'after'}});
  await machine.held(first);
  const second = machine.start('delete');
  // It waits 10 s for the first one, so after 3 s it cannot have ended.
  await new Promise((done) => setTimeout(done, 3000));
  expect(second.hasEnded(), second.hasEnded() ? (await second.ended).output : '').toBe(false);
  kill(first, 'SIGKILL');
  const ended = await second.ended;
  expect(ended.code, ended.output).toBe(0);
  expectNothingLeft();
});

test('E06_AC8 after a kill of only the script, create is refused while its kind goes on, and works when that has ended', async () => {
  machine.install(...PROGRAMS);
  machine.publish();
  const first = machine.start('create', {fault: {at: KIND_CREATE, does: 'hold', when: 'after'}});
  await machine.held(first);
  const exited = new Promise((done) => first.child.once('exit', done));
  process.kill(first.child.pid!, 'SIGKILL');
  await exited;
  expect(first.hasEnded(), 'its kind goes on').toBe(false);
  const before = machine.files();
  expectRefused(await machine.run('create'), before);
  machine.letGoOn(first);
  await first.ended;
  expectWorked(await machine.run('create'));
  expect(machine.idFile).toBe(machine.node!.id);
});

for (const status of ['pending-install', 'pending-upgrade', 'pending-rollback']) {
  test(`E06_AC8 create deletes what a helm left in ${status}, and no other Secret`, async () => {
    machine.install(...PROGRAMS);
    machine.publish();
    withData();
    const others = [
      ...status === 'pending-install' ? [] : [release('ngf.v1', {owner: 'helm', status: 'superseded', version: '1'}), release('ngf.v2', {owner: 'helm', status: 'deployed', version: '2'})],
      release('ngf.v3', {owner: 'helm', status: 'failed', version: '3'}),
      release('of-somebody-else', {status, version: '1'}),
      release('ngf.v9', {owner: 'helm', status, version: '9'}, 'another-namespace'),
    ];
    for (const time of ['first', 'second']) {
      const unfinished = release(`ngf.v2${time}`, {owner: 'helm', status, version: '20'});
      machine.cluster = {...machine.cluster, releases: [...others, unfinished]};
      expectWorked(await machine.run('create'));
      const {releases} = machine.cluster;
      expect(releases.filter(({name}) => name === unfinished.name), `the unfinished one, the ${time} time`).toEqual([]);
      // Also the one that helm has just written.
      expect(releases).toHaveLength(others.length + 1);
      expect(releases).toEqual(expect.arrayContaining(others));
    }
  });
}

for (const [memory, isEnough] of [[2000 * MIB, false], [2500 * MIB - 1, false], [2500 * MIB, true], [2600 * MIB, true]] as const) {
  test(`E06_AC8 a first create ${isEnough ? 'starts' : 'changes nothing and says so'} with ${memory} bytes of memory in Docker`, async () => {
    machine.install(...PROGRAMS);
    machine.memory = memory;
    const before = machine.files();
    // The rest of create is not the subject here.
    const result = await machine.run('create', {fault: {at: KIND_CREATE, does: 'fail', when: 'before'}});
    if (isEnough) {
      expect(machine.clusterChanges(result.id)).toEqual(['kind create']);
    } else {
      expect(result.output).toMatch(/memory/i);
      expect(result.output).toMatch(/2[,.]?500/);
      expectRefused(result, before);
    }
  });
}

test('E06_AC8 a create with a cluster does not ask for more memory', async () => {
  machine.install(...PROGRAMS);
  machine.publish();
  machine.memory = 2000 * MIB;
  withData();
  expectWorked(await machine.run('create'));
});

for (const command of ['create', 'delete']) {
  test(`E06_AC8 ${command} changes nothing and names Docker when Docker does not answer`, async () => {
    machine.install(...PROGRAMS);
    withData();
    machine.isDockerGone = true;
    const before = machine.files();
    const result = await machine.run(command);
    // Not "there is no cluster": the files would be deleted, or a second cluster created.
    expect(result.code, result.output).toBe(1);
    expect(result.errors, 'the error of Docker').toContain('Cannot connect to the Docker daemon');
    expect(lastLine(result.errors)).toBe('Docker does not answer. Start it, or correct DOCKER_HOST, and run the command again. Nothing was changed.');
    expectRefused(result, before);
  });
}

// The last port is 65535. The longest one is too large for the numbers of Bash.
for (const slot of ['abc', '-1', '1.5', '37456', '99999999999999999999']) {
  test(`E06_AC8 create says how it is used when HARNESS_SLOT is ${slot}, and changes nothing`, async () => {
    machine.install(...PROGRAMS);
    const before = machine.files();
    const result = await machine.run('create', {slot});
    expect(result.code, result.output).toBe(2);
    expect(result.errors.trimEnd().split('\n')).toEqual([USAGE, 'HARNESS_SLOT has to be a number from 0 to 37455. Nothing was changed.']);
    expectRefused(result, before);
  });
}

test('E06_AC8 a HARNESS_SLOT that starts with 0 is a decimal number, an empty one is accepted, and delete does not read it', async () => {
  machine.install(...PROGRAMS);
  machine.publish();
  expectWorked(await machine.run('create', {slot: `0${machine.port - 28080}`}));
  // The cluster keeps its port.
  expectWorked(await machine.run('create', {slot: ''}));
  const deleted = await machine.run('delete', {slot: 'abc'});
  expect(deleted.code, deleted.output).toBe(0);
  expectNothingLeft();
});

test('E06_AC8 a command that does not exist changes nothing and says how the script is used', async () => {
  machine.install(...PROGRAMS);
  withData();
  const before = machine.files();
  const result = await machine.run('remove');
  expect(result.code, result.output).toBe(2);
  expect(result.errors.trimEnd().split(/\s*\n/)).toEqual([USAGE, NOTHING_CHANGED]);
  expectRefused(result, before);
});

test('E06_AC8 a delete that fails says what to do next, and the same command finishes', async () => {
  machine.install(...PROGRAMS);
  withData();
  const failed = await machine.run('delete', {fault: {at: /^kind delete cluster/, does: 'fail', when: 'before'}});
  expect(failed.code, failed.output).not.toBe(0);
  expect(lastLine(failed.errors)).toBe(LAST_LINE_OF_DELETE);
  const again = await machine.run('delete');
  expect(again.code, again.output).toBe(0);
  expect(again.output).not.toContain('did not finish');
  expectNothingLeft();
});

for (const [name, when, isNodeGone] of [['before it deleted the node', 'before', false], ['when the node was gone', 'after', true]] as const) {
  for (const [second, signal] of [['delete', 'SIGINT'], ['create', 'SIGKILL']] as const) {
    test(`E06_AC8 ${second} finishes after a delete that was stopped ${name}`, async () => {
      machine.install(...PROGRAMS);
      machine.publish();
      withData();
      machine.images = [IMAGE];
      const stopped = await machine.interrupt('delete', /^kind delete cluster/, signal, when);
      expect(stopped.code, stopped.output).not.toBe(0);
      expect(machine.node === null).toBe(isNodeGone);
      expect(machine.idFile).toBe(`${OURS}\ndeleting`);
      // A kill -9 leaves no time to say something.
      if (signal !== 'SIGKILL') {
        expect(lastLine(stopped.errors)).toBe(LAST_LINE_OF_DELETE);
      }
      const result = await machine.run(second);
      if (second === 'delete') {
        expect(result.code, result.output).toBe(0);
        expectNothingLeft();
        return;
      }
      expectWorked(result);
      expect(machine.clusterChanges(result.id)).toEqual(isNodeGone ? ['kind create'] : []);
      expect(machine.node!.id === OURS).toBe(!isNodeGone);
      expect(machine.idFile).toBe(machine.node!.id);
    });
  }
}

/** The file and the node of a `delete` that was killed while Docker removed the node, or of a `create` whose kind did that. */
async function stopWhileDockerRemoves(command: string, removal: Removal): Promise<Node> {
  machine.modes = {removal, createRemovesItsNode: command === 'create'};
  if (command === 'delete') {
    withData();
  }
  machine.images = [IMAGE];
  await machine.interrupt(command, command === 'delete' ? /^kind delete cluster/ : KIND_CREATE, command === 'delete' ? 'SIGKILL' : 'SIGINT');
  const left = machine.node;
  expect(left, 'Docker still shows the node').not.toBeNull();
  if (command === 'create') {
    expectUnfinished(machine.idFile, left);
  }
  machine.modes = {};
  return left!;
}

for (const [stopped, what, removal] of [
  ['delete', 'was killed while Docker removed the node', {running: 4, removing: 2, dead: 2, name: 0}],
  ['delete', 'was killed while Docker stopped its programs for 12 s', {running: 12, removing: 1, dead: 1, name: 0}],
  ['create', 'was stopped while its kind removed the node', {running: 4, removing: 2, dead: 2, name: 0}],
] as const) {
  for (const second of ['delete', 'create']) {
    test(`E06_AC8 ${second} at once after a ${stopped} that ${what} waits and finishes the first time`, async () => {
      machine.install(...PROGRAMS);
      machine.publish();
      const left = await stopWhileDockerRemoves(stopped, removal);
      const result = await machine.run(second);
      expect(linesOf(result.stdout, WAITS), result.output).toBe(1);
      if (second === 'delete') {
        expect(result.code, result.output).toBe(0);
        expectNothingLeft();
        return;
      }
      expectWorked(result);
      expect(machine.clusterChanges(result.id)).toEqual(['kind create']);
      expect(machine.node!.id).not.toBe(left.id);
      expect(machine.idFile).toBe(machine.node!.id);
    });
  }
}

for (const leavesLock of [false, true]) {
  test(`E06_AC8 create tries kind again while Docker does not give the name of the removed node free${leavesLock ? ', also when that kind left its lock file' : ''}`, async () => {
    machine.install(...PROGRAMS);
    machine.publish();
    await stopWhileDockerRemoves('delete', {running: 1, removing: 1, dead: 1, name: 7});
    machine.modes = {leavesLock};
    const result = await machine.run('create');
    expectWorked(result);
    const tries = machine.clusterChanges(result.id);
    expect(tries.length, 'the first one failed').toBeGreaterThan(1);
    expect(new Set(tries)).toEqual(new Set(['kind create']));
    expect(machine.idFile).toBe(machine.node!.id);
  });
}

test('E06_AC8 create ends after 30 s when the name of the removed node never gets free, and says what to do next', async () => {
  machine.install(...PROGRAMS);
  await stopWhileDockerRemoves('delete', {running: 1, removing: 1, dead: 1, name: 9999});
  const result = await machine.run('create');
  expect(result.code, result.output).toBe(1);
  expect(lastLine(result.errors)).toBe(LAST_LINE);
  // One every 5 s, until 30 s have passed since the first failure.
  const tries = machine.clusterChanges(result.id).length;
  expect(tries).toBeGreaterThanOrEqual(5);
  expect(tries).toBeLessThanOrEqual(8);
  expect(result.seconds).toBeGreaterThanOrEqual(28);
  expect(result.seconds).toBeLessThan(50);
  expect(machine.idFile, 'no node is there').toBeUndefined();
});

for (const [name, remembered] of [['there was no file', undefined], ['the file has an ID', OURS]] as const) {
  test(`E06_AC8 create tries kind only once when it fails without a node and ${name}`, async () => {
    machine.install(...PROGRAMS);
    if (remembered) {
      machine.remember(remembered);
    }
    const result = await machine.run('create', {fault: {at: KIND_CREATE, does: 'fail', when: 'before'}});
    expect(result.code, result.output).toBe(1);
    expect(machine.clusterChanges(result.id)).toEqual(['kind create']);
    expect(result.output).not.toContain(WAITS);
    expect(lastLine(result.errors)).toBe(LAST_LINE);
  });
}

/** After 60 s, and long before the test would stop it. */
function expectGaveUp(ended: Ended & {id: string}, before: Record<string, string>, nodeBefore: Node | null, text: string): void {
  expect(ended.code, ended.output).toBe(1);
  expect(lastLine(ended.errors)).toBe(text);
  expect(linesOf(ended.stdout, WAITS), ended.output).toBe(1);
  expect(ended.seconds).toBeGreaterThanOrEqual(59);
  expect(ended.seconds).toBeLessThan(75);
  expectRefused(ended, before);
  expect(machine.node).toEqual(nodeBefore);
}

for (const state of ['removing', 'dead'] as const) {
  for (const command of ['create', 'delete']) {
    test(`E06_AC8 ${command} ends after 60 s when Docker shows the node as ${state} all the time, and says how to remove it`, async () => {
      machine.install(...PROGRAMS);
      withData({removal: {running: 0, removing: 0, dead: 0, name: 0, [state]: 9999, start: Date.now()}});
      const [before, nodeBefore] = [machine.files(), machine.node];
      expect(nodeBefore).not.toBeNull();
      expectGaveUp(await machine.run(command), before, nodeBefore, `Docker still shows the old container ${NODE} as ${state} after 60 s. \
Nothing was changed. Run the same command again. If it stays: docker rm --force --volumes ${NODE}`);
    });
  }
}

for (const command of ['create', 'delete']) {
  // Docker 29.5.2 needed 6 s for an answer while it stopped a node, so 60 tries are not 60 s.
  test(`E06_AC8 ${command} ends after 60 s by the clock when Docker needs 6 s for each answer about the node`, async () => {
    machine.install(...PROGRAMS);
    withData({removal: {running: 0, removing: 9999, dead: 0, name: 0, start: Date.now()}});
    machine.modes = {inspectSeconds: 6};
    const [before, nodeBefore] = [machine.files(), machine.node];
    expectGaveUp(await machine.run(command), before, nodeBefore, `Docker still shows the old container ${NODE} as removing after 60 s. \
Nothing was changed. Run the same command again. If it stays: docker rm --force --volumes ${NODE}`);
  });

  test(`E06_AC8 ${command} ends after 60 s when Docker shows the node and never describes it, and does not say to remove it`, async () => {
    machine.install(...PROGRAMS);
    withData();
    machine.modes = {inspectFails: true};
    const [before, nodeBefore] = [machine.files(), machine.node];
    const result = await machine.run(command);
    expectGaveUp(result, before, nodeBefore, `Docker does not describe the container ${NODE}. Nothing was changed. Run the same command again.`);
    // This node can have data.
    expect(result.output).not.toContain('docker rm');
  });

  test(`E06_AC8 ${command} works as without a node when the node goes away while the script looks at it`, async () => {
    machine.install(...PROGRAMS);
    machine.publish();
    withData();
    machine.images = [IMAGE];
    machine.modes = {isGoneAfterPs: true};
    const looked = machine.start(command);
    await expect.poll(() => machine.node === null || looked.hasEnded(), {message: 'docker ps showed the node', intervals: [20], timeout: 30_000}).toBe(true);
    machine.modes = {};
    const result = await looked.ended;
    expect(result.code, result.output).toBe(0);
    expect(result.output).not.toMatch(/Error|No such/);
    expect(machine.clusterChanges(looked.id)).toEqual(command === 'delete' ? [] : ['kind create']);
    if (command === 'delete') {
      expectNothingLeft();
    } else {
      expect(lastLine(result.stdout)).toBe(address());
      expect(machine.node!.id).not.toBe(OURS);
      expect(machine.idFile).toBe(machine.node!.id);
    }
  });
}

// The first Docker has a stopped cluster with data, so its port does not stop the second one.
for (const [name, stop, isTraceThere] of [
  ['failed and left its node', {does: 'fail', when: 'after'}, true],
  ['was killed', 'SIGKILL', true],
  ['failed without a node', {does: 'fail', when: 'before'}, false],
  ['worked', undefined, true],
] as const) {
  test(`E06_AC8 a cluster keeps its data after a create on another Docker whose kind ${name}`, async () => {
    machine.install(...PROGRAMS);
    machine.publish();
    withData({isRunning: false, isPublished: false, try: mountOf(OTHER_TRY)});
    const {cluster: {objects: {[PASSWORDS]: passwords}}} = machine;

    await machine.useDocker('second');
    const other = stop === 'SIGKILL' ? await machine.interrupt('create', KIND_CREATE, stop)
      : await machine.run('create', stop && {fault: {at: KIND_CREATE, ...stop}});
    expect(other.code === 0, other.output).toBe(stop === undefined);
    expect(machine.clusterChanges('1'), 'create worked on the second Docker').toEqual(['kind create']);
    // `stop` of harness.json deletes the cluster of a story only if this file is there.
    expect(machine.idFile !== undefined).toBe(isTraceThere);

    await machine.useDocker('state');
    const result = await machine.run('create');
    expectWorked(result);
    expect(machine.clusterChanges(result.id)).toEqual(['docker restart']);
    expect(machine.node!.id).toBe(OURS);
    expect(machine.cluster.objects[PASSWORDS] === passwords, 'the same passwords').toBe(true);
    expect(machine.idFile).toBe(OURS);
  });
}

// Only the same try in the file and in the node proves that a node has no data.
for (const [name, text] of [
  ['no file', undefined], ['an empty file', ''], ['the ID of another node', OTHER], ['another try', `unfinished ${OTHER_TRY}`],
  ['the beginning of the try of the node', `unfinished ${TRY.slice(0, 16)}`], ['no text for the try', 'unfinished '],
] as const) {
  // An empty file with that line is the same as no file with it.
  for (const isDeleting of text === '' ? [false] : [false, true]) {
    test(`E06_AC8 create keeps our node with data when .local/ has ${name}${isDeleting ? ' and then the line of a delete' : ''}`, async () => {
      machine.install(...PROGRAMS);
      machine.publish();
      withData({try: mountOf(TRY)});
      const passwords = machine.cluster.objects[PASSWORDS];
      const lines = [...text ? [text] : [], ...isDeleting ? ['deleting'] : []];
      if (text === undefined && !isDeleting) {
        rmSync(join(machine.checkout.path, '.local'), {recursive: true});
      } else {
        machine.remember(lines.join('\n'));
      }
      const result = await machine.run('create');
      expectWorked(result);
      expect(machine.clusterChanges(result.id)).toEqual([]);
      expect(machine.node!.id).toBe(OURS);
      expect(machine.cluster.objects[PASSWORDS] === passwords, 'the same passwords').toBe(true);
      expect(machine.idFile).toBe(OURS);
    });
  }
}

test('E06_AC8 create deletes the node of an unfinished try also when a command was stopped just before it deleted that node', async () => {
  machine.install(...PROGRAMS);
  machine.publish();
  machine.node = node({try: mountOf(TRY)});
  machine.remember(`unfinished ${TRY}\ndeleting`);
  const result = await machine.run('create');
  expectWorked(result);
  expect(machine.clusterChanges(result.id)).toEqual(['kind delete', 'kind create']);
  expect(machine.node.id).not.toBe(OURS);
  expect(machine.idFile).toBe(machine.node.id);
});

test('E06_AC8 a refused command changes nothing, also not the lock file that a killed kind left', async () => {
  machine.install(...PROGRAMS);
  machine.publish();
  withData({isRunning: false, isPublished: false});
  writeFileSync(machine.local('kubeconfig.lock'), '');
  const before = machine.files();
  const refuse = async (command: string, reason: string) => {
    const result = await machine.run(command);
    expect(result.output).toContain(reason);
    expectRefused(result, before);
  };
  const other = await WebServer.start('127.0.0.1', machine.port);
  try {
    await refuse('create', String(machine.port));
  } finally {
    await other.stop();
  }
  machine.node = node({mark: `/northgate-checkout-${'c'.repeat(40)}`});
  await refuse('create', 'this checkout did not create it');
  await refuse('delete', 'this checkout did not create it');
  machine.node = null;
  machine.memory = 2000 * MIB;
  await refuse('create', 'memory');
  machine.isDockerGone = true;
  await refuse('create', 'Docker does not answer');
  await refuse('delete', 'Docker does not answer');
});

for (const [name, command, isThere] of [
  ['a create without a cluster', 'create', false], ['a create with a cluster', 'create', true], ['a delete', 'delete', true],
  ['a delete without a cluster', 'delete', false],
] as const) {
  test(`E06_AC8 ${name} works after a killed kind left its lock file, and removes that file`, async () => {
    machine.install(...PROGRAMS);
    machine.publish();
    machine.remember(OURS);
    if (isThere) {
      withData();
    }
    writeFileSync(machine.local('kubeconfig.lock'), '');
    const result = await machine.run(command);
    expect(existsSync(machine.local('kubeconfig.lock')), result.output).toBe(false);
    if (command === 'create') {
      expectWorked(result);
    } else {
      expect(result.code, result.output).toBe(0);
      expectNothingLeft();
    }
  });
}
