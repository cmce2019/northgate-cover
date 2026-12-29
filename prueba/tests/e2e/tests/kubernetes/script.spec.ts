import {cpSync, existsSync, realpathSync, renameSync, rmSync, statSync, symlinkSync, writeFileSync} from 'node:fs';
import {createServer, type Server, type Socket} from 'node:net';
import {dirname, join} from 'node:path';
import {expect, test} from '@playwright/test';
import {FalseMachine, kill, NAME, PROGRAMS, type Ended, type Node, type Release, type Removal, type Run} from './false-machine';
import {read} from './manifests';
import {HEALTH, LOGIN, WebServer} from './other-program';
import {ReservedPort} from '../ports';

/*
 * extras/deploy/cluster.sh with false programs: see false-machine.ts. Each test has its own copy of the checkout and its own port, so
 * they can run at the same time. Many run `create` to its end, which needs about 4 s here, and some of the ones about the lock need the 30 s
 * that it waits. A `sleep` of the script is short, and its SECONDS and the false Docker go on as if it was not: see false-clock.sh.
 * The time is for three of them on a machine that is busy with other checks.
 */
test.describe.configure({mode: 'parallel', timeout: 120_000});

const [OURS, OTHER] = ['a1'.repeat(32), 'b2'.repeat(32)];
/** The scripts before 2026-12-27 gave each `kind create cluster` a random text, in the file and in the node, and deleted a node by it. */
const [TRY, OTHER_TRY] = ['d4'.repeat(24), 'e5'.repeat(24)];
const IMAGE = 'northgate-api:of-an-earlier-commit';
const NOTHING_CHANGED = 'Nothing was changed.';
const LAST_LINE = `create did not finish. Correct the reason above and run it again: it goes on and keeps the data. If it fails again in the same way: \
extras/deploy/cluster.sh delete ${NAME}, and then create. That deletes the data.`;
const LAST_LINE_OF_DELETE = `delete did not finish. Correct the reason above and run it again: extras/deploy/cluster.sh delete ${NAME}`;
const NODE = `${NAME}-control-plane`;
const WAITS = 'Another create or delete of this checkout is still running. Waiting, at most 30 s.';
const REFUSED = 'Another create or delete of this checkout is still running. Nothing was changed. Try again when it has ended.';
const CREATES_NODE = 'Creating the node. This step runs to its end, also after Ctrl-C.';
const LOST_FOLDER = 'The folder that created the cluster is gone';
const NOT_OURS = `A cluster named ${NAME} exists and this checkout did not create it. Nothing was changed. \
Use and delete it in the folder that created it. If that folder is gone: "${LOST_FOLDER}" in extras/deploy/README.md.`;
const USAGE = 'Usage: extras/deploy/cluster.sh create|delete|agents <name>';
const PASSWORDS = 'secret/northgate-passwords';
const MIB = 1024 ** 2;
const WAITS_FOR_NODE = /^kubectl .*\bwait .*--for=condition=Ready .*\bnode\//;

let machine: FalseMachine;
test.beforeEach(async () => {
  // If the next line fails, its error is the only one: afterEach has nothing to look at, also not the machine of the test before.
  machine = undefined!;
  machine = await FalseMachine.start();
});
test.afterEach(async () => {
  if (!machine) {
    return;
  }
  const forbidden = machine.forbiddenCalls();
  await machine.delete();
  expect(forbidden, 'only delete deletes a node, and always by its ID').toEqual([]);
});

const lastLine = (text: string): string | undefined => text.trimEnd().split('\n').at(-1);
const address = (): string => `Northgate Cover: http://localhost:${machine.port}`;
const node = (changed: Partial<Node> = {}): Node =>
  ({id: OURS, mark: machine.mark, isRunning: true, isPublished: true, port: machine.port, ...changed});

const mountOf = (text: string): string => `/northgate-try-${text}`;
const linesOf = (text: string, line: string): number => text.split('\n').filter((one) => one === line).length;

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
  // A person who follows such a line deletes the data of somebody.
  expect(ended.output, 'a command that deletes a cluster').not.toMatch(/kind delete|docker (container )?rm\b/);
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
        expect(lastLine(result.errors)).toBe(NOT_OURS);
        expect(machine.calls(result.id).length, 'it asked which cluster runs').toBeGreaterThan(0);
        expectRefused(result, before);
      }
    });
  }
}

test('E06_AC7 extras/deploy/README.md has the part that the message names, with the command after the words that it deletes the data', () => {
  const part = read('extras/deploy/README.md').split(/^(?=#+ )/m).find((text) => text.startsWith(`### ${LOST_FOLDER}\n`));
  expect(part, LOST_FOLDER).toMatch(/delet\w+[^.]*\bdata\b[^]*kind delete cluster --name/);
});

// Without this one, a script that refuses every cluster would pass the tests above.
for (const [criterion, name, remembered] of [
  ['E06_AC7', '', OURS],
  ['E06_AC8', ', also when .local/ is gone', undefined],
  ['E06_AC8', ', also when its create did not end', ''],
  ['E06_AC8', ', also when its create did not end and wrote its try', `unfinished ${TRY}`],
] as const) {
  test(`${criterion} delete deletes the cluster that this checkout created, and does not use ~/.kube/config${name}`, async () => {
    // It needs neither kind nor kubectl.
    machine.install('docker');
    machine.node = node({try: mountOf(TRY)});
    machine.images = [IMAGE];
    if (remembered !== undefined) {
      machine.remember(remembered);
    }
    const result = await machine.run('delete');
    expect(result.code, result.output).toBe(0);
    expect(machine.clusterChanges(result.id)).toEqual(['docker rm']);
    const {args, id} = machine.calls().find(({program, args: all}) => program === 'docker' && all.includes('rm') && !all.includes('image'))!;
    // Never by the name, which another checkout can have a moment later.
    expect(args).toContain(OURS);
    expect(args).not.toContain(NODE);
    if (remembered !== undefined) {
      expect(id, 'the file until the node is gone').not.toBeNull();
    }
    expectNothingLeft();
    expect(machine.leftHomeAlone()).toBe(true);
  });
}

function expectNothingLeft(): void {
  expect({node: machine.node, images: machine.images, files: machine.localFiles}).toEqual({node: null, images: [], files: []});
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

test('E06_AC7 create leaves a trace before kind starts, which stays, and says that the node is made to its end', async () => {
  machine.install(...PROGRAMS);
  machine.publish();
  const result = await machine.run('create');
  expectWorked(result);
  expect(linesOf(result.stdout, CREATES_NODE), result.stdout).toBe(1);
  // `stop` of harness.json deletes the cluster of a story only if this file is there.
  for (const [what, isIt] of [['kind create cluster', KIND_CREATE], ['helm upgrade', /^helm .*\bupgrade\b/]] as const) {
    const call = machine.calls().find(({program, args}) => isIt.test(`${program} ${args.join(' ')}`));
    expect(call, what).toBeDefined();
    expect(call!.id, `the file at ${what}`).not.toBeNull();
  }
  expect(machine.idFile).toBeDefined();
  expect(machine.node!.mark, 'the mark of this checkout').toBe(machine.mark);
  expect(result.output, 'nothing else runs').not.toContain(WAITS);
});

const [KIND_CREATE, DOCKER_RM] = [/^kind create cluster/, /^docker (container )?rm\b/];

test('E06_AC7 the trace stays when kind fails and no node is there, and delete removes it', async () => {
  machine.install(...PROGRAMS);
  const result = await machine.run('create', {fault: {at: KIND_CREATE, does: 'fail', when: 'before'}});
  expect(result.code, result.output).not.toBe(0);
  expect(result.errors, 'the error of kind').toContain('ERROR: the false kind failed');
  expect(lastLine(result.errors)).toBe(LAST_LINE);
  expect(machine.idFile).toBeDefined();
  const deleted = await machine.run('delete');
  expect(deleted.code, deleted.output).toBe(0);
  expectNothingLeft();
});

/** Until the second command waits for the first one, or ended without that. */
const untilItWaits = (run: Run): Promise<void> => expect.poll(() => run.output().includes(WAITS) || run.hasEnded(), {timeout: 30_000, intervals: [50]}).toBe(true);

/** The same command, or the other one, at once after a signal that came while a program works, and before that program ends. */
async function stopAndRun(command: string, at: RegExp, signal: NodeJS.Signals, second: string, when: 'before' | 'after' = 'after'): Promise<[Ended, Ended & {id: string}]> {
  const first = machine.start(command, {fault: {at, does: 'hold', when}});
  await machine.held(first);
  if (signal === 'SIGHUP') {
    // Nobody reads its output any more. A program that still writes there ends.
    first.child.stdout!.destroy();
    first.child.stderr!.destroy();
  }
  kill(first, signal);
  // A node that the first command made keeps its port, whatever the slot is now.
  const next = machine.start(second, command === 'create' ? {slot: '4321'} : {});
  await untilItWaits(next);
  machine.letGoOn(first);
  const stopped = await first.ended;
  expect(stopped.code, stopped.output).not.toBe(0);
  if (signal === 'SIGINT') {
    expect(stopped.code).toBe(130);
  }
  // A closed terminal shows nothing, and a kill -9 leaves no time to say something.
  if (signal !== 'SIGHUP' && signal !== 'SIGKILL') {
    expect(lastLine(stopped.errors)).toBe(command === 'create' ? LAST_LINE : LAST_LINE_OF_DELETE);
  }
  return [stopped, {id: next.id, ...await next.ended}];
}

const SIGNALS = [['Ctrl-C', 'SIGINT'], ['a closed terminal', 'SIGHUP'], ['an end', 'SIGTERM'], ['a kill', 'SIGKILL']] as const;

// The node comes after the signal. In the third review Docker made it when kind was gone, and the next command had looked too early.
for (const [name, signal] of SIGNALS) {
  for (const second of ['create', 'delete']) {
    test(`E06_AC8 kind ends its work after ${name}, and ${second} at once waits for it and ${second === 'create' ? 'goes on with that node' : 'deletes that node'}`, async () => {
      machine.install(...PROGRAMS);
      machine.publish();
      machine.modes = {appearsAfter: 0};
      const [, result] = await stopAndRun('create', KIND_CREATE, signal, second);
      if (second === 'create') {
        expectWorked(result);
        expect(machine.node!.mark).toBe(machine.mark);
        expect(result.stdout, 'the node is there').not.toContain(CREATES_NODE);
        expect(machine.idFile).toBeDefined();
      } else {
        expect(result.code, result.output).toBe(0);
        machine.pass(10);
        expectNothingLeft();
      }
      expect(machine.changes().filter((call) => KIND_CREATE.test(call)), 'only the first one made a node').toHaveLength(1);
      expect(linesOf(result.output, WAITS), result.output).toBe(1);
    });
  }
}

for (const [name, signal] of SIGNALS) {
  test(`E06_AC8 docker ends the removal after ${name}, and create at once waits for it and makes a new cluster`, async () => {
    machine.install(...PROGRAMS);
    machine.publish();
    withData();
    const [, result] = await stopAndRun('delete', DOCKER_RM, signal, 'create', 'before');
    expect(result.code, result.output).toBe(0);
    expect(machine.clusterChanges(result.id)).toEqual(['kind create']);
    expect(machine.node!.id).not.toBe(OURS);
  });
}

for (const [name, at, signal, isDone] of [
  ['docker restart', /^docker (container )?restart\b/, 'SIGHUP', () => machine.node!.isRunning],
  ['kind export kubeconfig', /^kind export kubeconfig/, 'SIGINT', () => existsSync(machine.local('kubeconfig'))],
] as const) {
  test(`E06_AC8 ${name} ends its work after ${signal}, and create at once waits for it and finishes`, async () => {
    machine.install(...PROGRAMS);
    withData({isRunning: false, isPublished: false});
    rmSync(join(machine.checkout.path, '.local'), {recursive: true});
    const stopped = await machine.interrupt('create', at, signal, 'before');
    expect(stopped.code, stopped.output).not.toBe(0);
    await machine.untilFree();
    expect(isDone(), 'it was not cut in half').toBe(true);

    machine.node = node({isRunning: false, isPublished: false});
    machine.publish();
    const [, result] = await stopAndRun('create', at, signal, 'create', 'before');
    expect(result.code, result.output).toBe(0);
    expect(lastLine(result.stdout)).toBe(address());
    expect(machine.node.id).toBe(OURS);
  });
}

// Without kind nobody ends its work. Docker makes the node all the same, just after the first look or some seconds later.
for (const after of [0, 3]) {
  test(`E06_AC8 delete leaves no node when kind itself was killed and its node appears ${after} s after the first look`, async () => {
    machine.install(...PROGRAMS);
    machine.modes = {appearsAfter: after};
    const run = machine.start('create', {fault: {at: KIND_CREATE, does: 'hold', when: 'after'}});
    await machine.held(run);
    machine.killHeld(run);
    const stopped = await run.ended;
    expect(stopped.code, stopped.output).not.toBe(0);
    expect(lastLine(stopped.errors)).toBe(LAST_LINE);
    const result = await machine.run('delete');
    expect(result.code, result.output).toBe(0);
    machine.pass(10);
    expectNothingLeft();
    // Without a node, the test would prove nothing.
    expect(machine.clusterChanges(result.id)).toEqual(['docker rm']);
  });
}

for (const isOursThere of [false, true]) {
  test(`E06_AC8 delete keeps the node of another checkout that appears while it ${isOursThere ? 'removes ours' : 'looks for ours'}`, async () => {
    machine.install(...PROGRAMS);
    const other = node({id: OTHER, mark: `/northgate-checkout-${'c'.repeat(40)}`});
    if (isOursThere) {
      withData();
      machine.modes = {nextNode: other};
    } else {
      machine.remember(OURS);
      machine.node = {...other, appears: {after: 0}};
    }
    const result = await machine.run('delete');
    expect(result.code, result.output).toBe(0);
    expect(machine.clusterChanges(result.id)).toEqual(isOursThere ? ['docker rm'] : []);
    expect(machine.node?.id).toBe(OTHER);
    expect(machine.localFiles).toEqual([]);
  });
}

test('E06_AC8 create keeps the node of a kind that failed, and delete and then create work', async () => {
  machine.install(...PROGRAMS);
  machine.publish();
  machine.modes = {isHalfMade: true};
  const failed = await machine.run('create', {fault: {at: KIND_CREATE, does: 'fail', when: 'after'}});
  expect(failed.code, failed.output).not.toBe(0);
  expect(failed.errors, 'the error of kind').toContain('ERROR: the false kind failed');
  expect(lastLine(failed.errors)).toBe(LAST_LINE);
  machine.modes = {};
  const left = machine.node;
  expect(left, 'the node that kind left').not.toBeNull();

  const again = await machine.run('create');
  expect(again.code, again.output).toBe(1);
  expect(lastLine(again.errors)).toBe(LAST_LINE);
  // The two minutes for a node to get ready, and not the five of Helm.
  expect(again.seconds).toBeGreaterThanOrEqual(115);
  expect(again.seconds).toBeLessThan(150);
  expect(machine.calls(again.id).filter(({program}) => program === 'helm')).toEqual([]);
  expect(machine.node!.id).toBe(left!.id);

  const deleted = await machine.run('delete');
  expect(deleted.code, deleted.output).toBe(0);
  expectNothingLeft();
  expectWorked(await machine.run('create'));
  expect(machine.node!.id).not.toBe(left!.id);
});

// Bash 3.2, the one of a Mac, runs a trap inside the redirection of the function that runs. So a `kube wait … >/dev/null 2>&1` loses the last
// line. A newer Bash does not, and then this test cannot fail for that reason.
test('E06_AC8 create says how to go on after Ctrl-C while it waits for the node', async () => {
  machine.install(...PROGRAMS);
  machine.publish();
  const stopped = await machine.interrupt('create', WAITS_FOR_NODE, 'SIGINT', 'before');
  expect(stopped.code, stopped.output).toBe(130);
  expect(lastLine(stopped.errors)).toBe(LAST_LINE);
  const first = machine.node!.id;
  const again = await machine.run('create');
  expectWorked(again);
  expect(machine.node!.id).toBe(first);
  expect(machine.clusterChanges(again.id)).toEqual([]);
});

test('E06_AC8 a node never exists without its mark, also when Ctrl-C comes while its configuration is written', async () => {
  machine.install(...PROGRAMS, 'sed');
  machine.publish();
  const run = machine.start('create', {fault: {at: /^sed .*HOST_PORT/, does: 'hold', when: 'before'}});
  // A script that writes it in another way waits nowhere, and then this is the moment when kind has it.
  const isWritten = () => existsSync(join(machine.state, `held-${run.id}.txt`)) || run.hasEnded();
  await expect.poll(isWritten, {timeout: 30_000, intervals: [50]}).toBe(true);
  kill(run, 'SIGINT');
  await run.ended;
  await machine.untilFree();
  expect([null, machine.mark]).toContain(machine.node && machine.node.mark);
  machine.uninstall('sed');
  symlinkSync('/usr/bin/sed', join(machine.checkout.tools, 'sed'));
  expectWorked(await machine.run('create'));
  expect(machine.node!.mark).toBe(machine.mark);
});

test('E06_AC8 create downloads the image of the node first, and makes no node when that fails or gets Ctrl-C', async () => {
  machine.install(...PROGRAMS);
  machine.publish();
  machine.modes = {hasNoNodeImage: true};
  const PULL = /^docker (image )?pull\b/;
  const failed = await machine.run('create', {fault: {at: PULL, does: 'fail', when: 'before'}});
  expect(failed.code, failed.output).not.toBe(0);
  expect(failed.errors, 'the error of the download').toContain('ERROR: the false docker failed');
  expect(lastLine(failed.errors)).toBe(LAST_LINE);
  // It ends at once, and does not wait for the download: nobody lets that go on.
  const run = machine.start('create', {fault: {at: PULL, does: 'hold', when: 'before'}});
  await machine.held(run);
  kill(run, 'SIGINT');
  const stopped = await run.ended;
  expect(stopped.code, stopped.output).toBe(130);
  expect(lastLine(stopped.errors)).toBe(LAST_LINE);
  expect(machine.changes().filter((call) => KIND_CREATE.test(call))).toEqual([]);

  const again = await machine.run('create');
  expectWorked(again);
  const [, image] = /^\s*image: (\S+)$/m.exec(read('extras/deploy/overlays/local/kind.yaml'))!;
  const pulls = machine.changes(again.id).filter((call) => PULL.test(call));
  expect(pulls).toHaveLength(1);
  expect(pulls[0]).toContain(image);
  const order = machine.changes(again.id).map((call) => call.split(' ').slice(0, 2).join(' '));
  expect(order.indexOf('docker pull')).toBeLessThan(order.indexOf('kind create'));
  // The image is there now, and the network can be gone.
  await machine.run('delete');
  const offline = await machine.run('create');
  expectWorked(offline);
  expect(machine.changes(offline.id).filter((call) => PULL.test(call))).toEqual([]);
});

test('E06_AC8 the trace stays when kind fails and Docker does not answer', async () => {
  machine.install(...PROGRAMS);
  const run = machine.start('create', {fault: {at: KIND_CREATE, does: 'hold', when: 'after'}});
  await machine.held(run);
  // kind ends with an error because Docker stopped, and nobody can ask if its node is there.
  machine.isDockerGone = true;
  machine.killHeld(run);
  const result = await run.ended;
  expect(result.code, result.output).not.toBe(0);
  expect(machine.idFile).toBeDefined();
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
    expect(machine.changes().filter((call) => /^(kind (delete|create)|docker (container )?rm)\b/.test(call))).toEqual([]);
    expect(machine.node!.id).toBe(OURS);
    expect(machine.cluster.objects[PASSWORDS] === passwords, 'the passwords of the first create').toBe(true);
    expect(machine.idFile).toBeDefined();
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
    expect(machine.idFile).toBeDefined();
    expect(statSync(machine.local('kubeconfig')).mode & 0o777).toBe(0o600);
    expect(machine.leftHomeAlone()).toBe(true);
    const {args} = machine.calls(result.id).find(({program, args: all}) => program === 'docker' && all.includes('restart'))!;
    expect(args).toContain(OURS);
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
  const nobody = await ReservedPort.reserve();
  const proxy = `http://127.0.0.1:${nobody.port}`;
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
  await nobody.release();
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
    // It fails at once after ten answers, and does not wait for the 180 s that a slow login may need.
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

test('E06_AC8 create waits until the login answers too, which can be two minutes after the health', async () => {
  machine.install(...PROGRAMS);
  machine.publish();
  const early = machine.skippedSeconds;
  let asked = 0;
  machine.status = (path) => {
    asked += path === LOGIN ? 1 : 0;
    return path === HEALTH || machine.skippedSeconds - early > 115 ? 200 : 503;
  };
  const result = await machine.run('create');
  expectWorked(result);
  expect(asked, 'the login was asked').toBeGreaterThan(1);
  expect(result.seconds).toBeGreaterThan(115);
});

test('E06_AC8 create ends only when the health and the login answer 200 in the same round', async () => {
  machine.install(...PROGRAMS);
  machine.publish();
  const asked = {[HEALTH]: 0, [LOGIN]: 0};
  // One after another: the health works in the rounds 1 to 3, the login in 4 to 6, and both from 7.
  machine.status = (path) => {
    const round = ++asked[path];
    return round > 6 || (path === HEALTH) === (round <= 3) ? 200 : 503;
  };
  expectWorked(await machine.run('create'));
  expect(asked[HEALTH]).toBeGreaterThanOrEqual(7);
  expect(asked[LOGIN]).toBeGreaterThanOrEqual(4);
});

for (const [name, path] of [['login', LOGIN], ['health', HEALTH]]) {
  test(`E06_AC8 create fails after 180 s and names the port when the ${name} never answers 200`, async () => {
    machine.install(...PROGRAMS);
    machine.publish();
    withData();
    machine.status = (asked) => (asked === path ? 503 : 200);
    const result = await machine.run('create');
    expect(result.code, result.output).toBe(1);
    expect(result.stdout).not.toContain('Northgate Cover:');
    expect(result.errors).toContain(String(machine.port));
    expect(lastLine(result.errors)).toBe(LAST_LINE);
    expect(result.seconds).toBeGreaterThanOrEqual(180);
    expect(result.seconds).toBeLessThan(195);
    machine.status = () => 200;
    expectWorked(await machine.run('create'));
  });
}

for (const [working, at] of [['create', KIND_CREATE], ['delete', DOCKER_RM]] as const) {
  test(`E06_AC8 while ${working} runs, another create and delete are refused after 30 s and change nothing`, async () => {
    machine.install(...PROGRAMS);
    machine.publish();
    if (working === 'delete') {
      withData();
    }
    const first = machine.start(working, {fault: {at, does: 'hold', when: 'before'}});
    await machine.held(first);
    const before = machine.files();
    for (const refused of await Promise.all([machine.run('create'), machine.run('delete')])) {
      expect(refused.seconds).toBeGreaterThan(29);
      expect(refused.seconds).toBeLessThan(45);
      expect(linesOf(refused.output, WAITS), refused.output).toBe(1);
      expect(lastLine(refused.errors)).toBe(REFUSED);
      expectRefused(refused, before);
    }
    expect(first.hasEnded(), 'the first one goes on').toBe(false);
    machine.letGoOn(first);
    const ended = await first.ended;
    expect(ended.code, ended.output).toBe(0);
    expect(machine.node === null).toBe(working === 'delete');
  });
}

for (const [name, stop] of [
  ['only the script', (run: Run) => process.kill(run.child.pid!, 'SIGKILL')],
  ['the script and its group', (run: Run) => kill(run, 'SIGKILL')],
] as const) {
  for (const second of ['create', 'delete']) {
    test(`E06_AC8 after a kill of ${name}, ${second} waits while kind goes on, and works when that has ended`, async () => {
      machine.install(...PROGRAMS);
      machine.publish();
      const first = machine.start('create', {fault: {at: KIND_CREATE, does: 'hold', when: 'after'}});
      await machine.held(first);
      const exited = new Promise((done) => first.child.once('exit', done));
      const next = machine.start(second);
      await untilItWaits(next);
      stop(first);
      await exited;
      expect(next.hasEnded(), next.output()).toBe(false);
      machine.letGoOn(first);
      const result = await next.ended;
      expect(result.code, result.output).toBe(0);
      if (second === 'delete') {
        expectNothingLeft();
      } else {
        expect(lastLine(result.stdout)).toBe(address());
        expect(machine.changes().filter((call) => KIND_CREATE.test(call))).toHaveLength(1);
      }
    });
  }
}

test('E06_AC8 after a kill of only the script, create and delete are refused while its helm goes on, and work when that has ended', async () => {
  machine.install(...PROGRAMS);
  machine.publish();
  withData();
  const first = machine.start('create', {fault: {at: /^helm .*\bupgrade\b/, does: 'hold', when: 'after'}});
  await machine.held(first);
  const exited = new Promise((done) => first.child.once('exit', done));
  process.kill(first.child.pid!, 'SIGKILL');
  await exited;
  const before = machine.files();
  for (const refused of await Promise.all([machine.run('create'), machine.run('delete')])) {
    expect(lastLine(refused.errors)).toBe(REFUSED);
    expectRefused(refused, before);
  }
  machine.letGoOn(first);
  await first.ended;
  expectWorked(await machine.run('create'));
  expect(machine.node!.id).toBe(OURS);
  const deleted = await machine.run('delete');
  expect(deleted.code, deleted.output).toBe(0);
  expectNothingLeft();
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
    // Also no new file.
    rmSync(join(machine.checkout.path, '.local'), {recursive: true});
    const without = machine.files();
    expectRefused(await machine.run(command), without);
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
  const failed = await machine.run('delete', {fault: {at: DOCKER_RM, does: 'fail', when: 'before'}});
  expect(failed.code, failed.output).toBe(1);
  expect(failed.errors, 'the answer of Docker').toContain('ERROR: the false docker failed');
  expect(lastLine(failed.errors)).toBe(LAST_LINE_OF_DELETE);
  expect(machine.idFile).toBeDefined();
  const again = await machine.run('delete');
  expect(again.code, again.output).toBe(0);
  expect(again.output).not.toContain('did not finish');
  expectNothingLeft();
});

for (const [name, when] of [['before docker removed the node', 'before'], ['when the node was gone', 'after']] as const) {
  for (const [second, signal] of [['delete', 'SIGINT'], ['create', 'SIGKILL']] as const) {
    test(`E06_AC8 ${second} finishes after a delete that was stopped ${name}`, async () => {
      machine.install(...PROGRAMS);
      machine.publish();
      withData();
      machine.images = [IMAGE];
      const stopped = await machine.interrupt('delete', DOCKER_RM, signal, when);
      expect(stopped.code, stopped.output).not.toBe(0);
      // `stop` of harness.json has to know that something may be left.
      expect(machine.idFile).toBeDefined();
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
      expect(result.code, result.output).toBe(0);
      expect(lastLine(result.stdout)).toBe(address());
      expect(machine.clusterChanges(result.id)).toEqual(['kind create']);
      expect(machine.node!.id).not.toBe(OURS);
      expect(machine.idFile).toBeDefined();
    });
  }
}

for (const signal of ['SIGINT', 'SIGKILL'] as const) {
  test(`E06_AC8 create goes on with the cluster and its data after a delete that got ${signal} before it asked Docker to remove the node`, async () => {
    machine.install(...PROGRAMS);
    machine.publish();
    withData();
    const passwords = machine.cluster.objects[PASSWORDS];
    const stopped = await machine.interrupt('delete', /^docker (container )?inspect\b/, signal);
    expect(stopped.code, stopped.output).not.toBe(0);
    expect(machine.clusterChanges('1')).toEqual([]);
    expectWorked(await machine.run('create'));
    expect(machine.node!.id).toBe(OURS);
    expect(machine.cluster.objects[PASSWORDS] === passwords, 'the same passwords').toBe(true);
  });
}

test('E06_AC8 a delete whose Docker stops after the removal began does not say that nothing was changed, and works when Docker is back', async () => {
  machine.install(...PROGRAMS);
  withData();
  machine.images = [IMAGE];
  const run = machine.start('delete', {fault: {at: DOCKER_RM, does: 'hold', when: 'after'}});
  await machine.held(run);
  machine.isDockerGone = true;
  machine.letGoOn(run);
  const failed = await run.ended;
  expect(failed.code, failed.output).toBe(1);
  expect(failed.errors).toContain('Docker does not answer.');
  expect(failed.output, 'the node is gone').not.toContain(NOTHING_CHANGED);
  expect(lastLine(failed.errors)).toBe(LAST_LINE_OF_DELETE);
  expect(machine.idFile).toBeDefined();
  machine.isDockerGone = false;
  const again = await machine.run('delete');
  expect(again.code, again.output).toBe(0);
  expectNothingLeft();
});

// The 60 s are for a Docker that does not remove the node, and not for one that needs long.
for (const seconds of [58, 70]) {
  test(`E06_AC8 delete works when docker needs ${seconds} s to remove the node`, async () => {
    machine.install(...PROGRAMS);
    withData();
    machine.images = [IMAGE];
    machine.modes = {removal: {running: seconds - 1, removing: 1, dead: 0}};
    const result = await machine.run('delete');
    expect(result.code, result.output).toBe(0);
    expect(result.seconds).toBeGreaterThanOrEqual(seconds);
    expect(result.output).not.toContain('Docker still shows');
    expectNothingLeft();
  });
}

const replaced = (path: string): void => {
  cpSync(path, `${path}.new`, {recursive: true});
  rmSync(path, {recursive: true});
  renameSync(`${path}.new`, path);
};
// As a switch of the branch, an editor or `git clean` do it. In the draft `delete` ended with 0 and the cluster came after it.
for (const [what, change] of [
  ['kind.yaml is a new file', (path: string) => replaced(join(path, 'extras/deploy/overlays/local/kind.yaml'))],
  ['extras/deploy/ is a new folder', (path: string) => replaced(join(path, 'extras/deploy'))],
  ['.local/ is gone', (path: string) => rmSync(join(path, '.local'), {recursive: true})],
] as const) {
  test(`E06_AC8 delete waits for a create that works, and leaves no node, also when ${what}`, async () => {
    machine.install(...PROGRAMS);
    machine.publish();
    const first = machine.start('create', {fault: {at: KIND_CREATE, does: 'hold', when: 'before'}});
    await machine.held(first);
    change(machine.checkout.path);
    const second = machine.start('delete');
    await untilItWaits(second);
    expect(second.hasEnded(), second.output()).toBe(false);
    machine.letGoOn(first);
    await first.ended;
    const result = await second.ended;
    expect(result.code, result.output).toBe(0);
    await machine.untilFree();
    machine.pass(10);
    expect(machine.clusterChanges(second.id), 'the node was there').toEqual(['docker rm']);
    expectNothingLeft();
  });
}

test('E06_AC8 create makes .local/ again when it goes away during the download, and without its access file the next create finishes', async () => {
  machine.install(...PROGRAMS);
  machine.publish();
  machine.modes = {hasNoNodeImage: true};
  const removeWhile = async (at: RegExp): Promise<Ended> => {
    const run = machine.start('create', {fault: {at, does: 'hold', when: 'before'}});
    await machine.held(run);
    rmSync(join(machine.checkout.path, '.local'), {recursive: true});
    machine.letGoOn(run);
    return run.ended;
  };
  expectWorked(await removeWhile(/^docker (image )?pull\b/));
  const [id, passwords] = [machine.node!.id, machine.cluster.objects[PASSWORDS]];
  const failed = await removeWhile(/^docker (buildx )?build\b/);
  expect(failed.code, failed.output).not.toBe(0);
  expect(lastLine(failed.errors)).toBe(LAST_LINE);
  expectWorked(await machine.run('create'));
  expect(machine.node!.id).toBe(id);
  expect(machine.cluster.objects[PASSWORDS] === passwords, 'the same passwords').toBe(true);
});

// An editor writes in the same file, and Bash reads a file while it runs. Git makes a new one.
for (const [command, at] of [['create', /^docker (buildx )?build\b/], ['delete', DOCKER_RM]] as const) {
  test(`E06_AC8 ${command} ends as before when cluster.sh is written again in its place, and runs nothing of the new text`, async () => {
    machine.install(...PROGRAMS);
    machine.publish();
    withData();
    const file = join(machine.checkout.path, 'extras/deploy/cluster.sh');
    const {ino, size} = statSync(file);
    const run = machine.start(command, {fault: {at, does: 'hold', when: 'before'}});
    await machine.held(run);
    // Short lines, and more of them than the old text had: wherever Bash goes on, it finds one.
    writeFileSync(file, 'echo new-text\n'.repeat(size / 5));
    expect(statSync(file).ino, 'the same file').toBe(ino);
    machine.letGoOn(run);
    const result = await run.ended;
    expect(result.output).not.toContain('new-text');
    if (command === 'create') {
      expectWorked(result);
    } else {
      expect(result.code, result.output).toBe(0);
      expectNothingLeft();
    }
  });
}

const [FIRST, LATER] = ['unix:///first/docker.sock', 'unix:///later/docker.sock'];
/** The variables that each program got which talks to Docker, without the question for the context itself. */
const dockersOf = (run: string): (string | undefined)[][] => {
  const calls = machine.calls(run).filter(({program, args}) => ['docker', 'kind'].includes(program) && args[0] !== 'context');
  expect(new Set(calls.map(({program}) => program)).size, 'programs that ask Docker').toBeGreaterThan(0);
  return [...new Map(calls.map(({host, context}) => [JSON.stringify([host, context]), [host, context]])).values()];
};

for (const address of [FIRST, 'ssh://agent@first.example']) {
  test(`E06_AC8 create and delete stay with the Docker of their start, ${address}, when another context becomes the active one`, async () => {
    machine.install(...PROGRAMS);
    machine.publish();
    for (const command of ['create', 'delete']) {
      machine.modes = {contexts: [address, LATER]};
      const result = await machine.run(command, {env: {DOCKER_HOST: undefined}});
      expect(result.code, result.output).toBe(0);
      expect(dockersOf(result.id), command).toEqual([[address, undefined]]);
    }
    expectNothingLeft();
  });
}

for (const [name, contexts, env, expected] of [
  ['DOCKER_HOST is set', [FIRST], {DOCKER_HOST: LATER}, [LATER, undefined]],
  ['DOCKER_CONTEXT is set', [FIRST], {DOCKER_HOST: undefined, DOCKER_CONTEXT: 'mine'}, [undefined, 'mine']],
  ['the address is one with certificates', ['tcp://first.example:2376'], {DOCKER_HOST: undefined}, [undefined, undefined]],
  ['the question for the context fails', undefined, {DOCKER_HOST: undefined}, [undefined, undefined]],
] as const) {
  test(`E06_AC8 create and delete change nothing of the choice of Docker when ${name}`, async () => {
    machine.install(...PROGRAMS);
    machine.publish();
    machine.modes = {contexts: contexts && [...contexts]};
    for (const command of ['create', 'delete']) {
      const result = await machine.run(command, {env});
      expect(result.code, result.output).toBe(0);
      expect(dockersOf(result.id), command).toEqual([[...expected]]);
    }
    expectNothingLeft();
  });
}

/** The node of a `delete` that was killed while Docker removed the node, or of a `create` whose kind did that. */
async function stopWhileDockerRemoves(command: string, removal: Removal): Promise<Node> {
  machine.modes = {removal, createRemovesItsNode: command === 'create'};
  if (command === 'delete') {
    withData();
  }
  machine.images = [IMAGE];
  await machine.interrupt(command, command === 'delete' ? DOCKER_RM : KIND_CREATE, command === 'delete' ? 'SIGKILL' : 'SIGINT');
  const left = machine.node ?? node();
  machine.modes = {};
  return left;
}

for (const [stopped, what, removal] of [
  ['delete', 'was killed while Docker removed the node', {running: 4, removing: 2, dead: 2}],
  ['delete', 'was killed while Docker stopped its programs for 12 s', {running: 12, removing: 1, dead: 1}],
  ['create', 'was stopped while its kind removed the node', {running: 4, removing: 2, dead: 2}],
] as const) {
  for (const second of ['delete', 'create']) {
    test(`E06_AC8 ${second} at once after a ${stopped} that ${what} waits and finishes the first time`, async () => {
      machine.install(...PROGRAMS);
      machine.publish();
      const left = await stopWhileDockerRemoves(stopped, removal);
      const result = await machine.run(second);
      expect(result.code, result.output).toBe(0);
      if (second === 'delete') {
        expectNothingLeft();
        return;
      }
      expect(lastLine(result.stdout)).toBe(address());
      expect(machine.clusterChanges(result.id)).toEqual(['kind create']);
      expect(machine.node!.id).not.toBe(left.id);
      expect(machine.idFile).toBeDefined();
    });
  }
}

for (const [name, remembered] of [['there was no file', undefined], ['the file has an ID', OURS]] as const) {
  test(`E06_AC8 create tries kind only once when it fails without a node and ${name}`, async () => {
    machine.install(...PROGRAMS);
    if (remembered) {
      machine.remember(remembered);
    }
    const result = await machine.run('create', {fault: {at: KIND_CREATE, does: 'fail', when: 'before'}});
    expect(result.code, result.output).toBe(1);
    expect(machine.clusterChanges(result.id)).toEqual(['kind create']);
    expect(lastLine(result.errors)).toBe(LAST_LINE);
  });
}

for (const state of ['removing', 'dead'] as const) {
  // Docker 29.5.2 needed 6 s for an answer while it stopped a node, so 60 tries are not 60 s.
  for (const inspectSeconds of state === 'removing' ? [undefined, 6] : [undefined]) {
    const name = `Docker shows the node as ${state} all the time${inspectSeconds ? ` and needs ${inspectSeconds} s for each answer` : ''}`;
    const start = (): [Record<string, string>, Node | null] => {
      withData({removal: {running: 0, removing: 0, dead: 0, [state]: 9999, start: Date.now()}});
      machine.modes = {inspectSeconds};
      expect(machine.node).not.toBeNull();
      return [machine.files(), machine.node];
    };

    test(`E06_AC8 create is refused at once when ${name}`, async () => {
      machine.install(...PROGRAMS);
      const [before, nodeBefore] = start();
      const result = await machine.run('create');
      expect(result.code, result.output).toBe(1);
      expect(lastLine(result.errors)).toBe(`Docker is still removing the old cluster ${NAME}. Nothing was changed. Run the same command again. \
If it stays so, this cluster has to be deleted.`);
      expect(result.seconds).toBeLessThan(20);
      expectRefused(result, before);
      expect(machine.node).toEqual(nodeBefore);
    });

    test(`E06_AC8 delete ends after 60 s by the clock when ${name}, with the answer of Docker, and works when Docker has ended`, async () => {
      machine.install(...PROGRAMS);
      const [, nodeBefore] = start();
      const result = await machine.run('delete');
      expect(result.code, result.output).toBe(1);
      expect(result.errors).toContain(`Docker still shows the container ${NODE}`);
      expect(result.errors, 'the answer of Docker').toContain('is already in progress');
      expect(lastLine(result.errors)).toBe(LAST_LINE_OF_DELETE);
      expect(result.errors).not.toContain(NOTHING_CHANGED);
      expect(result.seconds).toBeGreaterThanOrEqual(59);
      expect(result.seconds).toBeLessThan(inspectSeconds ? 90 : 75);
      expect(machine.node).toEqual(nodeBefore);
      expect(machine.idFile).toBeDefined();
      machine.node = null;
      const again = await machine.run('delete');
      expect(again.code, again.output).toBe(0);
      expectNothingLeft();
    });
  }
}

for (const command of ['create', 'delete']) {
  test(`E06_AC8 ${command} changes nothing when Docker shows the node and never describes it, and does not say to remove it`, async () => {
    machine.install(...PROGRAMS);
    withData();
    machine.modes = {inspectFails: true};
    const [before, nodeBefore] = [machine.files(), machine.node];
    const result = await machine.run(command);
    expect(result.code, result.output).toBe(1);
    expect(lastLine(result.errors)).toBe(`Docker does not describe the container ${NODE}. Nothing was changed. Run the same command again.`);
    expect(result.seconds).toBeLessThan(20);
    // This node can have data.
    expectRefused(result, before);
    expect(machine.node).toEqual(nodeBefore);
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
      expect(machine.idFile).toBeDefined();
    }
  });
}

// The first Docker has a stopped cluster with data, so its port does not stop the second one.
for (const [name, stop] of [
  ['failed and left its node', {does: 'fail', when: 'after'}],
  ['was killed', 'SIGKILL'],
  ['failed without a node', {does: 'fail', when: 'before'}],
  ['worked', undefined],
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
    expect(machine.idFile).toBeDefined();

    await machine.useDocker('state');
    const result = await machine.run('create');
    expectWorked(result);
    expect(machine.clusterChanges(result.id)).toEqual(['docker restart']);
    expect(machine.node!.id).toBe(OURS);
    expect(machine.cluster.objects[PASSWORDS] === passwords, 'the same passwords').toBe(true);
    expect(machine.idFile).toBeDefined();
  });
}

// No text in a file proves that a node has no data. The scripts before 2026-12-27 deleted it when the file had the try of the node.
for (const [name, text] of [
  ['no file', undefined], ['an empty file', ''], ['the ID of another node', OTHER], ['another try', `unfinished ${OTHER_TRY}`],
  ['the try of the node', `unfinished ${TRY}`], ['the beginning of the try of the node', `unfinished ${TRY.slice(0, 16)}`], ['no text for the try', 'unfinished '],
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
      expect(machine.idFile).toBeDefined();
    });
  }
}

for (const command of ['create', 'delete']) {
  test(`E06_AC7 E06_AC8 ${command} knows the cluster of this folder by a link and with other upper and lower case, where the file system ignores that`, async () => {
    machine.install(...PROGRAMS);
    machine.publish();
    const {path} = machine.checkout;
    const link = join(dirname(path), 'link');
    symlinkSync(path, link);
    const other = join(dirname(path), 'CheckOut');
    const isIgnored = existsSync(other);
    expect(realpathSync(link)).toBe(path);
    for (const typed of [link, ...isIgnored ? [other] : []]) {
      withData();
      const result = await machine.run(command, {path: typed});
      expect(result.code, `${typed}: ${result.output}`).toBe(0);
      if (command === 'delete') {
        expectNothingLeft();
        // And a cluster that was made with that path is the one of the real path.
        expectWorked(await machine.run('create', {path: typed}));
        expect(machine.node!.mark).toBe(machine.mark);
      } else {
        expectWorked(result);
        expect(machine.clusterChanges(result.id)).toEqual([]);
        expect(machine.node!.id).toBe(OURS);
      }
    }
  });
}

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
