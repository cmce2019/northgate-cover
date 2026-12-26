import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, type Page } from '@playwright/test';
import { test } from '../login/login';
import { UNAVAILABLE_MESSAGE } from './problem';

// These tests answer the health themselves to reach every code. The page `/` also searches policies: an empty answer, so
// that the only alert is the one of the health.
test.use({ baseURL: process.env['BASE_URL'] });

test.beforeEach(({ page }) =>
  page.route((url) => url.pathname === '/api/v1/policies', (route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ items: [], page: 0, size: 20, totalItems: 0, totalPages: 0 }),
    }),
  ),
);

const CORRELATION_ID = '3f2b8c5e9d0a4c1f';
const DETAIL = 'Detail for other clients';

function codesOfTheContract(): string[] {
  const contract = readFileSync(join(__dirname, '../../../../especificacion/openapi.yaml'), 'utf8');
  const block = /\n {4}ErrorCode:\n {6}type: string\n {6}enum:\n((?: {8}- [A-Z_]+\n)+)/.exec(contract);
  return (block?.[1] ?? '').split('\n').filter(Boolean).map((line) => line.replace('- ', '').trim());
}

async function answerHealthWith(page: Page, code: string, status = 422): Promise<void> {
  await page.unroute('**/api/v1/health');
  await page.route('**/api/v1/health', (route) =>
    route.fulfill({
      status,
      contentType: 'application/problem+json',
      headers: { 'X-Correlation-Id': CORRELATION_ID },
      body: JSON.stringify({
        type: `urn:northgate:error:${code}`,
        title: 'Title for other clients',
        status,
        detail: DETAIL,
        code,
        correlationId: CORRELATION_ID,
        params: {},
      }),
    }),
  );
}

test('NFR2_AC7 every code of the contract has its own readable message without params', async ({ page }) => {
  test.slow();
  const codes = codesOfTheContract();
  expect(codes).toHaveLength(32);

  const codeByMessage = new Map<string, string>();
  for (const code of codes) {
    await test.step(code, async () => {
      await answerHealthWith(page, code);
      await page.goto('/');
      const alert = page.getByRole('alert');
      await expect(alert).toHaveCount(1);
      await expect(alert).toHaveText(/\w+ \w+/);
      const message = (await alert.innerText()).trim();

      expect(message, 'not the message of an unknown code').not.toBe(
        `Something went wrong. Reference: ${CORRELATION_ID}`,
      );
      expect(message).not.toMatch(/undefined|null|NaN|\[object|[{}]|[A-Z]+_[A-Z]+/);
      expect(message).not.toContain('for other clients');
      expect(codeByMessage.get(message), `${code} repeats the message of another code`).toBeUndefined();
      codeByMessage.set(message, code);
    });
  }
});

test('NFR2_AC7 an unknown code shows the reference', async ({ page }) => {
  await answerHealthWith(page, 'CODE_FROM_THE_FUTURE', 500);
  await page.goto('/');

  await expect(page.getByRole('alert')).toHaveText(`Something went wrong. Reference: ${CORRELATION_ID}`);
  await expect(page.getByText('Service: unavailable')).toBeVisible();
});

test('NFR2_AC7 a code that is a name of every JavaScript object is unknown too', async ({ page }) => {
  await answerHealthWith(page, 'constructor', 500);
  await page.goto('/');

  await expect(page.getByRole('alert')).toHaveText(`Something went wrong. Reference: ${CORRELATION_ID}`);
});

test('NFR2_AC6 a problem or no answer shows the state and the message', async ({ page }) => {
  await answerHealthWith(page, 'SERVICE_UNAVAILABLE', 503);
  await page.goto('/');
  await expect(page.getByRole('alert')).toHaveText(UNAVAILABLE_MESSAGE);
  await expect(page.getByText('Service: unavailable')).toBeVisible();

  await page.unroute('**/api/v1/health');
  await page.route('**/api/v1/health', (route) => route.abort('connectionrefused'));
  await page.goto('/');
  await expect(page.getByRole('alert')).toHaveText(UNAVAILABLE_MESSAGE);
  await expect(page.getByText('Service: unavailable')).toBeVisible();
});

test('NFR2_AC6 the answer DOWN of the API itself shows only the state', async ({ page }) => {
  await page.route('**/api/v1/health', (route) =>
    route.fulfill({ status: 503, contentType: 'application/json', body: '{"status":"DOWN"}' }),
  );
  await page.goto('/');

  await expect(page.getByText('Service: unavailable')).toBeVisible();
  await expect(page.getByRole('alert')).toHaveCount(0);
});
