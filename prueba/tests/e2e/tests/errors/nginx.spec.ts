import { request as httpRequest } from 'node:http';
import { expect } from '@playwright/test';
import { test } from '../login/login';
import { answerOf, expectProblem, type Answer } from './problem';

test.use({ baseURL: process.env['BASE_URL'] });

/** Node sends exactly these headers. The browser client of Playwright could change them. */
function getWithHeaders(path: string, headers: Record<string, string>): Promise<Answer> {
  return new Promise((resolve, reject) => {
    httpRequest(new URL(path, process.env['BASE_URL']), { headers }, (response) => {
      let body = '';
      response.setEncoding('utf8');
      response.on('data', (chunk: string) => (body += chunk));
      response.on('end', () =>
        resolve({ status: response.statusCode ?? 0, headers: response.headers as Record<string, string>, body }),
      );
    })
      .on('error', reject)
      .end();
  });
}

test('NFR2_AC3 errors of the API pass through Nginx unchanged', async ({ request }) => {
  expectProblem(await answerOf(await request.get('/api/v1/nothing')), 404, 'NOT_FOUND');
  expectProblem(await answerOf(await request.post('/api/v1/health')), 405, 'METHOD_NOT_ALLOWED');
});

test('NFR2_AC5 a correlation ID sent by the client is replaced', async ({ request }) => {
  const sent = 'chosen-by-the-client-1';
  for (const path of ['/api/v1/health', '/api/v1/nothing']) {
    const answer = await answerOf(await request.get(path, { headers: { 'X-Correlation-Id': sent } }));
    expect(answer.headers['x-correlation-id']).toMatch(/^[A-Za-z0-9-]{8,64}$/);
    expect(answer.headers['x-correlation-id']).not.toBe(sent);
    expect(answer.body).not.toContain(sent);
  }
});

test('NFR2_AC5 a body over 64 KB is rejected by Nginx in the same format', async ({ request }) => {
  const post = async (bytes: number) =>
    answerOf(
      await request.post('/api/v1/health', {
        headers: { 'Content-Type': 'application/json' },
        data: Buffer.alloc(bytes, 'a'),
      }),
    );

  expectProblem(await post(64 * 1024 + 1), 400, 'MALFORMED_REQUEST');
  // At the limit it reaches the API, which does not know this method.
  expectProblem(await post(64 * 1024), 405, 'METHOD_NOT_ALLOWED');
});

test('NFR2_AC5 a request that Nginx cannot read gets the same format', async () => {
  const answer = await getWithHeaders('/api/v1/health', { 'X-Large': 'a'.repeat(60_000) });

  expectProblem(answer, 400, 'MALFORMED_REQUEST');
});
