import { Agent, request, type IncomingMessage } from 'node:http';
import { text } from 'node:stream/consumers';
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
