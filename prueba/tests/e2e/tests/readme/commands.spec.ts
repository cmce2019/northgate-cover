import {expect, test, type Page} from '@playwright/test';
import {randomUUID} from 'node:crypto';
import {appendFileSync, readFileSync, renameSync, writeFileSync} from 'node:fs';
import {join} from 'node:path';
import {Checkout, dockerLines, execute, ownSlot, type Result} from '../checkout';
import {header} from '../interface/pages';
import {authorization, logIn, passwordsOf, typeLogin} from '../login/login';
import {hideAgentPasswords} from '../login/own-copy-login';
import {column, expectRows, movementsTable} from '../policies/history';
import {issueButton} from '../policies/policies';
import {day, expectDetails, detail, QuoteForm, shown} from '../quotes/quotes';
import {OWN_QUOTE_SENTENCE, ReviewForm} from '../quotes/review';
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
const COPY = `http://localhost:${PORT}`;
const NOTHING = 'NORTHGATE_README_NOTHING';
const DEMO = './run.sh demo';

test.describe.configure({mode: 'serial', timeout: 20 * 60_000});
// Without a trace: the one of a failed test would have its tokens.
test.use({baseURL: COPY, trace: 'off'});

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

test('S08_AC2 S09_AC1 S09_AC5 every command of the README works from a clean checkout, and only run.sh demo adds data', async ({page}) => {
  const blocks = commandBlocks(readme());
  expect(blocks.length).toBeGreaterThan(0);
  expect(blocks, 'the command that adds the demo data').toContain(DEMO);
  for (const block of blocks) {
    await test.step(block, async () => {
      if (block === DEMO) {
        // The copy that the commands before started.
        await expectNoData(page);
      }
      const before = day(0);
      // A reader may run only this block: it cannot use what another one installed or built. The passwords belong to the copy that runs.
      const clean = await execute('git', ['clean', '-ffdxq', '--exclude=/.local'], {cwd: checkout.path, env: environment()});
      expect(clean.code, clean.output).toBe(0);
      const result = await terminal(block);
      expect(result.code, `${block}\n${result.output}`).toBe(0);
      if (block === DEMO) {
        expect(lastLine(result), result.output).toBe('Demo data added.');
        await expectDemoData(page, before);
      }
    });
  }
  const calls = readFileSync(join(checkout.tools, 'verify-calls'), 'utf8').split('\n');
  expect(calls, 'a call of verify.sh without arguments').toContain('verify.sh');
});

test('S08_AC2 the creator cannot review the quote of the README, which has the sentence of the page', async ({page, request}) => {
  const started = await terminal('./run.sh');
  expect(started.code, started.output).toBe(0);

  await logInAsReader(page);
  const quote = new QuoteForm(page);
  await quote.open();
  await expectWorkingAs(page, 'Alba Marsh');
  await quote.fill('Readme Restaurant', 'Restaurant', '600000', day(0));
  await quote.create.click();
  await expectDetails(page, {'Business name': 'Readme Restaurant', Status: 'Waiting for review'});
  await expect(detail(page, 'Created by')).toContainText('Alba Marsh');
  quotePath = new URL(page.url()).pathname;

  await expect(page.getByText(OWN_QUOTE_SENTENCE, {exact: true})).toBeVisible();
  await new ReviewForm(page).expectAbsent();
  const refused = await request.post(`/api/v1${quotePath}/review`, {
    headers: await authorization(COPY), data: {decision: 'APPROVED', comment: 'Seen on site'},
  });
  expect(refused.status(), await refused.text()).toBe(422);
  expect(((await refused.json()) as {code: string}).code).toBe('REVIEWER_IS_CREATOR');
  await page.reload();
  await expectDetails(page, {Status: 'Waiting for review'});

  expect(statements(readme()).join(' ')).toContain(OWN_QUOTE_SENTENCE);
  // The quote that a reader needs to try it: a smaller one, or another type, would not wait for review.
  expect(statements(readme()).filter((text) => /restaurant/i.test(text) && /600[,.]?000/.test(text)).length).toBeGreaterThan(0);
});

test('S08_AC2 E04_AC5 another agent logs in, as the README says, and reviews and issues the quote', async ({page}) => {
  await logInAsReader(page);
  await expectWorkingAs(page, 'Alba Marsh');
  await header(page).getByRole('button', {name: 'Log out', exact: true}).click();
  await typeLogin(page, 'agent-b', (await passwordsOf(COPY))['agent-b']);
  await expectWorkingAs(page, 'Bruno Field');
  await page.goto(quotePath);
  await expectWorkingAs(page, 'Bruno Field');
  await expectDetails(page, {'Business name': 'Readme Restaurant', Status: 'Waiting for review'});
  const review = new ReviewForm(page);
  await review.comment.fill('Seen on site');
  await review.approve.click();
  await expectDetails(page, {Status: 'Ready', Decision: 'Approved'});
  await expect(detail(page, 'Created by')).toContainText('Alba Marsh');
  await expect(detail(page, 'Reviewed by')).toContainText('Bruno Field');

  await issueButton(page).click();
  await expect(page).toHaveURL(/\/policies\/[0-9a-f-]{36}$/);
  policyPath = new URL(page.url()).pathname;
  // 600,000 / 1,000 x 3.40, and 10% more above 500,000.
  await expectRows(movementsTable(page), ['Type', 'Amount'], [['Issue', '€2,244.00']]);
  await expect(movementsTable(page)).toContainText('Bruno Field');

  expect(statements(readme()).filter((text) => /\bagent-b\b/.test(text) && /\blog/i.test(text)).length, 'how to work as another agent')
    .toBeGreaterThan(0);
  expect(commandBlocks(readme()).filter((block) => block.includes('NORTHGATE_AGENT_')), 'commands with the agent of before').toEqual([]);
});

test('S08_AC3 an endorsement above the thresholds is stored without a review, as the README says', async ({request}) => {
  const alba = await authorization(COPY);
  const policy = await request.get(`/api/v1${policyPath}`, {headers: alba});
  expect(policy.status(), await policy.text()).toBe(200);
  const changed = await request.post(`/api/v1${policyPath}/endorsements`, {
    headers: {...alba, 'Idempotency-Key': randomUUID(), 'If-Match': policy.headers()['etag']},
    // Above both thresholds: 500,000 for a Restaurant and 1,000,000 for every type.
    data: {insuredValue: '1500000.00', effectiveDate: day(0), reason: 'New kitchen'},
  });
  expect(changed.ok(), await changed.text()).toBe(true);
  const {versions} = (await (await request.get(`/api/v1${policyPath}`, {headers: alba})).json()) as {versions: {insuredValue: string}[]};
  expect(versions.map((version) => version.insuredValue)).toEqual(['600000.00', '1500000.00']);
});

test('S08_AC2 run.sh keeps the data, and the first agent logs in again', async ({page}) => {
  const started = await terminal('./run.sh');
  expect(started.code, started.output).toBe(0);

  await logInAsReader(page);
  await page.goto(quotePath);
  await expectWorkingAs(page, 'Alba Marsh');
  await expectDetails(page, {'Business name': 'Readme Restaurant', Status: 'Issued', Decision: 'Approved'});
  await expect(detail(page, 'Reviewed by')).toContainText('Bruno Field');
  const quote = new QuoteForm(page);
  await quote.open();
  await quote.fill('Readme Office', 'Office', '10000', day(0));
  await quote.create.click();
  await expectDetails(page, {'Business name': 'Readme Office', Status: 'Ready'});
  await expect(detail(page, 'Created by')).toContainText('Alba Marsh');
});

// Last: these quotes are the ones of a person.
test('S09_AC4 run.sh demo adds nothing to a copy with quotes, says so and ends well', async ({page}) => {
  const result = await terminal(DEMO);
  expect(result.code, result.output).toBe(0);
  expect(lastLine(result), result.output).toBe('This copy already has quotes, so nothing was added.');
  expect(result.output).not.toContain('Demo data added.');

  await logIn(page, COPY);
  await page.goto('/quotes');
  await expect(page.getByRole('row').filter({has: page.getByRole('link')})).toHaveCount(2);
  await expect(page.getByRole('link', {name: 'Readme Restaurant', exact: true})).toBeVisible();
  await expect(page.getByRole('link', {name: 'Readme Office', exact: true})).toBeVisible();
});

async function expectNoData(page: Page): Promise<void> {
  await logIn(page, COPY);
  await page.goto('/quotes');
  await expect(page.getByText('No quotes found.', {exact: true})).toBeVisible();
  await page.goto('/policies');
  await expect(page.getByText('No policies found.', {exact: true})).toBeVisible();
}

/** What a person sees first. DemoDataAcceptanceTest compares every row. The container that added the data is gone. */
async function expectDemoData(page: Page, before: string): Promise<void> {
  expect.soft(await dockerLines('ps', '--all', '--quiet', '--filter', 'label=com.docker.compose.oneoff=True',
    '--filter', `label=com.docker.compose.project.working_dir=${checkout.path}`), 'containers of the command').toEqual([]);
  await page.goto('/quotes');
  await expect(page.getByText('Page 1 of 2', {exact: true})).toBeVisible();
  await page.goto('/quotes?status=PENDING_REVIEW');
  await expect(page.getByRole('row').filter({has: page.getByRole('link')})).toHaveCount(3);
  await page.goto('/policies');
  await expect(page.getByText('Page 1 of 2', {exact: true})).toBeVisible();
  await page.goto('/policies?q=pebble');
  const found = page.getByRole('row').filter({hasText: 'Pebble Bay Outfitters'}).getByRole('link');
  // Without it a click would wait as long as the whole test.
  await expect(found).toHaveCount(1);
  await found.click();

  // R03_AC1 and R04_AC1, or the same with 366 days.
  const [endorsement, cancellation] = hasLeapDay(day(-183)) ? ['€378.00', '-€382.48'] : ['€376.96', '-€379.73'];
  const table = movementsTable(page);
  await expectRows(table, ['Type', 'Amount'], [['Issue', '€630.00'], ['Endorsement', endorsement], ['Cancellation', cancellation]]);
  // The real clock. Midnight may have passed since the command began.
  const effective = (await (await column(table, 'Effective date')).nth(1).innerText()).trim();
  expect([before, day(0)].map(shown), 'the endorsement is of the day of the command').toContain(effective);
}

/** Whether a term that starts on this day has 366 days. One that starts on 29 February has 365 (A5). */
function hasLeapDay(start: string): boolean {
  const [year, month, date] = start.split('-').map(Number);
  const days = (Date.UTC(year + 1, month - 1, date) - Date.UTC(year, month - 1, date)) / 86_400_000;
  return days === 366 && !start.endsWith('-02-29');
}

function lastLine(result: Result): string | undefined {
  return result.stdout.trimEnd().split('\n').at(-1);
}

/** As the README says: the address that run.sh prints, and the password that `./run.sh agents` shows. */
async function logInAsReader(page: Page): Promise<void> {
  await page.goto('/');
  await typeLogin(page, 'agent-a', (await passwordsOf(COPY))['agent-a']);
  await expect(page.getByRole('heading', {name: 'Policies', exact: true})).toBeVisible();
}

/** Who the page says is working (S22_AC2): the one who logged in. */
async function expectWorkingAs(page: Page, name: string): Promise<void> {
  await expect(header(page).getByText(`Working as ${name}`, {exact: true})).toBeVisible();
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
