import { expect, type APIResponse } from '@playwright/test';

export const UNAVAILABLE_MESSAGE = 'The service is not available. Try again in a moment.';

/** What a client sees of a response, whatever tool sent the request. */
export type Answer = { status: number; headers: Record<string, string>; body: string };

export async function answerOf(response: APIResponse): Promise<Answer> {
  return { status: response.status(), headers: response.headers(), body: await response.text() };
}

/** Checks everything that the contract requires of any error. */
export function expectProblem(answer: Answer, status: number, code: string): void {
  expect(answer.status, answer.body).toBe(status);
  expect(answer.headers['content-type']).toMatch(/^application\/problem\+json/);
  const problem = JSON.parse(answer.body) as Record<string, unknown>;
  expect(problem).toMatchObject({ type: `urn:northgate:error:${code}`, status, code, params: {} });
  expect(problem['title']).toMatch(/\w/);
  expect(problem['detail']).toMatch(/\w/);
  // Two headers would arrive joined with a comma, and this pattern rejects it.
  expect(answer.headers['x-correlation-id']).toMatch(/^[A-Za-z0-9-]{8,64}$/);
  expect(problem['correlationId']).toBe(answer.headers['x-correlation-id']);
  expect(answer.headers['cache-control']).toBe('no-store');
}
