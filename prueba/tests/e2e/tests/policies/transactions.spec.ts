import { randomUUID } from 'node:crypto';
import { expect, type APIResponse } from '@playwright/test';
import { execute } from '../checkout';
import { Containers, type LogLine } from '../errors/container-logs';
import { test } from '../login/login';
import { day } from '../quotes/quotes';

const MOST_POLICIES = 15;

test('S15_AC5 the ID of a policy finds its three transactions in the logs of both API instances', async ({
  request, baseURL,
}) => {
  test.setTimeout(3 * 60_000);
  const containers = await Containers.of(Number(new URL(baseURL ?? '').port));

  /** Sends one change of the policy and gives the correlation ID of its answer. */
  const change = async (path: string, status: number, data: object, revision?: number) => {
    const response = await request.post(path, {
      headers: { 'Idempotency-Key': randomUUID(), ...(revision === undefined ? {} : { 'If-Match': `"${revision}"` }) },
      data,
    });
    expect(response.status(), await response.text()).toBe(status);
    return { id: await idOf(response), correlationId: response.headers()['x-correlation-id'] };
  };

  const writers = new Set<string>();
  for (let i = 1; writers.size < containers.ids.api.length; i++) {
    expect(i, `policies until ${containers.ids.api.length} instances wrote a line`).toBeLessThanOrEqual(MOST_POLICIES);
    const quote = await request.post('/api/v1/quotes', {
      data: { businessName: `Followed Shop ${i}`, businessType: 'RETAIL_SHOP', insuredValue: '300000.00', startDate: day(0) },
    });
    expect(quote.status(), await quote.text()).toBe(201);
    const issue = await change('/api/v1/policies', 201, { quoteId: await idOf(quote) });
    const policy = `/api/v1/policies/${issue.id}`;
    const endorsement = await change(
      `${policy}/endorsements`, 200, { insuredValue: '600000.00', effectiveDate: day(30), reason: 'New stock' }, 0,
    );
    const cancellation = await change(
      `${policy}/cancellation`, 200, { effectiveDate: day(60), reason: 'Shop closed' }, 1,
    );

    // When it has the request lines of later requests, the lines of these are there too.
    const logs = await containers.complete();
    const found: { instance: string; line: LogLine }[] = [];
    for (const instance of containers.ids.api) {
      for (const text of (await logOf(instance)).split('\n').filter((line) => line.includes(issue.id))) {
        found.push({ instance, line: JSON.parse(text) as LogLine });
      }
    }
    found.sort((a, b) => time(a.line) - time(b.line));

    const expected = [
      { operation: 'ISSUE_POLICY', correlationId: issue.correlationId },
      { operation: 'ENDORSE_POLICY', correlationId: endorsement.correlationId },
      { operation: 'CANCEL_POLICY', correlationId: cancellation.correlationId },
    ];
    expect(
      found.map(({ line: { event, operation, outcome, policyId, correlationId } }) => ({
        event, operation, outcome, policyId, correlationId,
      })),
    ).toEqual(expected.map((line) => ({ event: 'transaction', outcome: 'COMMITTED', policyId: issue.id, ...line })));
    for (const { correlationId, operation } of expected) {
      expect(logs.requestLines('api', correlationId), `request lines of ${operation}`).toHaveLength(1);
    }
    found.forEach(({ instance }) => writers.add(instance));
  }
});

async function idOf(response: APIResponse): Promise<string> {
  return ((await response.json()) as { id: string }).id;
}

async function logOf(container: string): Promise<string> {
  const { code, output } = await execute('docker', ['logs', container]);
  expect(code, output).toBe(0);
  return output;
}

function time(line: LogLine): number {
  const value = Date.parse(String(line['@timestamp']));
  expect(value, `@timestamp of ${JSON.stringify(line)}`).not.toBeNaN();
  return value;
}
