import {expect, test} from '@playwright/test';
import {spawn} from 'node:child_process';
import {randomUUID} from 'node:crypto';
import {readdirSync, readFileSync, writeFileSync} from 'node:fs';
import {join, resolve} from 'node:path';
import {docker, dockerLines, execute, type Result} from '../checkout';
import {Containers} from '../errors/container-logs';
import {expectProblem} from '../errors/problem';
import {byName} from '../order';
import {day} from '../quotes/quotes';
import {
  AGENT_NAMES, AGENTS, authorization, DISCOVERY, expectAccessToken, expectDiscovery, forgetTokens, login, LoginPage, OIDC, passwordsOf, type Tokens,
} from './login';

/** A copy of the application that these tests may break. */
export type Copy = {url: string; folder: () => string; run: (...args: string[]) => Promise<Result>; project: () => Promise<string>};

type Container = {
  Id: string;
  Name: string;
  Config: {User: string; Image: string; Env: string[]; Labels: Record<string, string>};
  HostConfig: {ReadonlyRootfs: boolean; Memory: number; LogConfig: unknown};
  State: {Status: string; StartedAt: string};
};

const ROOT = resolve(__dirname, '../../../../..');
/** Takes the place of a password of an agent in the output of run.sh, so that no failure shows one. */
export const HIDDEN = '<password of an agent>';

export function hideAgentPasswords(folder: string, result: Result): Result {
  let files: string[] = [];
  try {
    files = readdirSync(join(folder, '.local'));
  } catch {
    // Before the first start.
  }
  const passwords = files.flatMap((name) =>
    [...readFileSync(join(folder, '.local', name), 'utf8').matchAll(/^AGENT_\w+=(.+)$/gm)].map(([, value]) => value));
  const hide = (text: string) => passwords.reduce((rest, password) => rest.replaceAll(password, HIDDEN), text);
  return {code: result.code, stdout: hide(result.stdout), output: hide(result.output)};
}

/** While two copies run. */
export function loginTestsOfTwoCopies(a: Copy, b: Copy): void {
  test('E18_AC2 both agents log in to both copies, and each token names its own copy', async () => {
    for (const copy of [a, b]) {
      const passwords = await passwordsOf(copy.url);
      for (const agent of AGENT_NAMES) {
        await expectAccessToken(copy.url, agent, await login(copy.url, agent, passwords[agent]));
      }
    }
  });

  test('E18_AC4 agents shows the passwords of its own copy, which the other copy does not accept', async () => {
    const [ofA, ofB] = [await passwordsOf(a.url), await passwordsOf(b.url)];
    expect(new Set([...Object.values(ofA), ...Object.values(ofB)]).size, 'different passwords').toBe(4);
    for (const copy of [a, b]) {
      // run() hides the passwords of both copies. Exact values, without Docker: agents.spec.ts.
      const {code, output} = await copy.run('agents');
      expect(code, output).toBe(0);
      expect(output).toBe(`agent-a ${HIDDEN}\nagent-b ${HIDDEN}\n`);
    }
    const page = new LoginPage(b.url);
    await page.open();
    expect(await page.submit('agent-a', ofA['agent-a'])).toEqual({status: 200, location: undefined, hasForm: true});
  });
}

/** With one copy, whose Keycloak is stopped and replaced. */
export function loginTestsOfOneCopy(copy: Copy): void {
  async function containers(...services: string[]): Promise<Container[]> {
    const ids = await dockerLines('ps', '--all', '--quiet', '--no-trunc', '--filter', `label=com.docker.compose.project=${await copy.project()}`);
    const all = JSON.parse(await docker('inspect', ...ids)) as Container[];
    return all.filter((c) => services.length === 0 || services.includes(serviceOf(c)));
  }

  async function keycloak(): Promise<Container> {
    const found = await containers('keycloak');
    // Only the number: a container has its variables, and two of them are passwords.
    expect(found.length, 'containers of Keycloak').toBe(1);
    return found[0];
  }

  /** run.sh, whose output never has a password of an agent. */
  async function start(): Promise<void> {
    const {code, output} = await copy.run();
    expect(code, output).toBe(0);
    expect(output).not.toContain(HIDDEN);
  }

  const starts = async (...services: string[]) =>
    (await containers(...services)).map((c) => `${c.Name} ${c.Id} ${c.State.StartedAt}`).sort(byName);

  test('E18_AC6 the container of Keycloak has the limits of the others and at most 512 MB', async () => {
    const {Config, HostConfig} = await keycloak();
    expect(['', '0', 'root'], 'its user').not.toContain(Config.User.split(':')[0]);
    expect(HostConfig.ReadonlyRootfs, 'read-only root').toBe(true);
    expect(HostConfig.Memory, 'its memory limit').toBeGreaterThan(0);
    expect(HostConfig.Memory).toBeLessThanOrEqual(512 * 1024 * 1024);
    expect(HostConfig.LogConfig).toEqual({Type: 'json-file', Config: {'max-size': '10m', 'max-file': '3'}});
  });

  test('E18_AC4 E18_AC6 passwords, tokens and codes are in no log, process, variable, image or file of Git', async () => {
    const passwords = await passwordsOf(copy.url);
    const typed = `marker-${randomUUID()}`;
    const tokens: Tokens[] = [];
    for (const agent of AGENT_NAMES) {
      tokens.push(await login(copy.url, agent, passwords[agent]));
    }
    const refused = async (username: string, password: string) => {
      const page = new LoginPage(copy.url);
      await page.open();
      expect(await page.submit(username, password)).toEqual({status: 200, location: undefined, hasForm: true});
    };
    await refused('agent-a', typed);
    await refused(typed, 'nothing');
    // A person who types the password where the user name goes.
    await refused(passwords['agent-b'], 'nothing');

    // The names of the secrets, and never their values: these are what a failure shows.
    const ofAgents = {'password of agent-a': passwords['agent-a'], 'password of agent-b': passwords['agent-b']};
    const secrets: Record<string, string> = {...ofAgents, 'what a person typed': typed};
    tokens.forEach((one, i) => Object.entries(one).forEach(([kind, value]) => (secrets[`${kind} of ${AGENT_NAMES[i]}`] = value)));
    const found = (where: string, text: string, values: Record<string, string> = secrets) =>
      Object.entries(values).filter(([, value]) => text.includes(value)).map(([name]) => `${where}: ${name}`);

    // The logs are complete for the requests above.
    await (await Containers.of(Number(new URL(copy.url).port))).complete();
    const all = await containers();
    expect(new Set(all.map(serviceOf))).toEqual(new Set(['db', 'migrations', 'api', 'web', 'keycloak']));
    for (const c of all) {
      const log = await execute('docker', ['logs', c.Id]);
      expect(log.code, `docker logs ${c.Name}`).toBe(0);
      expect(log.output.length, `size of the log of ${c.Name}`).toBeGreaterThan(0);
      expect(found(`log of ${c.Name}`, log.output)).toEqual([]);
      expect(log.output.includes('eyJ'), `the log of ${c.Name} has something like a token`).toBe(false);
      if (serviceOf(c) === 'keycloak') {
        const people = AGENT_NAMES.flatMap((agent) => [agent, AGENTS[agent].name, ...AGENTS[agent].name.split(' ')]);
        // Whole words: "field" is a word of its messages.
        expect(people.filter((name) => new RegExp(String.raw`\b${name}\b`).test(log.output)), 'agents in the log of Keycloak').toEqual([]);
      }
      if (c.State.Status === 'running') {
        expect(found(`processes of ${c.Name}`, await docker('top', c.Id, '-eo', 'pid,args'))).toEqual([]);
      }
      expect(found(`variables of ${c.Name}`, c.Config.Env.join('\n')))
        .toEqual(serviceOf(c) === 'keycloak' ? found(`variables of ${c.Name}`, Object.values(ofAgents).join('\n')) : []);
    }

    for (const image of new Set(all.map((c) => c.Config.Image))) {
      const layers = await docker('image', 'history', '--no-trunc', '--format', '{{.CreatedBy}}', image);
      expect(found(`image ${image}`, layers + (await docker('image', 'inspect', image)))).toEqual([]);
    }
    // The search proves itself: the realm has the ID of an agent.
    const files = await grepIn((await keycloak()).Id, [...Object.values(ofAgents), AGENTS['agent-a'].sub]);
    expect(files).toEqual(['/opt/keycloak/data/import/northgate-realm.json']);

    const sources = readdirSync(copy.folder(), {recursive: true, withFileTypes: true})
      .filter((entry) => entry.isFile()).map((entry) => join(entry.parentPath, entry.name))
      .filter((path) => !path.startsWith(join(copy.folder(), '.local')));
    expect(sources.length).toBeGreaterThan(100);
    expect(sources.flatMap((path) => found(path, readFileSync(path, 'latin1'), ofAgents))).toEqual([]);
    const git = Object.fromEntries(Object.entries(process.env).filter(([name]) => !name.startsWith('GIT_')));
    expect((await execute('git', ['check-ignore', '--quiet', '.local/any.env'], {cwd: ROOT, env: git})).code, 'Git ignores .local').toBe(0);
  });

  test('E18_AC6 with Keycloak stopped only the login answers 503, and run.sh repairs it', async ({page}) => {
    test.setTimeout(10 * 60_000);
    const before = await starts('db', 'api');
    const marker = `marker-${randomUUID()}`;
    // Nobody can log in later. Both API instances read the keys now: Nginx sends the requests to them in turn.
    forgetTokens();
    const alba = await authorization(copy.url);
    for (let request = 1; request <= 6; request++) {
      expect(await answerTo('/api/v1/agent', alba), `request ${request} of 6`).toMatchObject({status: 200});
    }
    await docker('stop', (await keycloak()).Id);

    for (let request = 1; request <= 5; request++) {
      expectProblem(await answerTo(DISCOVERY), 503, 'SERVICE_UNAVAILABLE');
    }
    // The address of a login has its code after the `?`.
    expectProblem(await answerTo(`${OIDC}/auth?code=${marker}`), 503, 'SERVICE_UNAVAILABLE');
    for (let request = 1; request <= 20; request++) {
      expect(await answerTo('/api/v1/health'), `health check ${request} of 20`).toMatchObject({status: 200});
    }
    await createQuote('No Login Shop', alba);
    await page.goto(copy.url);
    await expect(page.getByText('Service: available')).toBeVisible({timeout: 10_000});
    const logs = await (await Containers.of(Number(new URL(copy.url).port))).complete();
    expect(logs.linesWith({'the text after the ?': marker})).toEqual([]);

    await start();
    await expectDiscovery(copy.url);
    await login(copy.url, 'agent-a', (await passwordsOf(copy.url))['agent-a']);
    expect(await starts('db', 'api'), 'the API and the database were not restarted').toEqual(before);
  });

  test('E18_AC4 a copy with a password file from before this story keeps its data and gets agents who can log in', async () => {
    test.setTimeout(10 * 60_000);
    const file = join(copy.folder(), '.local', `${await copy.project()}.env`);
    const old = readFileSync(file, 'utf8').replace(/^AGENT_.*\n/gm, '');
    expect(old.trimEnd().split('\n').map((line) => line.replace(/=.*/, ''))).toEqual(['DB_PASSWORD', 'DB_APP_PASSWORD']);
    const before = await passwordsOf(copy.url);
    const quote = await createQuote('Older Than The Login', await authorization(copy.url));
    writeFileSync(file, old);

    await start();

    const kept = await answerTo(`/api/v1/quotes/${quote.id}`, await authorization(copy.url));
    expect(kept.status, kept.body).toBe(200);
    expect(JSON.parse(kept.body), 'the quote from before').toEqual(quote);
    expect(readFileSync(file, 'utf8').startsWith(old), 'the lines from before are the same').toBe(true);
    const after = await passwordsOf(copy.url);
    for (const agent of AGENT_NAMES) {
      expect(after[agent] === before[agent], `the password of ${agent} is a new one`).toBe(false);
      await expectAccessToken(copy.url, agent, await login(copy.url, agent, after[agent]));
    }
  });

  async function createQuote(businessName: string, agent: Record<string, string>): Promise<{id: string}> {
    const created = await fetch(`${copy.url}/api/v1/quotes`, {
      method: 'POST', headers: {'Content-Type': 'application/json', ...agent},
      body: JSON.stringify({businessName, businessType: 'RETAIL_SHOP', insuredValue: '300000.00', startDate: day(1)}),
    });
    const body = await created.text();
    expect(created.status, body).toBe(201);
    return JSON.parse(body) as {id: string};
  }

  async function answerTo(path: string, headers: Record<string, string> = {}) {
    const response = await fetch(copy.url + path, {headers, redirect: 'manual', signal: AbortSignal.timeout(15_000)});
    return {status: response.status, headers: Object.fromEntries(response.headers), body: await response.text()};
  }
}

/** After a reset and a new start of a copy. The exact `sub` is the one that the tokens had before it. */
export function loginTestsAfterReset(copy: Copy): void {
  for (const agent of AGENT_NAMES) {
    test(`E18_AC2 ${agent} has the same sub after a reset and a new start`, async () => {
      await expectAccessToken(copy.url, agent, await login(copy.url, agent, (await passwordsOf(copy.url))[agent]));
    });
  }
}

/** The files of the image that have one of the texts. They go through the input: an argument would be in the process list. */
function grepIn(container: string, texts: string[]): Promise<string[]> {
  return new Promise((done, fail) => {
    const search = spawn('docker', ['exec', '-i', container, 'grep', '-rlF', '-f', '/dev/stdin', '/opt', '/etc', '/home', '/var'],
      {stdio: ['pipe', 'pipe', 'ignore']});
    let output = '';
    search.stdout.setEncoding('utf8').on('data', (chunk: string) => (output += chunk));
    search.on('error', fail).on('close', () => done(output.split('\n').filter(Boolean).sort(byName)));
    search.stdin.end(`${texts.join('\n')}\n`);
  });
}

function serviceOf(container: Container): string {
  return container.Config.Labels['com.docker.compose.service'];
}
