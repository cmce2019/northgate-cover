import { execFileSync } from 'node:child_process';
import { join } from 'node:path';
import { expect, test } from '@playwright/test';
import { answerOf, expectProblem, UNAVAILABLE_MESSAGE, type Answer } from './problem';

// These tests use up the request limit and stop the API, so they start a copy that no other test uses. Slot + 100 and
// + 200 belong to the tests of run.sh, which can run at the same time.
const ROOT = join(__dirname, '../../../../..');
const SLOT = Number(process.env['HARNESS_SLOT'] ?? '0') + 300;
const URL_OF_COPY = `http://localhost:${8080 + SLOT}`;
const LIMIT_PER_SECOND = 50;
const BURST = 100;

test.describe.configure({ mode: 'serial' });
test.use({ baseURL: URL_OF_COPY });

function run(command: string, ...args: string[]): string {
  return execFileSync(command, args, {
    cwd: ROOT,
    env: { ...process.env, HARNESS_SLOT: String(SLOT) },
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'inherit'],
    maxBuffer: 64 * 1024 * 1024,
  }).trim();
}

function apiContainers(): string[] {
  const project = run(
    'docker', 'ps', '--filter', `publish=${8080 + SLOT}`, '--format', '{{.Label "com.docker.compose.project"}}',
  );
  expect(project, 'the project that publishes the port of this copy').toMatch(/^\S+$/);
  return run(
    'docker', 'ps', '-q',
    '--filter', `label=com.docker.compose.project=${project}`,
    '--filter', 'label=com.docker.compose.service=api',
  ).split('\n').filter(Boolean);
}

test.beforeAll(() => {
  test.setTimeout(15 * 60_000);
  run('./run.sh');
});

test.afterAll(() => {
  test.setTimeout(3 * 60_000);
  run('./run.sh', 'reset');
});

test('E02_AC1 more requests than the limit get 429 in the same format', async () => {
  const total = 600;
  const started = performance.now();
  const answers = await Promise.all(
    Array.from({ length: total }, async (): Promise<Answer> => {
      const response = await fetch(`${URL_OF_COPY}/api/v1/nothing`);
      return { status: response.status, headers: Object.fromEntries(response.headers), body: await response.text() };
    }),
  );
  const seconds = (performance.now() - started) / 1000;

  const limited = answers.filter((answer) => answer.status === 429);
  const accepted = answers.filter((answer) => answer.status === 404);
  expect(limited.length + accepted.length).toBe(total);
  expect(accepted.length).toBeGreaterThanOrEqual(BURST);
  // One more than the burst at once, and then 50 for each second that passed.
  expect(accepted.length).toBeLessThanOrEqual(BURST + 1 + Math.ceil(LIMIT_PER_SECOND * seconds));
  expect(limited.length).toBeGreaterThan(0);
  for (const answer of limited) {
    expectProblem(answer, 429, 'RATE_LIMITED');
  }
  const ids = new Set(answers.map((answer) => answer.headers['x-correlation-id']));
  expect(ids.size, 'each response has its own correlation ID').toBe(total);
});

test('E02_AC1 the limit is only for /api/', async () => {
  const statuses = await Promise.all(
    Array.from({ length: 600 }, async () => {
      const response = await fetch(`${URL_OF_COPY}/`);
      await response.arrayBuffer();
      return response.status;
    }),
  );

  expect(statuses.filter((status) => status !== 200)).toEqual([]);
});

test('NFR2_AC6 with both API containers stopped the answer is a problem and the page says it', async ({
  page,
  request,
}) => {
  test.setTimeout(3 * 60_000);
  const containers = apiContainers();
  expect(containers).toHaveLength(2);
  run('docker', 'stop', ...containers);

  const sent = 'chosen-by-the-client-2';
  const answer = await answerOf(await request.get('/api/v1/health', { headers: { 'X-Correlation-Id': sent } }));
  expectProblem(answer, 503, 'SERVICE_UNAVAILABLE');
  expect(answer.headers['x-correlation-id']).not.toBe(sent);

  await page.goto('/');
  await expect(page.getByRole('alert')).toHaveText(UNAVAILABLE_MESSAGE, { timeout: 15_000 });
  await expect(page.getByText('Service: unavailable')).toBeVisible();
});
