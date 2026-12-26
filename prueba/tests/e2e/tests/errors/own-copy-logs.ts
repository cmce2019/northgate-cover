import { randomUUID } from 'node:crypto';
import { expect, test } from '@playwright/test';
import { docker } from '../checkout';
import { authorization, forgetTokens } from '../login/login';
import { day } from '../quotes/quotes';
import { Containers, type LogLine, type Logs } from './container-logs';
import { answersOf, useUpTheLimit, type HttpRequest } from './many-requests';
import { expectProblem, type Answer } from './problem';

type Sent = Answer & { id: string };
type Send = (method: string, path: string, body?: unknown, headers?: Record<string, string>) => Promise<Sent>;

const POLICIES = '/api/v1/policies';
const QUOTES = '/api/v1/quotes';
const NOWHERE = '00000000-0000-7000-8000-000000000000';

/** Letters, numbers and hyphens, so no log can write it in another form. */
const marker = (field: string): string => `marker-${field}-${randomUUID()}`;

const quoteBody = (businessName: string, changes: Record<string, string> = {}) => ({
  businessName, businessType: 'RETAIL_SHOP', insuredValue: '300000.00', startDate: day(0), ...changes,
});

const requestOf = (method: string, path: string, body?: unknown, headers: Record<string, string> = {}): HttpRequest => ({
  method,
  path,
  headers: { ...(body === undefined ? {} : { 'Content-Type': 'application/json' }), ...headers },
  body: body === undefined ? undefined : JSON.stringify(body),
});

const withId = (answer: Answer): Sent => ({ ...answer, id: answer.headers['x-correlation-id'] ?? '' });

/**
 * The tests of S14 that need the logs of containers. own-copy.spec.ts calls this last, because its copy of the
 * application is the only one whose containers a test may stop.
 */
export function logTests(port: number, startAgain: () => void): void {
  test.describe('logs of the containers', () => {
    const url = `http://localhost:${port}`;
    let containers: Containers;

    /** With the token of an agent. */
    const signed = async (request: HttpRequest): Promise<HttpRequest> =>
      ({ ...request, headers: { ...request.headers, ...(await authorization(url)) } });

    const sendRequest = async (request: HttpRequest): Promise<Sent> => {
      const { path, ...options } = await signed(request);
      const response = await fetch(url + path, options);
      return withId({
        status: response.status, headers: Object.fromEntries(response.headers), body: await response.text(),
      });
    };
    const send: Send = (...parts) => sendRequest(requestOf(...parts));

    /** A search as the page sends it: the browser adds the address of the page, which can have the text too. */
    const searchFor = (query: string) =>
      requestOf('GET', `${POLICIES}?${query}`, undefined, { Referer: `${url}/policies?${query}` });
    const search = (query: string) => sendRequest(searchFor(query));

    test.beforeAll(async () => {
      test.setTimeout(6 * 60_000);
      // Earlier tests stop containers.
      startAgain();
      forgetTokens();
      containers = await Containers.of(port);
    });

    test.beforeEach(() => test.setTimeout(3 * 60_000));

    test('S14_AC6 Docker keeps 3 files of 10 MB for each container', async () => {
      for (const id of containers.all) {
        const settings: unknown = JSON.parse(await docker('inspect', '--format', '{{json .HostConfig.LogConfig}}', id));
        const name = await docker('inspect', '--format', '{{.Name}}', id);
        expect(settings, name).toEqual({ Type: 'json-file', Config: { 'max-size': '10m', 'max-file': '3' } });
      }
    });

    test('S14_AC4 S06_AC2 no log has a free text of a request', async () => {
      const [db] = containers.ids.db;
      const markers = {
        'name of a valid quote, and text of a valid search': marker('quote'),
        'name of a wrong quote': marker('wrong-quote'),
        'name of a quote that the database rejects': marker('rejected-quote'),
        'reason of the preview of an endorsement': marker('endorsement-preview'),
        'reason of the preview of a cancellation': marker('cancellation-preview'),
        'reason of a valid endorsement': marker('endorsement'),
        'reason of a wrong endorsement': marker('wrong-endorsement'),
        'reason of a valid cancellation': marker('cancellation'),
        'reason of a wrong cancellation': marker('wrong-cancellation'),
        'comment of a valid review': marker('review'),
        'comment of a wrong review': marker('wrong-review'),
        'wrong search': marker('wrong-search'),
        'search with a character that is not allowed': marker('search-character'),
      };
      const sql = (command: string) =>
        docker('exec', db, 'psql', '-U', 'northgate', '-d', 'northgate', '-v', 'ON_ERROR_STOP=1', '-c', command);
      const reachTheApi: { answer: Sent; code?: string }[] = [];
      const accepted = async (request: Promise<Sent>, status: number): Promise<Sent> => {
        const answer = await request;
        expect(answer.status, answer.body).toBe(status);
        reachTheApi.push({ answer });
        return answer;
      };
      const rejected = async (request: Promise<Sent>, status: number, code: string): Promise<Sent> => {
        const answer = await request;
        expectProblem(answer, status, code);
        reachTheApi.push({ answer, code });
        return answer;
      };
      /** Only the other field is wrong, so the API read the one with the marker and accepted it. */
      const wrong = async (request: Promise<Sent>, field: string): Promise<Sent> => {
        const answer = await rejected(request, 400, 'VALIDATION_FAILED');
        const { errors } = JSON.parse(answer.body) as { errors: { field: string }[] };
        expect(errors.map((error) => error.field)).toEqual([field]);
        return answer;
      };
      const idOf = (answer: Sent) => (JSON.parse(answer.body) as { id: string }).id;
      const issued = async (name: string): Promise<string> => {
        const quote = await accepted(send('POST', QUOTES, quoteBody(name)), 201);
        const policy = send('POST', POLICIES, { quoteId: idOf(quote) }, { 'Idempotency-Key': randomUUID() });
        return idOf(await accepted(policy, 201));
      };
      const change = (policy: string, kind: string, body: unknown) =>
        send('POST', `${POLICIES}/${policy}/${kind}`, body, { 'Idempotency-Key': randomUUID(), 'If-Match': '"0"' });

      await wrong(
        send('POST', QUOTES, quoteBody(markers['name of a wrong quote'], { businessType: 'NOTHING' })), 'businessType',
      );
      const endorsed = await issued(markers['name of a valid quote, and text of a valid search']);
      const endorsement = { insuredValue: '600000.00', effectiveDate: day(30) };
      await wrong(
        change(endorsed, 'endorsements', {
          ...endorsement, insuredValue: 'nothing', reason: markers['reason of a wrong endorsement'],
        }), 'insuredValue',
      );
      await accepted(
        change(endorsed, 'endorsements/preview', {
          ...endorsement, reason: markers['reason of the preview of an endorsement'],
        }), 200,
      );
      await accepted(
        change(endorsed, 'endorsements', { ...endorsement, reason: markers['reason of a valid endorsement'] }), 200,
      );

      const cancelled = await issued('Cancelled Shop');
      await wrong(
        change(cancelled, 'cancellation', { effectiveDate: 'nothing', reason: markers['reason of a wrong cancellation'] }),
        'effectiveDate',
      );
      await accepted(
        change(cancelled, 'cancellation/preview', {
          effectiveDate: day(30), reason: markers['reason of the preview of a cancellation'],
        }), 200,
      );
      await accepted(
        change(cancelled, 'cancellation', { effectiveDate: day(30), reason: markers['reason of a valid cancellation'] }), 200,
      );

      const waiting = idOf(await accepted(
        send('POST', QUOTES, quoteBody('Reviewed Shop', { businessType: 'WORKSHOP', insuredValue: '1500000.00' })), 201,
      ));
      // Nobody can review a quote of their own (R07_AC4), and these tests have one agent.
      expect(await sql(`update quote set created_by_id = 'agent-of-another-copy' where id = '${waiting}'`)).toBe('UPDATE 1');
      const review = (body: unknown) => send('POST', `${QUOTES}/${waiting}/review`, body);
      await wrong(review({ decision: 'NOTHING', comment: markers['comment of a wrong review'] }), 'decision');
      await accepted(review({ decision: 'APPROVED', comment: markers['comment of a valid review'] }), 200);

      // The API read both texts: one finds the policy with that name, and in the other only the size is wrong.
      const valid = await accepted(search(`q=${markers['name of a valid quote, and text of a valid search']}`), 200);
      const { items } = JSON.parse(valid.body) as { items: { id: string }[] };
      expect(items.map((item) => item.id)).toEqual([endorsed]);
      const searches = [valid, await wrong(search(`q=${markers['wrong search']}&size=101`), 'size')];

      // The name of the constraint is in the log of PostgreSQL, so it must not have a marker.
      await sql('alter table quote drop constraint if exists rejected_by_the_test');
      await sql(`alter table quote add constraint rejected_by_the_test check (business_name not like 'marker-rejected-quote-%')`);
      await rejected(
        send('POST', QUOTES, quoteBody(markers['name of a quote that the database rejects'])), 500, 'INTERNAL_ERROR',
      );

      const forbidden = await search(`q=${markers['search with a character that is not allowed']}{`);
      expectProblem(forbidden, 400, 'MALFORMED_REQUEST');

      const logs = await containers.complete();
      expect(logs.linesWith(markers)).toEqual([]);
      // Without these lines, an empty log would pass.
      for (const { answer: { id, status }, code } of reachTheApi) {
        const ofTheApi = logs.requestLines('api', id);
        expect(ofTheApi, `lines of the API for ${id}`).toHaveLength(1);
        expect(ofTheApi[0]).toMatchObject({ status, ...(code === undefined ? {} : { errorCode: code }) });
        expectOneLineOfNginx(logs, id, { status });
      }
      for (const { id, status } of searches) {
        expect(logs.requestLines('api', id)).toMatchObject([{ status, method: 'GET', route: POLICIES }]);
        expectOneLineOfNginx(logs, id, { status, method: 'GET', path: POLICIES });
      }
      // Tomcat rejects this one itself, so the API has no line of it (S14_AC7).
      expectOneLineOfNginx(logs, forbidden.id, { status: 400, method: 'GET', path: POLICIES });
      expect(logs.text('db')).toContain('violates check constraint "rejected_by_the_test"');
      expect(logs.text('api')).toContain('rejected_by_the_test');
    });

    for (const { when, path, end } of [
      { when: 'before it reads the headers', path: POLICIES, end: '{' },
      { when: 'after it reads the headers', path: '/api/v1/a%2Fb', end: '' },
    ]) {
      test(`S14_AC7 the reference of a request that Tomcat rejects ${when} is in one line of Nginx`, async () => {
        const markers = { query: marker('rejected-query'), 'ID that the client sent': marker('client') };
        const answer = await send('GET', `${path}?q=${markers.query}${end}`, undefined, {
          'X-Correlation-Id': markers['ID that the client sent'],
        });
        // It also checks that the ID of the header is the one of the body.
        expectProblem(answer, 400, 'MALFORMED_REQUEST');

        const logs = await containers.complete();
        expectOneLineOfNginx(logs, answer.id, { event: 'request', status: 400, method: 'GET', path });
        expect(logs.text('api').split('\n').filter((line) => line.includes(answer.id)), 'lines of the API').toEqual([]);
        expect(logs.linesWith(markers)).toEqual([]);
      });
    }

    test('S14_AC5 the line of Nginx and the one of the API have the same correlation ID', async () => {
      const answer = await send('GET', `${QUOTES}/${NOWHERE}?view=short`);
      expectProblem(answer, 404, 'QUOTE_NOT_FOUND');

      const logs = await containers.complete();
      expectOneLineOfNginx(logs, answer.id, { event: 'request', status: 404, method: 'GET', path: `${QUOTES}/${NOWHERE}` });
      expect(logs.requestLines('api', answer.id)).toEqual([
        expect.objectContaining({ event: 'request', status: 404, method: 'GET', errorCode: 'QUOTE_NOT_FOUND' }),
      ]);
    });

    test('S14_AC5 a health check with 200 writes no line, and one with 503 writes one in each log', async () => {
      const healthy = await send('GET', '/api/v1/health');
      expect(healthy.status, healthy.body).toBe(200);
      expectLines(await containers.complete(), healthy, 0);

      const [db] = containers.ids.db;
      let unhealthy: Sent;
      try {
        await docker('stop', db);
        unhealthy = await send('GET', '/api/v1/health');
      } finally {
        await docker('start', db);
      }
      expect(unhealthy.status, unhealthy.body).toBe(503);
      // The answer of the API. The one of Nginx, when it reaches no instance, has the error format.
      expect(JSON.parse(unhealthy.body)).toMatchObject({ status: 'DOWN' });
      const logs = await containers.complete();
      expectLines(logs, unhealthy, 1);
      expect(logs.requestLines('web', unhealthy.id)).toMatchObject([
        { status: 503, method: 'GET', path: '/api/v1/health' },
      ]);
      expect(logs.requestLines('api', unhealthy.id)).toMatchObject([{ status: 503, method: 'GET' }]);
    });

    // The next two are the last ones: they use up the request limit and stop the API.

    test('S14_AC4 S14_AC5 S14_AC8 a request over the limit has one line in the log of Nginx, without free text', async () => {
      const markers = { 'search over the limit': marker('search-limit'), 'name over the limit': marker('quote-limit') };
      const requests = Array.from({ length: 600 }, (_, i) =>
        i % 4 === 0
          ? requestOf('POST', QUOTES, quoteBody(markers['name over the limit']))
          : searchFor(`q=${markers['search over the limit']}`),
      );
      // With the token before the limit is used up: a login takes time, in which Nginx accepts requests again.
      const withToken = await Promise.all(requests.map(signed));
      // A search and a save are slow on a busy machine, too slow to go over the limit by themselves.
      await useUpTheLimit(url, '/api/v1');
      const answers = (await answersOf(url, withToken)).map((answer, i) => ({
        method: requests[i].method, path: requests[i].path.split('?')[0], answer: withId(answer),
      }));
      expect(answers).toHaveLength(600);
      const limited = answers.filter(({ answer }) => answer.status === 429);
      expect(new Set(limited.map(({ method }) => method)), 'methods over the limit').toEqual(new Set(['GET', 'POST']));

      const logs = await containers.complete();
      for (const { method, path, answer } of limited) {
        expectProblem(answer, 429, 'RATE_LIMITED');
        expectOneLineOfNginx(logs, answer.id, { event: 'request', status: 429, method, path });
      }
      expect(logs.linesWith(markers)).toEqual([]);
    });

    test('S14_AC4 no log has a free text when Nginx cannot reach an API instance', async () => {
      const markers = {
        'search with one instance': marker('search-one'),
        'name with one instance': marker('quote-one'),
        'search without instances': marker('search-none'),
        'name without instances': marker('quote-none'),
      };
      const both = (query: string, name: string) =>
        Promise.all([
          ...Array.from({ length: 4 }, () => search(`q=${query}`)),
          ...Array.from({ length: 4 }, () => send('POST', QUOTES, quoteBody(name))),
        ]);
      const [first, second] = containers.ids.api;

      // At once: some seconds later, Nginx knows that the instance has gone and does not try it.
      await docker('stop', first);
      const withOne = await both(markers['search with one instance'], markers['name with one instance']);
      await docker('stop', second);
      const withNone = await both(markers['search without instances'], markers['name without instances']);

      for (const answer of withNone) {
        expectProblem(answer, 503, 'SERVICE_UNAVAILABLE');
      }
      const logs = await containers.complete();
      expect(logs.linesWith(markers)).toEqual([]);
      for (const { id } of [...withOne, ...withNone]) {
        expect(logs.requestLines('web', id), `lines of Nginx for ${id}`).toHaveLength(1);
      }
    });
  });
}

function expectLines(logs: Logs, answer: Sent, total: number): void {
  expect(logs.requestLines('api', answer.id), `lines of the API for ${answer.id}`).toHaveLength(total);
  expect(logs.requestLines('web', answer.id), `lines of Nginx for ${answer.id}`).toHaveLength(total);
}

function expectOneLineOfNginx(logs: Logs, correlationId: string, line: LogLine): void {
  const lines = logs.requestLines('web', correlationId);
  expect(lines, `lines of Nginx for ${correlationId}`).toHaveLength(1);
  expect(lines[0]).toMatchObject(line);
}
