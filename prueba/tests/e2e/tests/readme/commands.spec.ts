import {expect, test, type Page} from '@playwright/test';
import {randomUUID} from 'node:crypto';
import {appendFileSync, readFileSync, renameSync, writeFileSync} from 'node:fs';
import {join} from 'node:path';
import {Checkout, execute, ownSlot, type Result} from '../checkout';
import {header} from '../interface/pages';
import {passwordsOf, typeLogin} from '../login/login';
import {hideAgentPasswords} from '../login/own-copy-login';
import {expectRows, movementsTable} from '../policies/history';
import {issueButton} from '../policies/policies';
import {day, expectDetails, detail, QuoteForm} from '../quotes/quotes';
import {ReviewForm} from '../quotes/review';
import {commandBlocks, gitEnvironment, readme, statements} from './readme';

/*
 * The commands of the README in a clean checkout, in their order, as a reader copies them. They start in its root folder.
 * Everything is real, also Docker, except what would run all the tests again inside this one: verify.sh runs with tools
 * that do nothing, so only its arguments and its steps are proven, and direct calls to Maven, npm and Playwright that run tests
 * only prove their folder and that npm installed its packages before.
 */
// Slots + 100, + 200 and + 300 belong to other tests.
const SLOT = ownSlot + 400;
const PORT = 8080 + SLOT;
const NOTHING = 'NORTHGATE_README_NOTHING';

test.describe.configure({mode: 'serial', timeout: 20 * 60_000});
// Without a trace: the one of a failed test would have its tokens.
test.use({baseURL: `http://localhost:${PORT}`, trace: 'off'});

let checkout: Checkout;
let quotePath: string;
let policyPath: string;

test.beforeAll(async () => {
  checkout = new Checkout();
  await replaceTools();
  // The command that activates the hooks needs a repository of its own.
  for (const args of [['init', '--quiet'], ['add', '--all'], ['commit', '--quiet', '-m', 'Base']]) {
    const result = await execute('git', args, {cwd: checkout.path, env: environment()});
    expect(result.code, result.output).toBe(0);
  }
});

test.afterAll(async () => {
  try {
    const result = await checkout.run('run.sh', ['reset'], environment());
    expect(result.code, result.output).toBe(0);
  } finally {
    checkout.delete();
  }
});

test('S08_AC2 every command of the README works from a clean checkout', async () => {
  const blocks = commandBlocks(readme());
  expect(blocks.length).toBeGreaterThan(0);
  for (const block of blocks) {
    await test.step(block, async () => {
      // A reader may run only this block: it cannot use what another one installed or built. The passwords belong to the copy that runs.
      const clean = await execute('git', ['clean', '-ffdxq', '--exclude=/.local'], {cwd: checkout.path, env: environment()});
      expect(clean.code, clean.output).toBe(0);
      const result = await terminal(block);
      expect(result.code, `${block}\n${result.output}`).toBe(0);
    });
  }
  const calls = readFileSync(join(checkout.tools, 'verify-calls'), 'utf8').split('\n');
  expect(calls, 'a call of verify.sh without arguments').toContain('verify.sh');
});

test('S08_AC2 the creator cannot review the quote of the README, which says so with the message of the page', async ({page}) => {
  const started = await terminal('./run.sh');
  expect(started.code, started.output).toBe(0);

  await logInAsReader(page);
  const quote = new QuoteForm(page);
  await quote.open();
  await expectWorkingAs(page, 'Alba Marsh');
  await quote.fill('Readme Restaurant', 'Restaurant', '600000', day(0));
  await quote.create.click();
  await expectDetails(page, {'Business name': 'Readme Restaurant', Status: 'Waiting for review'});
  await expect(detail(page, 'Created by')).toContainText('Agent A');
  quotePath = new URL(page.url()).pathname;

  const review = new ReviewForm(page);
  await review.comment.fill('Seen on site');
  await review.approve.click();
  await expect(page.getByRole('alert')).toBeVisible();
  const message = (await page.getByRole('alert').innerText()).trim();
  expect(message).toBe('Another agent must review a quote that you created.');
  await expectDetails(page, {Status: 'Waiting for review'});

  expect(statements(readme()).join(' ')).toContain(message);
  // The quote that a reader needs to try it: a smaller one, or another type, would not wait for review.
  expect(statements(readme()).filter((text) => /restaurant/i.test(text) && /600[,.]?000/.test(text)).length).toBeGreaterThan(0);
});

test('S08_AC2 the command of the README starts it as another agent, who reviews and issues the quote', async ({page}) => {
  await startAsAnotherAgent();

  await logInAsReader(page);
  await page.goto(quotePath);
  await expectWorkingAs(page, 'Alba Marsh');
  await expectDetails(page, {'Business name': 'Readme Restaurant', Status: 'Waiting for review'});
  const review = new ReviewForm(page);
  await review.comment.fill('Seen on site');
  await review.approve.click();
  await expectDetails(page, {Status: 'Ready', Decision: 'Approved'});
  await expect(detail(page, 'Created by')).toContainText('Agent A');
  await expect(detail(page, 'Reviewed by')).toContainText('Agent B');

  await issueButton(page).click();
  await expect(page).toHaveURL(/\/policies\/[0-9a-f-]{36}$/);
  policyPath = new URL(page.url()).pathname;
  // 600,000 / 1,000 x 3.40, and 10% more above 500,000.
  await expectRows(movementsTable(page), ['Type', 'Amount'], [['Issue', '€2,244.00']]);
  await expect(movementsTable(page)).toContainText('Agent B');
});

test('S08_AC3 an endorsement above the thresholds is stored without a review, as the README says', async ({request}) => {
  const policy = await request.get(`/api/v1${policyPath}`);
  expect(policy.status(), await policy.text()).toBe(200);
  const changed = await request.post(`/api/v1${policyPath}/endorsements`, {
    headers: {'Idempotency-Key': randomUUID(), 'If-Match': policy.headers()['etag']},
    // Above both thresholds: 500,000 for a Restaurant and 1,000,000 for every type.
    data: {insuredValue: '1500000.00', effectiveDate: day(0), reason: 'New kitchen'},
  });
  expect(changed.ok(), await changed.text()).toBe(true);
  const {versions} = (await (await request.get(`/api/v1${policyPath}`)).json()) as {versions: {insuredValue: string}[]};
  expect(versions.map((version) => version.insuredValue)).toEqual(['600000.00', '1500000.00']);
});

test('S08_AC2 run.sh alone goes back to the first agent with the same data', async ({page}) => {
  const started = await terminal('./run.sh');
  expect(started.code, started.output).toBe(0);

  await logInAsReader(page);
  await page.goto(quotePath);
  await expectWorkingAs(page, 'Alba Marsh');
  await expectDetails(page, {'Business name': 'Readme Restaurant', Status: 'Issued', Decision: 'Approved'});
  await expect(detail(page, 'Reviewed by')).toContainText('Agent B');
  const quote = new QuoteForm(page);
  await quote.open();
  await quote.fill('Readme Office', 'Office', '10000', day(0));
  await quote.create.click();
  await expectDetails(page, {'Business name': 'Readme Office', Status: 'Ready'});
  await expect(detail(page, 'Created by')).toContainText('Agent A');
});

/** As the README says: the address that run.sh prints, and the password that `./run.sh agents` shows. */
async function logInAsReader(page: Page): Promise<void> {
  await page.goto('/');
  await typeLogin(page, 'agent-a', (await passwordsOf(`http://localhost:${PORT}`))['agent-a']);
  await expect(page.getByRole('heading', {name: 'Policies', exact: true})).toBeVisible();
}

/** Who the page says is working (S22_AC2): from E19 on the one who logged in, whatever agent the API is configured with. */
async function expectWorkingAs(page: Page, name: string): Promise<void> {
  await expect(header(page).getByText(`Working as ${name}`, {exact: true})).toBeVisible();
}

/** The line that a reader copies, and not one that this test knows. */
async function startAsAnotherAgent(): Promise<void> {
  const lines = commandBlocks(readme()).flatMap((block) => block.split('\n')).map((line) => line.trim())
    .filter((line) => !line.startsWith('#') && /\bNORTHGATE_AGENT_ID=/.test(line));
  expect(new Set(lines).size, `one command with another agent in ${JSON.stringify(lines)}`).toBe(1);
  const started = await terminal(lines[0]);
  expect(started.code, started.output).toBe(0);
}

/** Runs what a reader copied, in the root folder of the checkout. A failure shows the output, so the passwords of the agents are hidden in it. */
async function terminal(commands: string): Promise<Result> {
  // Another slot would start a copy that nobody removes.
  expect(commands).not.toContain('HARNESS_SLOT');
  const file = join(checkout.tools, 'terminal.sh');
  // This copy has another port: 8080 may be the application of the person who runs the tests.
  writeFileSync(file, `${commands.replace(/\b(localhost|127\.0\.0\.1):8080\b/g, `$1:${PORT}`)}\n`);
  return hideAgentPasswords(checkout.path, await execute('/bin/bash', ['-e', file], {cwd: checkout.path, env: environment()}));
}

function environment(): NodeJS.ProcessEnv {
  const chosen = Object.fromEntries(Object.entries(gitEnvironment()).filter(([name]) => !/^(NORTHGATE_|BASE_URL$)/.test(name)));
  return {
    ...chosen,
    PATH: `${checkout.tools}:${process.env.PATH}`,
    HARNESS_SLOT: String(SLOT),
    // Nothing of the person, and a command with --global fails instead of changing their configuration.
    GIT_CONFIG_GLOBAL: '/dev/null',
    GIT_CONFIG_NOSYSTEM: '1',
    GIT_AUTHOR_NAME: 'Test',
    GIT_AUTHOR_EMAIL: 'test@example.com',
    GIT_COMMITTER_NAME: 'Test',
    GIT_COMMITTER_EMAIL: 'test@example.com',
  };
}

async function replaceTools(): Promise<void> {
  const real = async (name: string) => (await execute('/bin/sh', ['-c', `command -v ${name}`])).stdout.trim();
  const calls = join(checkout.tools, 'verify-calls');
  appendFileSync(calls, '');
  const inVerify = `[ -z "\${${NOTHING}:-}" ] ||`;

  // Inside verify.sh there is no volume yet, and everything else works.
  checkout.replaceTool('docker', `${inVerify} { [ "$1 $2" != "volume inspect" ]; exit; }\nexec "${await real('docker')}" "$@"`);
  const installed = `{ [ -d node_modules ] || { echo "Run npm ci in $PWD first" >&2; exit 1; }; exit 0; }`;
  checkout.replaceTool('npm', `${inVerify} exit 0
case " $* " in " test "* | " t "* | " run test"* | " start "* | " run start"*) ${installed} ;; esac
exec "${await real('npm')}" "$@"`);
  checkout.replaceTool('npx', `${inVerify} exit 0
case " $* " in *" playwright "*) ${installed} ;; esac
exec "${await real('npx')}" "$@"`);

  // Added to the real script and not around it: Maven Wrapper looks for a program with the name of its own file.
  const maven = join(checkout.path, 'prueba/src/backend/mvnw');
  const script = readFileSync(maven, 'utf8');
  expect(script).toMatch(/^#!.*\n/);
  writeFileSync(maven, script.replace('\n', () => `
${inVerify} exit 0
for word in "$@"; do case "$word" in test | verify | package | install | *pitest* | spring-boot:run) exit 0 ;; esac; done
`));

  const verify = join(checkout.path, 'verify.sh');
  renameSync(verify, join(checkout.path, 'verify-real.sh'));
  checkout.writeScript(verify, `echo "verify.sh$([ $# -eq 0 ] || echo " $*")" >> "${calls}"
export ${NOTHING}=1
exec "$(dirname "$0")/verify-real.sh" "$@"`);
}
