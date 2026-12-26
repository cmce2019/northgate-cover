import { Agent, request, type IncomingMessage } from 'node:http';
import { text } from 'node:stream/consumers';
import { expect } from '@playwright/test';
import type { Answer } from './problem';

export type HttpRequest = { method: string; path: string; headers?: Record<string, string>; body?: string };

/**
 * Sends all the requests at once over at most 50 connections, and gives their answers in the same order. With `fetch`
 * each request opens its own connection, and with two of these tests at the same time Docker on a Mac drops some.
 * A request without a complete answer fails, and nothing tries it again.
 */
export async function answersOf(url: string, requests: HttpRequest[]): Promise<Answer[]> {
  const agent = new Agent({ keepAlive: true, maxSockets: 50 });
  try {
    const answers = requests.map((one) => answerTo(url, one, agent));
    // Also after a failure: a request that still waits would open a connection after destroy().
    await Promise.allSettled(answers);
    return await Promise.all(answers);
  } finally {
    agent.destroy();
  }
}

/** From nginx/default.conf: this many requests at once are always accepted, if there were none before. */
export const BURST = 100;
const TOO_LARGE = 'a'.repeat(64 * 1024 + 1);

/**
 * Uses up the limit of `/api/` or of the login (`folder`), and gives the answers of the requests that this needed. Call it at once before the
 * requests that must be over the limit.
 *
 * Nginx only refuses requests that come faster than 50 per second. At most 50 can wait for an answer, so when the application needs more than
 * a second for each one, as on a busy machine, they never do. The application never sees these: Nginx counts them, and then answers itself
 * that the body is too large. `chunked`, because with a `Content-Length` it would answer before it counts them.
 */
export async function useUpTheLimit(url: string, folder: '/api/v1' | '/auth/resources/x'): Promise<Answer[]> {
  const one: HttpRequest = { method: 'POST', path: `${folder}/too-large`, headers: { 'Transfer-Encoding': 'chunked' }, body: TOO_LARGE };
  const answers: Answer[] = [];
  // The end is for an Nginx without a limit. The test that asked then fails, because nothing is refused.
  while (!answers.some(({ status }) => status === 429) && answers.length < 1_000) {
    answers.push(...(await answersOf(url, Array.from({ length: 50 }, () => one))));
  }
  const others = answers.map(({ status }) => status).filter((status) => ![400, 429].includes(status));
  expect(others, 'other answers to a body that is too large').toEqual([]);
  return answers;
}

async function answerTo(url: string, { method, path, headers, body }: HttpRequest, agent: Agent): Promise<Answer> {
  const response = await new Promise<IncomingMessage>((resolve, reject) => {
    request(url + path, { agent, method, headers }, resolve).on('error', reject).end(body);
  });
  return {
    status: response.statusCode ?? 0,
    // A header that comes twice is joined with a comma, as in fetch. `response.headers` can leave out the second one.
    headers: Object.fromEntries(
      Object.entries(response.headersDistinct).map(([name, values]) => [name, (values ?? []).join(', ')]),
    ),
    body: await text(response),
  };
}
