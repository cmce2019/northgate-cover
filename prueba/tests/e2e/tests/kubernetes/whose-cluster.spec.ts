import {existsSync, readFileSync, writeFileSync} from 'node:fs';
import {join} from 'node:path';
import {expect, test} from '@playwright/test';
import {FalseMachine, PROGRAMS, type Ended, type Script, type Steps} from './false-machine';

/*
 * The clusters northgate-dev and northgate-prod belong to their environments, whichever script and option names them. With the false programs of
 * false-machine.ts, so nothing here can reach a cluster or Docker of this machine.
 */
test.describe.configure({mode: 'parallel', timeout: 120_000});

/** What each environment needs, and the words of `create` while its branch is missing. */
const OF = {
  dev: {firstPort: 28180, missing: 'version', source: 'main'},
  prod: {firstPort: 28280, missing: 'release', source: 'release'},
} as const;
type Environment = keyof typeof OF;
const BOTH = [['dev', 'prod'], ['prod', 'dev']] as const;
const COMMANDS = ['create', 'delete', 'agents'];
const ORIGIN = 'https://github.example/somebody/something.git';
/** Names of nobody: two that tests use, and some that only look like the one of the environment. */
const freeNames = (environment: Environment) =>
  ['northgate', 'northgate-e06', `northgate-${environment}2`, `northgate-${environment}-old`, `my-northgate-${environment}`, environment];
const SOON: Steps = [
  {after: 700, status: {sync: 'OutOfSync', health: 'Progressing', phase: 'Running'}}, {after: 1500, status: {sync: 'Synced', health: 'Healthy', phase: 'Succeeded'}},
];

let machine: FalseMachine;
test.beforeEach(async () => {
  machine = undefined!;
  machine = await FalseMachine.start('environment.sh');
  machine.install(...PROGRAMS, 'git');
  machine.origin = ORIGIN;
  machine.remote = {refs: {'refs/heads/deployed/dev': 'c0'.repeat(20), 'refs/heads/deployed/prod': 'c1'.repeat(20)}};
  machine.argocd = {afterCreate: SOON, afterOperation: SOON};
  // Development gets its file with E22. What is in it does not matter here.
  const [dev, prod] = ['dev', 'prod'].map((one) => join(machine.checkout.path, 'extras/deploy/argocd', `${one}.yaml`));
  if (!existsSync(dev)) {
    writeFileSync(dev, readFileSync(prod, 'utf8').replaceAll(/\bprod\b/g, 'dev'));
  }
});
test.afterEach(() => machine?.delete());

type Done = Ended & {id: string};
const slotFrom = (firstPort: number) => String(machine.port - firstPort);

async function expectWorks(command: string, args: string[], firstPort = 28080, script: Script = 'environment.sh'): Promise<void> {
  const done = await machine.run(command, {args, script, slot: slotFrom(firstPort)});
  expect(done.code, `${script} ${command} ${args.join(' ')}\n${done.errors}`).toBe(0);
  expect(machine.calls(done.id).map(({program}) => program), 'it asks Docker').toContain('docker');
}

/** The cluster of an environment, made with its own command. */
async function withClusterOf(environment: Environment): Promise<void> {
  machine.name = `northgate-${environment}`;
  machine.publish();
  await expectWorks('create', [environment], OF[environment].firstPort);
  expect(machine.node?.port).toBe(machine.port);
}

/** One line, exit 1, no question to any program, and the cluster and every file as before. */
async function expectRefused(script: Script, command: string, args: string[], line: string): Promise<void> {
  const before = {files: machine.files(), node: machine.node, cluster: machine.cluster};
  const where = `${script} ${command} ${args.join(' ')}`;
  // Without DOCKER_HOST a script asks which Docker is the active one, and that is a question too.
  const refused: Done = await machine.run(command, {args, script, env: {DOCKER_HOST: undefined}});
  expect(refused.errors, where).toBe(`${line}\n`);
  expect(refused.code, where).toBe(1);
  expect(refused.stdout, where).toBe('');
  expect(machine.calls(refused.id), `${where}: what it asked`).toEqual([]);
  expect({files: machine.files(), node: machine.node, cluster: machine.cluster}, where).toEqual(before);
}

/** A name of nobody is not refused: without such a cluster, delete has nothing to do and agents says that there is none. */
async function expectFree(script: Script, names: string[], argsFor: (name: string) => string[]): Promise<void> {
  for (const name of names) {
    machine.name = name;
    await expectWorks('delete', argsFor(name), undefined, script);
    const none = await machine.run('agents', {args: argsFor(name), script});
    expect(none.errors, `${script} agents ${name}`).toContain(`There is no cluster ${name}.`);
  }
}

for (const [environment, other] of BOTH) {
  test(`E21_AC6 environment.sh refuses the cluster of ${other} for ${environment} in every command before it asks Docker, and takes any name of nobody`, async () => {
    const [own, theirs] = [`northgate-${environment}`, `northgate-${other}`];
    await withClusterOf(other);
    for (const command of COMMANDS) {
      for (const args of [
        [environment, '--cluster', theirs],
        // The last one counts.
        [environment, '--cluster', own, '--cluster', theirs],
        [environment, '--cluster', theirs, '--repository', ORIGIN],
      ]) {
        await expectRefused('environment.sh', command, args, `The cluster ${theirs} belongs to the environment ${other}, not to ${environment}. Nothing was changed.`);
      }
    }
    // Its own environment may name it, and here too only the last one counts.
    await expectWorks('agents', [other, '--cluster', theirs]);
    await expectWorks('delete', [other, '--cluster', own, '--cluster', theirs]);
    expect(machine.node).toBeNull();

    await expectFree('environment.sh', freeNames(other), (name) => [environment, '--cluster', name]);
    machine.name = 'northgate';
    await expectWorks('create', [environment, '--cluster', 'northgate']);
    expect(machine.node).not.toBeNull();
  });

  test(`E21_AC6 cluster.sh refuses the cluster of ${environment} in every command before it asks Docker, and takes any name of nobody`, async () => {
    const own = `northgate-${environment}`;
    await withClusterOf(environment);
    for (const command of COMMANDS) {
      await expectRefused('cluster.sh', command, [own], `The cluster ${own} belongs to the environment ${environment}: use extras/deploy/environment.sh. Nothing was changed.`);
    }
    // The command that the message names works.
    await expectWorks('delete', [environment]);
    expect(machine.node).toBeNull();

    await expectFree('cluster.sh', freeNames(environment), (name) => [name]);
    machine.name = 'northgate-e06';
    await expectWorks('create', ['northgate-e06'], undefined, 'cluster.sh');
    expect(machine.node).not.toBeNull();
  });

  test(`E21_AC6 create ${environment} without its branch says that a green run of ${OF[environment].source} writes it, and changes nothing until it is there`, async () => {
    const {firstPort, missing, source} = OF[environment];
    // The other environment has its branch, and the name of this one is also in places that are no branch.
    const others = {[`refs/heads/deployed/${other}`]: 'c0'.repeat(20), [`refs/tags/deployed/${environment}`]: 'c2'.repeat(20), 'refs/heads/main': 'c3'.repeat(20)};
    // The words come from the environment, and not from the name of the cluster.
    for (const [name, more, first] of [[`northgate-${environment}`, [], firstPort], ['northgate', ['--cluster', 'northgate'], 28080]] as const) {
      machine.name = name;
      machine.remote = {refs: others};
      const before = machine.files();
      const none = await machine.run('create', {args: [environment, ...more], slot: slotFrom(first)});
      expect(none.errors).toBe(`There is no ${missing} yet: ${ORIGIN} has no branch deployed/${environment}. The job deploy of a green run of ${source} writes it. Nothing was changed.\n`);
      expect(none.code).toBe(1);
      expect(machine.changes(none.id)).toEqual([]);
      expect(machine.files()).toEqual(before);
      expect(machine.node).toBeNull();
    }
    machine.remote = {refs: {...others, [`refs/heads/deployed/${environment}`]: 'c1'.repeat(20)}};
    await withClusterOf(environment);
  });
}
