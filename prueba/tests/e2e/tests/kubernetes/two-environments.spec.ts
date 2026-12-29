import {chmodSync, existsSync, rmSync, writeFileSync} from 'node:fs';
import {join} from 'node:path';
import {expect, test} from '@playwright/test';
import {FalseMachine, PROGRAMS, type Ended, type Steps} from './false-machine';

/*
 * extras/deploy/environment.sh for development and production in one checkout, with the false programs of environment.spec.ts and the files of the
 * checkout as they are. What `create` and `delete` do in any environment is tested there. Here is that one never reaches the other.
 */
test.describe.configure({mode: 'parallel', timeout: 120_000});

const FIRST_PORT = {dev: 28180, prod: 28280} as const;
type Environment = keyof typeof FIRST_PORT;
const BOTH = [['dev', 'prod'], ['prod', 'dev']] as const;
const SOON: Steps = [
  {after: 700, status: {sync: 'OutOfSync', health: 'Progressing', phase: 'Running'}}, {after: 1500, status: {sync: 'Synced', health: 'Healthy', phase: 'Succeeded'}},
];

const machines: FalseMachine[] = [];
test.afterEach(async () => {
  const all = machines.splice(0);
  const forbidden = all.flatMap((machine) => machine.forbiddenCalls());
  await Promise.all(all.map((machine) => machine.delete()));
  expect(forbidden, 'only delete deletes a node, and always by its ID').toEqual([]);
});

/** A machine without a cluster, whose server of Git has both branches. */
async function start(environment: Environment): Promise<FalseMachine> {
  const machine = await FalseMachine.start('environment.sh');
  machines.push(machine);
  machine.install(...PROGRAMS, 'git');
  machine.origin = 'https://github.example/somebody/something.git';
  use(machine, environment);
  return machine;
}

/** From now on the programs know the cluster of this environment. */
function use(machine: FalseMachine, environment: Environment): void {
  machine.name = `northgate-${environment}`;
  machine.remote = {refs: Object.fromEntries(['main', 'release', 'deployed/dev', 'deployed/prod'].map((branch, index) => [`refs/heads/${branch}`, `c${index}`.repeat(20)]))};
  machine.argocd = {afterCreate: SOON, afterOperation: SOON};
}

const run = (machine: FalseMachine, command: string, environment: Environment) =>
  machine.run(command, {args: [environment], slot: String(machine.port - FIRST_PORT[environment])});

function expectWorked(ended: Ended): void {
  expect(ended.code, ended.output).toBe(0);
}

/** Each call with what it got through its standard input. */
const saidBy = (machine: FalseMachine, id: string): string[] =>
  [...machine.calls(id).map(({program, args}) => `${program} ${args.join(' ')}`), ...machine.inputs(id)];

/** Every way to name the cluster, a file or the branch of an environment. */
const about = (environment: Environment) => new RegExp(`(northgate-|deployed/|overlays/|argocd/)${environment}\\b`);

/** The calls that need a cluster, and do not name the one of this environment. A container can also be named by its ID, which Docker gave. */
function withoutCluster(machine: FalseMachine, id: string, environment: Environment): string[] {
  const asksForAll = (line: string) => /^(docker (info|version|context|pull|image inspect kindest\/)|kind version|helm version|kubectl version|git )/.test(line);
  return machine.calls(id).map(({program, args}) => `${program} ${args.join(' ')}`)
    .filter((line) => !asksForAll(line) && !line.includes(`northgate-${environment}`) && !/^docker .*\b[0-9a-f]{64}\b/.test(line));
}

/**
 * The two questions that `create` asks again until the answer is there: whether the node is ready, and the log of the gateway. How often
 * depends on the speed of this computer, so the same one directly after itself counts once. Every other call counts each time.
 */
const ASKED_AGAIN = /^kubectl .*\b(wait .*=condition=Ready .*\bnode\/|logs .*\/gateway-name=)/;
const withoutRepeats = (calls: string[]): string[] => calls.filter((call, index) => !(call === calls[index - 1] && ASKED_AGAIN.test(call)));

test('E22_AC1 create dev does exactly what create prod does, with its own cluster, branch and files, and neither names the other environment', async () => {
  const done = await Promise.all((['dev', 'prod'] as const).map(async (environment) => {
    const machine = await start(environment);
    machine.publish();
    const created = await run(machine, 'create', environment);
    expectWorked(created);
    expect(created.stdout.trimEnd().split('\n').at(-1)).toBe(`Northgate Cover: http://localhost:${machine.port}`);
    expect(withoutCluster(machine, created.id, environment)).toEqual([]);
    const said = saidBy(machine, created.id);
    expect(said.filter((one) => about(environment === 'dev' ? 'prod' : 'dev').test(one))).toEqual([]);
    expect(said.join('\n')).toContain(`targetRevision: deployed/${environment}\n    path: deploy/overlays/${environment}\n`);
    expect(machine.localFiles).toContain(`kind-northgate-${environment}.kubeconfig`);
    // What is different by itself: the folder and the port of this test, and the ID of the node.
    const common = (text: string) => text.replaceAll(machine.mark, '<mark>').replaceAll(machine.checkout.path, '<checkout>').replaceAll(String(machine.port), '<port>')
      .replaceAll(machine.node!.id, '<node>').replaceAll(/(northgate-|deployed\/|overlays\/|argocd\/|environment )(dev|prod)\b/g, '$1<environment>');
    return [...withoutRepeats(machine.changes(created.id)), ...machine.inputs(created.id)].map(common);
  }));
  expect(done[0].length).toBeGreaterThan(8);
  expect(done[0]).toEqual(done[1]);
});

for (const [environment, other] of BOTH) {
  test(`E22_AC1 the port of create ${environment} is ${FIRST_PORT[environment]} + HARNESS_SLOT`, async () => {
    const machine = await start(environment);
    // Nothing listens, whatever this machine really has at these two ports.
    const curl = join(machine.checkout.tools, 'curl');
    rmSync(curl, {force: true});
    writeFileSync(curl, '#!/bin/bash\nexit 7\n');
    chmodSync(curl, 0o755);
    for (const slot of [0, 5]) {
      // The port is the one of the node, so nothing after it is needed.
      const created = await machine.run('create', {args: [environment], slot: String(slot), fault: {at: /^helm /, does: 'fail', when: 'before'}});
      expect(created.code).not.toBe(0);
      expect(machine.node?.port, created.output).toBe(FIRST_PORT[environment] + slot);
      machine.node = null;
    }
  });

  test(`E22_AC1 create ${environment} creates nothing while the repository has only the branch of ${other}`, async () => {
    const machine = await start(environment);
    machine.remote = {refs: {'refs/heads/main': 'c1'.repeat(20), [`refs/heads/deployed/${other}`]: 'c0'.repeat(20)}};
    const before = machine.files();
    const refused = await run(machine, 'create', environment);
    expect(refused.code).not.toBe(0);
    expect(refused.output).toContain(`no branch deployed/${environment}`);
    expect(refused.output).not.toMatch(about(other));
    expect(machine.changes(refused.id)).toEqual([]);
    expect(machine.files()).toEqual(before);
    // With its branch the same command works.
    machine.publish();
    use(machine, environment);
    expectWorked(await run(machine, 'create', environment));
  });

  test(`E22_AC3 with both clusters in one checkout, delete ${environment} deletes only its own, and ${other} keeps its cluster, access and passwords`, async () => {
    const machine = await start(other);
    machine.publish();
    expectWorked(await run(machine, 'create', other));
    // A false Docker knows one cluster, so each one has its own. The checkout and its files are the same.
    const dockerOfOther = machine.state;
    const filesOfOther = () => Object.fromEntries(Object.entries(machine.files()).filter(([path]) => path.includes(`kind-northgate-${other}.`)));
    const before = {files: filesOfOther(), node: machine.node, cluster: machine.cluster};
    expect(Object.keys(before.files).map((path) => path.split('.').at(-1))).toEqual(expect.arrayContaining(['id', 'kubeconfig']));

    machine.name = `northgate-${environment}`;
    await machine.useDocker(environment);
    use(machine, environment);
    const created = await run(machine, 'create', environment);
    expectWorked(created);
    const node = machine.node!;
    const secret = 'secret/northgate-passwords';
    expect(machine.cluster.objects[secret], 'a password of its own').toBeDefined();
    expect(machine.cluster.objects[secret] === before.cluster.objects[secret], 'the same passwords in both').toBe(false);
    expect(existsSync(machine.local('kubeconfig'))).toBe(true);

    const deleted = await run(machine, 'delete', environment);
    expectWorked(deleted);
    expect(machine.node).toBeNull();
    expect(machine.localFiles).toEqual([]);
    expect(machine.changes(deleted.id).filter((line) => line.startsWith('docker rm'))).toEqual([expect.stringContaining(node.id)]);
    for (const {id} of [created, deleted]) {
      expect(saidBy(machine, id).filter((one) => about(other).test(one))).toEqual([]);
      expect(withoutCluster(machine, id, environment)).toEqual([]);
    }

    await machine.useDocker('state');
    expect(machine.state).toBe(dockerOfOther);
    expect({files: filesOfOther(), node: machine.node, cluster: machine.cluster}).toEqual(before);
  });
}
