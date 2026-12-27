import {expect} from '@playwright/test';
import {answersOf, type HttpRequest} from '../errors/many-requests';
import {expectProblem, type Answer} from '../errors/problem';
import {login} from '../login/login';
import {kube, kubectl, passwords, URL_OF_CLUSTER} from './cluster';
import {errorsOfCompose} from './manifests';

/* What the tests with a real cluster ask: the application through its port, its database, and Helm. */
/** The Secret by which Helm knows its try. While it is there, Helm refuses every other one. */
export async function hasUnfinishedHelm(namespace: string): Promise<boolean> {
  const {code, stdout} = await kubectl('--namespace', namespace, 'get', 'secret', '--selector', 'owner=helm,status=pending-install', '--output', 'name');
  return code === 0 && stdout.trim() !== '';
}

export async function answer(path: string, seconds = 10, request: Partial<HttpRequest> = {}): Promise<Answer> {
  const time = new Promise<never>((_, fail) => {
    setTimeout(() => fail(new Error(`${request.method ?? 'GET'} ${path}: no answer in ${seconds} s`)), seconds * 1000).unref();
  });
  return (await Promise.race([answersOf(URL_OF_CLUSTER, [{method: 'GET', path, ...request}]), time]))[0];
}

/** Every address of the API needs a token, except the health. */
export async function asAgent(): Promise<Record<string, string>> {
  const {access} = await login(URL_OF_CLUSTER, 'agent-a', (await passwords())['AGENT_A_PASSWORD']);
  return {Authorization: `Bearer ${access}`};
}

/** A JSON request. The body of a failure is only shown when it is an answer of the API. */
export async function send(method: string, path: string, headers: Record<string, string>, body?: object, seconds = 10): Promise<Answer> {
  const text = body === undefined ? undefined : JSON.stringify(body);
  return answer(path, seconds, {method, body: text, headers: {
    ...headers, ...(text === undefined ? {} : {'Content-Type': 'application/json', 'Content-Length': String(Buffer.byteLength(text))}),
  }});
}

/** The answer has the texts that Nginx has with Compose, and an ID of the gateway in the body and the header. */
export function expectErrorOfCompose(found: Answer, status: number, code: string): void {
  expectProblem(found, status, code);
  const {correlationId, ...body} = JSON.parse(found.body) as Record<string, unknown>;
  const {correlationId: _, ...expected} = errorsOfCompose().find((error) => error.body['code'] === code)!.body;
  expect(body).toEqual(expected);
  expect(correlationId).toBe(found.headers['x-correlation-id']);
}

export const statusOf = (path: string, seconds: number): Promise<number> => answer(path, seconds).then(({status}) => status, () => 0);

/** Until each address answers 200 this many times in a row: the gateway sends the requests to the pods in turn. */
export async function expectWorks(seconds: number, ...paths: string[]): Promise<void> {
  let inARow = 0;
  await expect.poll(async () => {
    const statuses = await Promise.all(paths.map((path) => statusOf(path, 5)));
    inARow = statuses.every((status) => status === 200) ? inARow + 1 : 0;
    return inARow;
  }, {message: `200 of ${paths.join(' and ')}`, timeout: seconds * 1000, intervals: [250]}).toBeGreaterThanOrEqual(6);
}

export const runSql = (sql: string) => kube('exec', 'db-0', '--', 'psql', '-v', 'ON_ERROR_STOP=1', '-U', 'northgate', '-d', 'northgate', '-Atc', sql);
