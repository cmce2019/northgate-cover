import {rmSync, writeFileSync} from 'node:fs';
import {join} from 'node:path';
import {expect, test} from '@playwright/test';
import {FalseMachine, NAME, PROGRAMS, type Call, type Ended, type Fault, type Node, type Script} from './false-machine';

/*
 * `agents` of extras/deploy/cluster.sh and of extras/deploy/environment.sh with false programs: see false-machine.ts. The passwords of the false cluster open
 * nothing. They are still compared as booleans, as everywhere: a failure of the same line with a real cluster would show them.
 */
test.describe.configure({mode: 'parallel', timeout: 120_000});

const ID = 'a1'.repeat(32);
const SECRET = 'northgate-passwords';
const [OF_ALBA, OF_BRUNO] = ['0a'.repeat(24), '0b'.repeat(24)];
const PASSWORDS = {DB_PASSWORD: '0c'.repeat(24), DB_APP_PASSWORD: '0d'.repeat(24), AGENT_A_PASSWORD: OF_ALBA, AGENT_B_PASSWORD: OF_BRUNO};
const ORIGIN = 'https://github.example/somebody/something.git';
const NO_DOCKER = 'Docker does not answer. Start it, or correct DOCKER_HOST, and run the command again. Nothing was changed.';
/** What a command says that asks for the lock of E06 and does not get it at once. */
const WAITS = /still running/;
/** No word of a node that is there, for the states without one. */
const NO_NODE = /^(?![\s\S]*(stopped|not running|remov))/i;

/** The same rules for both scripts, each with a name and a first port of its own. */
const COMMANDS: {script: Script; of: string; name: string; firstPort: number; usage: string}[] = [
  {script: 'cluster.sh', of: NAME, name: NAME, firstPort: 28080, usage: 'Usage: extras/deploy/cluster.sh create|delete|agents <name>'},
  {
    script: 'environment.sh', of: 'prod', name: 'northgate-prod', firstPort: 28280,
    usage: 'Usage: extras/deploy/environment.sh create|delete|agents <environment> [--cluster <name>] [--repository <address>]',
  },
];

let machine: FalseMachine;

async function start(script: Script, name: string): Promise<void> {
  machine = await FalseMachine.start(script);
  machine.name = name;
  machine.origin = ORIGIN;
  machine.remote = {refs: {'refs/heads/deployed/prod': 'c0'.repeat(20)}};
  const works = {sync: 'Synced', health: 'Healthy', phase: 'Succeeded', message: 'successfully synced'} as const;
  machine.argocd = {afterCreate: [{after: 500, status: works}], afterOperation: [{after: 500, status: works}]};
  machine.install(...PROGRAMS, 'git');
}
test.beforeEach(() => { machine = undefined!; });
test.afterEach(() => machine?.delete());

const node = (changed: Partial<Node> = {}): Node => ({id: ID, mark: machine.mark, isRunning: true, isPublished: true, port: machine.port, ...changed});

/** A cluster of this checkout that works. */
function withCluster(passwords: Partial<typeof PASSWORDS> = PASSWORDS): void {
  machine.node = node();
  machine.remember('');
  machine.cluster = {
    objects: {[`secret/${SECRET}`]: 'of the first create', 'configmap/northgate-address': 'of the first create'}, releases: [],
    namespaces: ['northgate'], secrets: {[SECRET]: passwords},
  };
}

const hasPassword = (text: string, passwords: string[] = Object.values(PASSWORDS)): boolean =>
  passwords.some((password) => [password, Buffer.from(password).toString('base64')].some((form) => text.includes(form)));

/** The two lines, exit 0 and nothing else, on neither output. */
function expectAgents(ended: Ended, alba = OF_ALBA, bruno = OF_BRUNO): void {
  expect(ended.code, `exit code of agents: ${ended.errors}`).toBe(0);
  expect(ended.stdout === `agent-a ${alba}\nagent-b ${bruno}\n`, 'exactly the two lines').toBe(true);
  expect(ended.errors).toBe('');
}

/** Whether a call only asks. Nothing else is allowed, also not a new access file by `kind`. */
const asks = ({program, args}: Call): boolean => {
  const words = args.filter((arg, i) => !arg.startsWith('-') && !['--kubeconfig', '--context', '--namespace', '-n', '--request-timeout'].includes(args[i - 1]));
  return {docker: /^(info|ps|inspect|container inspect|context inspect|version)\b/, kubectl: /^get\b/, git: /^hash-object\b/}[program]?.test(words.join(' ')) ?? false;
};

function expectOnlyAsked({id}: {id: string}): void {
  expect(machine.calls(id).filter((call) => !asks(call)).map((call) => `${call.program} ${call.args.join(' ')}`)).toEqual([]);
}

/** Nothing on the normal output, the reason on the other one, and exit 1. A text is the complete last line. */
function expectRefused(ended: Ended & {id: string}, ...reasons: (RegExp | string)[]): void {
  expect(ended.stdout === '', 'nothing on the normal output').toBe(true);
  expect(hasPassword(ended.errors), 'a password in the reason').toBe(false);
  expect(ended.code, ended.errors).toBe(1);
  for (const reason of reasons) {
    if (typeof reason === 'string') {
      // A program such as docker can say something before it.
      expect(ended.errors.trimEnd().split('\n').at(-1)).toBe(reason);
    } else {
      expect(ended.errors).toMatch(reason);
    }
  }
  // Not the text of a wrong command, of a create that has begun, or of a command that waits.
  expect(ended.errors).not.toMatch(/usage|did not finish|command not found|unbound variable|still running/i);
  expectOnlyAsked(ended);
}

for (const {script, of, name, firstPort, usage} of COMMANDS) {
  test.describe(script, () => {
    test.beforeEach(() => start(script, name));

    type Options = NonNullable<Parameters<FalseMachine['run']>[1]>;
    const withPort = (options: Options = {}): Options => ({args: [of], slot: String(machine.port - firstPort), ...options});
    const run = (command: string, options: Options = {}) => machine.run(command, withPort(options));

    test(`E21_AC3 agents of ${script} prints exactly the two agents with their passwords, and only reads`, async () => {
      withCluster();
      // It reads the cluster, so it needs no server of Git and no port.
      machine.remote = {refs: {}, isGone: true};
      machine.modes = {contexts: ['unix:///nobody/docker.sock']};
      const before = machine.files();
      // Without DOCKER_HOST a script asks which Docker is the active one.
      for (const env of [{}, {DOCKER_HOST: undefined}]) {
        const result = await run('agents', {env});
        expectAgents(result);
        expectOnlyAsked(result);
        expect(machine.files()).toEqual(before);
        const questions = machine.calls(result.id).filter(({program}) => program === 'kubectl').map(({args}) => args.join(' '));
        expect(questions.length, 'questions to the cluster').toBeGreaterThan(0);
        for (const question of questions) {
          expect(question).toMatch(new RegExp(`--kubeconfig[= ]${machine.local('kubeconfig')}( |$)`));
          expect(question).toMatch(new RegExp(`--context[= ]kind-${name}( |$)`));
        }
      }
      expect(machine.leftHomeAlone()).toBe(true);
    });

    test(`E21_AC3 agents of ${script} prints the two lines whatever the file of the ID says, and with a HARNESS_SLOT that is no number`, async () => {
      withCluster();
      for (const text of ['', `${ID}\n`, `${ID}\ndeleting\n`, `${'b2'.repeat(32)}\n`, 'any text\n', undefined]) {
        if (text === undefined) {
          rmSync(machine.local('id'));
        } else {
          writeFileSync(machine.local('id'), text);
        }
        const before = machine.files();
        const result = await run('agents');
        expectAgents(result);
        expectOnlyAsked(result);
        expect(machine.files()).toEqual(before);
      }
      expectAgents(await run('agents', {slot: 'abc'}));
      // The same slot is a mistake for a command that reads it.
      expect((await run('create', {slot: 'abc'})).code).toBe(2);
    });

    test(`E21_AC3 create of ${script} ends with how to see the passwords and the address, that command works, and nothing else prints one`, async () => {
      machine.publish();
      const [first, second] = [await run('create'), await run('create')];
      const passwords = machine.cluster.secrets![SECRET];
      expect(Object.keys(passwords).sort()).toEqual(Object.keys(PASSWORDS).sort());
      const texts = [first, second].map(({output}) => output);
      for (const {code, stdout, output} of [first, second]) {
        // First without the text, which could have a password.
        expect(hasPassword(output, Object.values(passwords)), 'create prints a password').toBe(false);
        expect(code, output).toBe(0);
        expect(stdout.trimEnd().split('\n').slice(-2)).toEqual([
          `Log in as agent-a or agent-b. extras/deploy/${script} agents ${of} shows their passwords.`,
          `Northgate Cover: http://localhost:${machine.port}`,
        ]);
      }
      expectAgents(await runNamed(first), passwords['AGENT_A_PASSWORD'], passwords['AGENT_B_PASSWORD']);

      // Also a create that goes wrong at its last question, which gives up after ten empty logs and not after 180 s, and the end of the cluster.
      machine.modes = {isLogEmpty: true};
      const failed = await run('create');
      expect(failed.code, 'exit code of a create whose gateway has no request in its log').toBe(1);
      expect(machine.calls(failed.id).filter(({args}) => args.includes('logs')).length, 'questions for the log').toBeGreaterThan(0);
      machine.modes = {};
      expect(failed.stdout).not.toContain('Log in as');
      const deleted = await run('delete');
      expect(deleted.code).toBe(0);
      expect(deleted.stdout).not.toContain('Log in as');
      texts.push(failed.output, deleted.output);
      expect(texts.filter((text) => hasPassword(text, Object.values(passwords))).length, 'outputs with a password').toBe(0);
    });

    // `agents` answers at once, with what is there in that moment. `refused` has words of the reason, and without it there are the two lines.
    const DURING: {what: string; command: 'create' | 'delete'; hasCluster: boolean; fault: Fault; refused?: RegExp[]}[] = [
      {what: 'kind begins to make the node', command: 'create', hasCluster: false, fault: {at: /^kind create cluster\b/, does: 'hold', when: 'before'}, refused: [new RegExp(name), /\bcreate\b/, NO_NODE]},
      {what: 'kind has made the node and no access file', command: 'create', hasCluster: false, fault: {at: /^kind create cluster\b/, does: 'hold', when: 'after'}, refused: [/\bcreate\b/]},
      {what: 'create asks the gateway for its log', command: 'create', hasCluster: true, fault: {at: /^kubectl .*\blogs\b/, does: 'hold', when: 'before'}},
      {what: 'delete is about to remove the node', command: 'delete', hasCluster: true, fault: {at: /^docker rm\b/, does: 'hold', when: 'before'}},
      {what: 'Docker removes the node', command: 'delete', hasCluster: true, fault: {at: /^docker rm\b/, does: 'hold', when: 'after'}, refused: [/remov/i, /\bcreate\b/]},
    ];
    for (const {what, command, hasCluster, fault, refused} of DURING) {
      test(`E21_AC3 agents of ${script} does not wait while ${what}`, async () => {
        machine.publish();
        if (hasCluster) {
          withCluster();
        }
        machine.modes = {removal: {running: 0, removing: 60, dead: 0}};
        const working = machine.start(command, withPort({fault}));
        await machine.held(working);
        const during = await run('agents');
        if (refused) {
          expectRefused(during, ...refused);
        } else {
          expectAgents(during);
          expectOnlyAsked(during);
        }
        expect(during.seconds, 'the 30 s of the lock').toBeLessThan(30);
        expect(working.hasEnded(), `${command} still runs`).toBe(false);
        machine.letGoOn(working);
        const ended = await working.ended;
        expect(ended.code, ended.output).toBe(0);
      });
    }

    test(`E21_AC3 create of ${script} does not wait while agents reads`, async () => {
      machine.publish();
      withCluster();
      const reading = machine.start('agents', withPort({fault: {at: /^kubectl .*\bget\b/, does: 'hold', when: 'before'}}));
      await machine.held(reading);
      const created = await run('create');
      expect(created.code, created.output).toBe(0);
      expect(created.output).not.toMatch(WAITS);
      expect(reading.hasEnded(), 'agents still runs').toBe(false);
      machine.letGoOn(reading);
      expectAgents(await reading.ended);
    });

    const notOurs = `A cluster named ${name} exists and this checkout did not create it. Nothing was changed. \
Use and delete it in the folder that created it. If that folder is gone: "The folder that created the cluster is gone" in extras/deploy/README.md.`;
    const removal = (state: 'removing' | 'dead') => ({running: 0, removing: 0, dead: 0, [state]: 3600, start: machine.now});
    /** What is wrong, and the reason that a person needs: the whole text, or words of it. */
    const REFUSED: Record<string, {change: () => void; reasons: (RegExp | string)[]}> = {
      'without a cluster': {
        change: () => { machine.node = null; machine.localFiles.forEach((file) => rmSync(join(machine.checkout.path, '.local', file))); },
        reasons: [new RegExp(name), /\bcreate\b/, NO_NODE],
      },
      'with a cluster that is gone, but whose files are still there': {change: () => { machine.node = null; }, reasons: [new RegExp(name), /\bcreate\b/, NO_NODE]},
      'with a cluster of another checkout': {change: () => { machine.node = node({mark: `/northgate-checkout-${'c'.repeat(40)}`}); }, reasons: [notOurs]},
      'with a cluster without the mark of a checkout': {change: () => { machine.node = node({mark: undefined}); }, reasons: [notOurs]},
      'with a stopped cluster of another checkout': {change: () => { machine.node = node({mark: undefined, isRunning: false}); }, reasons: [notOurs]},
      'when Docker does not answer': {change: () => { machine.isDockerGone = true; }, reasons: [NO_DOCKER]},
      'when the node is stopped': {change: () => { machine.node = node({isRunning: false}); }, reasons: [/stopped|not run/i, /\bcreate\b/]},
      'while Docker removes the node': {change: () => { machine.node = node({removal: removal('removing')}); }, reasons: [/remov/i, /\bcreate\b/]},
      'when Docker has only half removed the node': {change: () => { machine.node = node({removal: removal('dead')}); }, reasons: [/remov/i, /\bcreate\b/]},
      'without the access file': {change: () => rmSync(machine.local('kubeconfig')), reasons: [/access file/i, /\bcreate\b/]},
      'when the cluster never answers': {change: () => { machine.modes = {isClusterSilent: true}; }, reasons: [/Unable to connect to the server/, /\bcreate\b/]},
      'when create has not made the passwords yet': {change: () => { machine.cluster = {objects: {}, releases: []}; }, reasons: [/\bcreate\b/]},
      'when the password of agent-a is missing': {change: () => withCluster({...PASSWORDS, AGENT_A_PASSWORD: undefined}), reasons: [/\S/]},
      'when the password of agent-b is missing': {change: () => withCluster({...PASSWORDS, AGENT_B_PASSWORD: undefined}), reasons: [/\S/]},
      'when the password of agent-a is empty': {change: () => withCluster({...PASSWORDS, AGENT_A_PASSWORD: ''}), reasons: [/\S/]},
      'when the password of agent-b is empty': {change: () => withCluster({...PASSWORDS, AGENT_B_PASSWORD: ''}), reasons: [/\S/]},
      'without docker': {change: () => machine.uninstall('docker'), reasons: [/\bdocker\b/]},
      'without kubectl': {change: () => machine.uninstall('kubectl'), reasons: [/\bkubectl\b/]},
      'without git': {change: () => machine.uninstall('git'), reasons: [/\bgit\b/]},
    };
    for (const [when, {change, reasons}] of Object.entries(REFUSED)) {
      test(`E21_AC3 agents of ${script} prints no password, says why and exits 1 ${when}`, async () => {
        withCluster();
        // The same command works before.
        expectAgents(await run('agents'));
        change();
        const before = machine.files();
        const refused = await run('agents');
        expectRefused(refused, ...reasons);
        expect(machine.files()).toEqual(before);
        // It waits for nobody. Only a cluster that is silent gets 10 s for each of the five tries of kubectl.
        expect(refused.seconds).toBeLessThan(60);
      });
    }

    test(`E21_AC3 agents of ${script} never shows what a failed kubectl wrote on its normal output`, async () => {
      withCluster();
      expectAgents(await run('agents'));
      // The real one can write the whole Secret there, and then fail.
      expectRefused(await run('agents', {fault: {at: /^kubectl .*\bsecrets?\b/, does: 'fail', when: 'after'}}), /\bcreate\b/);
    });

    test(`E21_AC3 agents of ${script} needs neither kind nor helm, curl or perl`, async () => {
      withCluster();
      ['kind', 'helm', 'curl', 'perl'].forEach((program) => machine.uninstall(program));
      expectAgents(await run('agents'));
      // They are really missing.
      expect((await run('create')).errors).toMatch(/kind helm curl perl/);
    });

    test(`E21_AC3 agents of ${script} without a name says how it is used, and prints no password`, async () => {
      withCluster();
      const before = machine.files();
      const wrong = await run('agents', {args: []});
      expect(hasPassword(wrong.output), 'a password').toBe(false);
      expect(wrong.code, wrong.output).toBe(2);
      expect(wrong.stdout).toBe('');
      expect(wrong.errors.trimEnd().split('\n')).toEqual([usage, 'Nothing was changed.']);
      expectOnlyAsked(wrong);
      expect(machine.files()).toEqual(before);
      expectAgents(await run('agents'));
    });
  });
}

/** The command that the last lines of a create name, exactly as a person copies it. */
async function runNamed({stdout}: Ended): Promise<Ended & {id: string}> {
  const [, script, words] = /^Log in as agent-a or agent-b\. extras\/deploy\/(\S+) (.+) shows their passwords\.$/m.exec(stdout) ?? [];
  expect(words, 'the line of the login names a command').toBeDefined();
  const [command, ...args] = words.split(' ');
  return machine.run(command, {args, script: script as Script});
}

test('E21_AC3 create prod --cluster names a command with the same cluster, which works, and never repeats --repository', async () => {
  await start('environment.sh', NAME);
  machine.publish();
  const created = await machine.run('create', {args: ['prod', '--cluster', NAME, '--repository', ORIGIN]});
  expect(created.code, created.output).toBe(0);
  expect(created.stdout.trimEnd().split('\n').slice(-2)).toEqual([
    `Log in as agent-a or agent-b. extras/deploy/environment.sh agents prod --cluster ${NAME} shows their passwords.`,
    `Northgate Cover: http://localhost:${machine.port}`,
  ]);
  const {AGENT_A_PASSWORD: alba, AGENT_B_PASSWORD: bruno} = machine.cluster.secrets![SECRET];
  expectAgents(await runNamed(created), alba, bruno);
});

test('E21_AC3 agents dev needs no extras/deploy/argocd/dev.yaml: without a cluster it exits 1, and with one it prints the two lines', async () => {
  await start('environment.sh', 'northgate-dev');
  rmSync(join(machine.checkout.path, 'extras/deploy/argocd/dev.yaml'), {force: true});
  expectRefused(await machine.run('agents', {args: ['dev']}), /northgate-dev/, /\bcreate\b/, NO_NODE);
  withCluster();
  expectAgents(await machine.run('agents', {args: ['dev']}));
});

test('E21_AC3 agents staging says how environment.sh is used, because that is no environment', async () => {
  await start('environment.sh', 'northgate-staging');
  withCluster();
  const wrong = await machine.run('agents', {args: ['staging']});
  expect(hasPassword(wrong.output), 'a password').toBe(false);
  expect(wrong.code).toBe(2);
  expect(wrong.stdout).toBe('');
  expect(wrong.errors.trimEnd().split('\n')).toEqual([COMMANDS[1].usage, 'Nothing was changed.']);
  expect(machine.calls(wrong.id)).toEqual([]);
});
