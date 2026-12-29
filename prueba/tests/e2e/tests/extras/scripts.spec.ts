import {spawn, type ChildProcess} from 'node:child_process';
import {chmodSync, existsSync, mkdirSync, renameSync, writeFileSync} from 'node:fs';
import {join} from 'node:path';
import {expect, test} from '@playwright/test';
import {execute} from '../checkout';
import {FalseMachine, NAME, PROGRAMS, type Script} from '../kubernetes/false-machine';
import {ROOT} from '../readme/readme';

/*
 * The scripts are two or three folders below the root (S64), and `.local/`, the lock and the mark of a cluster are still the ones of the root. With
 * the false programs of `false-machine.ts`, which knows the mark that the scripts gave before the move: it is only made of the path of the root.
 */
test.describe.configure({mode: 'parallel', timeout: 120_000});

const REFUSED = 'Another create or delete of this checkout is still running. Nothing was changed. Try again when it has ended.';
type Case = {script: Script; place: string; cluster: string; args: string[]};
const CASES: Case[] = [
  {script: 'cluster.sh', place: 'extras/deploy/cluster.sh', cluster: NAME, args: [NAME]},
  {script: 'environment.sh', place: 'extras/deploy/environment.sh', cluster: 'northgate-prod', args: ['prod']},
  {script: 'aks.sh', place: 'extras/deploy/aks/aks.sh', cluster: 'northgate-aks-prod', args: []},
];

let machine: FalseMachine | undefined;
let holder: ChildProcess | undefined;
test.beforeEach(() => {
  [machine, holder] = [undefined, undefined];
});
test.afterEach(async () => {
  holder?.kill('SIGKILL');
  await machine?.delete();
});

/** The machine with the script started from the home folder: a person can call it from anywhere. */
async function fromAnotherFolder({script, place, cluster}: Case): Promise<FalseMachine> {
  machine = await FalseMachine.start(script);
  machine.name = cluster;
  machine.install(...PROGRAMS, 'git');
  machine.publish();
  const file = join(machine.checkout.path, place);
  const real = file.replace(/\.sh$/, '-real.sh');
  renameSync(file, real);
  writeFileSync(file, `#!/bin/bash\ncd "$HOME" || exit 1\nexec "${real}" "$@"\n`);
  chmodSync(file, 0o755);
  return machine;
}

/** Another program with the lock on the folder of the checkout, as a script from before the move has it. */
async function lockCheckout(path: string): Promise<ChildProcess> {
  const child = spawn('/usr/bin/perl', ['-e', 'use Fcntl ":flock"; $| = 1; open(my $f, "<", $ARGV[0]) or die; flock($f, LOCK_EX | LOCK_NB) or die; print "held\n"; <STDIN>;', path],
    {stdio: ['pipe', 'pipe', 'inherit']});
  await new Promise<void>((done, fail) => {
    child.stdout.once('data', () => done());
    child.once('close', () => fail(new Error('the lock was not taken')));
  });
  return child;
}

const wrongFolders = ({checkout: {path}, home}: FalseMachine): string[] =>
  [join(path, 'extras/.local'), join(path, 'extras/deploy/.local'), join(home, '.local')].filter((folder) => existsSync(folder));

for (const one of CASES) {
  test(`S64_AC5 ${one.place} called from another folder finds the cluster and the files of before in .local/ of the root, and waits for the lock of the root`, async () => {
    const own = await fromAnotherFolder(one);
    const {path} = own.checkout;
    const local = join(path, '.local');
    mkdirSync(local, {recursive: true});
    const names = ['id', 'kubeconfig', 'log'].map((end) => `kind-${one.cluster}.${end}`);
    const left = () => names.filter((name) => existsSync(join(local, name)));
    names.forEach((name) => writeFileSync(join(local, name), ''));
    own.node = {id: 'a1'.repeat(32), mark: own.mark, isRunning: true, isPublished: true, port: own.port};

    holder = await lockCheckout(path);
    const refused = await own.run('delete', {args: one.args});
    expect(refused.code, refused.output).toBe(1);
    expect(refused.errors.trimEnd().split('\n').at(-1)).toBe(REFUSED);
    expect(own.node, 'the cluster while another script works').not.toBeNull();
    expect(left()).toEqual(names);

    const ended = new Promise((done) => holder!.once('close', done));
    holder.stdin!.end();
    await ended;
    const deleted = await own.run('delete', {args: one.args});
    expect(deleted.code, deleted.output).toBe(0);
    expect(own.node, deleted.output).toBeNull();
    expect(left(), 'files of the cluster').toEqual([]);
    expect(wrongFolders(own)).toEqual([]);
  });

  test(`S64_AC5 the usage of ${one.place} is a command that works in the root`, async () => {
    const wrong = await execute('/bin/bash', ['-c', `${one.place} help`], {cwd: ROOT});
    expect(wrong.code, wrong.output).toBe(2);
    expect(/^Usage: (\S+) /m.exec(wrong.output)?.[1]).toBe(one.place);
  });
}

test('S64_AC5 cluster.sh from another folder builds the three images from prueba/src/, gives the node the mark of the root, and writes only in its .local/', async () => {
  const own = await fromAnotherFolder(CASES[0]);
  const {path} = own.checkout;
  const created = await own.run('create');
  expect(created.code, created.output).toBe(0);
  const builds = own.calls(created.id).filter(({program, args}) => program === 'docker' && args[0] === 'build').map(({args}) => args.at(-1));
  expect(builds.sort()).toEqual(['backend', 'frontend', 'keycloak'].map((name) => join(path, 'prueba/src', name)));
  expect(own.node?.mark).toBe(own.mark);
  expect(['id', 'kubeconfig'].filter((end) => !existsSync(join(path, `.local/kind-${NAME}.${end}`))), 'files that are missing').toEqual([]);
  expect(wrongFolders(own)).toEqual([]);
});
