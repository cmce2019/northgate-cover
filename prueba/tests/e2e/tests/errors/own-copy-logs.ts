import { randomUUID } from 'node:crypto';
import { expect, test } from '@playwright/test';
import { docker } from '../checkout';
import { day } from '../quotes/quotes';
import { Containers, type Logs } from './container-logs';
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

/**
 * The tests of S14 that need the logs of containers. own-copy.spec.ts calls this last, because its copy of the
 * application is the only one whose containers a test may stop.
 */
export function logTests(port: number, startAgain: () => void): void {
  test.describe('logs of the containers', () => {
    const url = `http://localhost:${port}`;
    let containers: Containers;

    const send: Send = async (method, path, body, headers = {}) => {
      const response = await fetch(url + path, {
        method,
        headers: { ...(body === undefined ? {} : { 'Content-Type': 'application/json' }), ...headers },
        body: body === undefined ? undefined : JSON.stringify(body),
      });
      const answer = { status: response.status, headers: Object.fromEntries(response.headers), body: await response.text() };
      return { ...answer, id: answer.headers['x-correlation-id'] ?? '' };
    };

    /** A search as the page sends it: the browser adds the address of the page, which can have the text too. */
    const search = (query: string) => send('GET', `${POLICIES}?${query}`, undefined, { Referer: `${url}/policies?${query}` });

    test.beforeAll(async () => {
      test.setTimeout(6 * 60_000);
      // Earlier tests stop containers.
      startAgain();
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

    test('S14_AC4 no log has a free text of a request', async () => {
      const [db] = containers.ids.db;
      const markers = {
        'name of a valid quote': marker('quote'),
        'name of a wrong quote': marker('wrong-quote'),
        'name of a quote that the database rejects': marker('rejected-quote'),
        'reason of a valid endorsement': marker('endorsement'),
        'reason of a wrong endorsement': marker('wrong-endorsement'),
        'reason of a valid cancellation': marker('cancellation'),
        'reason of a wrong cancellation': marker('wrong-cancellation'),
        'comment of a valid review': marker('review'),
        'comment of a wrong review': marker('wrong-review'),
        'valid search': marker('search'),
        'wrong search': marker('wrong-search'),
        'search with a character that is not allowed': marker('search-character'),
      };
      const sql = (command: string) =>
        docker('exec', db, 'psql', '-U', 'northgate', '-d', 'northgate', '-v', 'ON_ERROR_STOP=1', '-c', command);
      const reachTheApi: Sent[] = [];
      const answered = async (request: Promise<Sent>, status?: number): Promise<Sent> => {
        const answer = await request;
        if (status !== undefined) {
          expect(answer.status, answer.body).toBe(status);
        }
        reachTheApi.push(answer);
        return answer;
      };
      const idOf = (answer: Sent) => (JSON.parse(answer.body) as { id: string }).id;
      const issued = async (name: string): Promise<string> => {
        const quote = await answered(send('POST', QUOTES, quoteBody(name)), 201);
        const policy = send('POST', POLICIES, { quoteId: idOf(quote) }, { 'Idempotency-Key': randomUUID() });
        return idOf(await answered(policy, 201));
      };
      const change = (policy: string, kind: string, body: unknown) =>
        send('POST', `${POLICIES}/${policy}/${kind}`, body, { 'Idempotency-Key': randomUUID(), 'If-Match': '"0"' });

      const endorsed = await issued(markers['name of a valid quote']);
      await answered(
        send('POST', QUOTES, quoteBody(markers['name of a wrong quote'], { businessType: 'NOTHING' })), 400,
      );
      const endorsement = { insuredValue: '600000.00', effectiveDate: day(30) };
      await answered(
        change(endorsed, 'endorsements', { ...endorsement, reason: markers['reason of a valid endorsement'] }), 200,
      );
      await answered(
        change(endorsed, 'endorsements', {
          ...endorsement, insuredValue: 'nothing', reason: markers['reason of a wrong endorsement'],
        }), 400,
      );

      // The three requests of S04, S07 and S06 follow the contract, and their status is not checked: until those stories
      // are merged it is 404 or 405, and this test proves less. The output says which answer it was.
      const cancelled = await issued('Cancelled Shop');
      const cancellation = await answered(
        change(cancelled, 'cancellation', { effectiveDate: day(30), reason: markers['reason of a valid cancellation'] }),
      );
      await answered(
        change(cancelled, 'cancellation', { effectiveDate: 'nothing', reason: markers['reason of a wrong cancellation'] }),
      );
      const waiting = idOf(await answered(
        send('POST', QUOTES, quoteBody('Reviewed Shop', { businessType: 'WORKSHOP', insuredValue: '1500000.00' })), 201,
      ));
      // Nobody can review a quote of their own (R07_AC4), and this copy has one agent.
      await sql(`update quote set created_by_id = 'agent-of-another-copy' where id = '${waiting}'`);
      await answered(
        send('POST', `${QUOTES}/${waiting}/review`, { decision: 'NOTHING', comment: markers['comment of a wrong review'] }),
      );
      const review = await answered(
        send('POST', `${QUOTES}/${waiting}/review`, { decision: 'APPROVED', comment: markers['comment of a valid review'] }),
      );
      const found = await answered(search(`q=${markers['valid search']}`));
      await answered(search(`q=${markers['wrong search']}&size=101`));
      console.log(`S14_AC4 valid cancellation ${cancellation.status}, review ${review.status}, search ${found.status}`);

      // The name of the constraint is in the log of PostgreSQL, so it must not have a marker.
      await sql('alter table quote drop constraint if exists rejected_by_the_test');
      await sql(`alter table quote add constraint rejected_by_the_test check (business_name not like 'marker-rejected-quote-%')`);
      const rejected = send('POST', QUOTES, quoteBody(markers['name of a quote that the database rejects']));
      expectProblem(await answered(rejected, 500), 500, 'INTERNAL_ERROR');

      const forbidden = await search(`q=${markers['search with a character that is not allowed']}{`);
      expectProblem(forbidden, 400, 'MALFORMED_REQUEST');

      const logs = await containers.complete();
      expect(logs.linesWith(markers)).toEqual([]);
      // Without these lines, an empty log would pass.
      for (const { id } of reachTheApi) {
        expect(logs.requestLines('api', id), `lines of the API for ${id}`).toHaveLength(1);
        expect(logs.requestLines('web', id), `lines of Nginx for ${id}`).toHaveLength(1);
      }
      // Tomcat rejects it before it reads the headers, so its answer has another correlation ID than the line of Nginx.
      const known = new Set(reachTheApi.map(({ id }) => id));
      const unknown = logs.requestLines('web').filter((line) => !known.has(String(line['correlationId'])));
      expect(
        unknown.filter((line) => line['path'] === POLICIES && line['status'] === 400),
        'lines of Nginx for the character that is not allowed',
      ).toHaveLength(1);
      expect(logs.text('db')).toContain('violates check constraint "rejected_by_the_test"');
      expect(logs.text('api')).toContain('rejected_by_the_test');
    });

    test('S14_AC5 the line of Nginx and the one of the API have the same correlation ID', async () => {
      const answer = await send('GET', `${QUOTES}/${NOWHERE}?view=short`);
      expectProblem(answer, 404, 'QUOTE_NOT_FOUND');

      const logs = await containers.complete();
      const [ofNginx, ...othersOfNginx] = logs.requestLines('web', answer.id);
      expect(ofNginx).toMatchObject({ event: 'request', status: 404, method: 'GET', path: `${QUOTES}/${NOWHERE}` });
      expect(othersOfNginx).toEqual([]);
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

    test('S14_AC4 S14_AC5 a request over the limit has one line in the log of Nginx, without free text', async () => {
      const markers = { 'search over the limit': marker('search-limit'), 'name over the limit': marker('quote-limit') };
      const answers = await Promise.all(
        Array.from({ length: 600 }, async (_, i) =>
          i % 4 === 0
            ? { method: 'POST', path: QUOTES, answer: await send('POST', QUOTES, quoteBody(markers['name over the limit'])) }
            : { method: 'GET', path: POLICIES, answer: await search(`q=${markers['search over the limit']}`) },
        ),
      );
      const limited = answers.filter(({ answer }) => answer.status === 429);
      expect(new Set(limited.map(({ method }) => method)), 'methods over the limit').toEqual(new Set(['GET', 'POST']));

      const logs = await containers.complete();
      for (const { method, path, answer } of limited) {
        expectProblem(answer, 429, 'RATE_LIMITED');
        const lines = logs.requestLines('web', answer.id);
        expect(lines, `lines of Nginx for ${answer.id}`).toHaveLength(1);
        expect(lines[0]).toMatchObject({ event: 'request', status: 429, method, path, correlationId: answer.id });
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
