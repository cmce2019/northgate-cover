import {expect, type APIRequestContext, type Locator} from '@playwright/test';
import {randomUUID} from 'node:crypto';
import {AGENTS, authorization} from '../login/login';
export const CHANGED = 'The policy has changed since you opened it. Reload it and try again.';
/** The line with the newest insured value of the policy, in one of the forms. */
export const latestValue = (form: Locator): Locator => form.getByText(/^\s*Latest insured value:/);
/** The form with this button. */
export const formOf = (button: Locator): Locator => button.locator('xpath=ancestor::form');

/** Bruno Field changes a policy that Alba Marsh has open. */
export async function changeAsColleague(request: APIRequestContext, id: string, path: 'endorsements' | 'cancellation', etag: string,
  data: Record<string, string>): Promise<void> {
  const answer = await request.post(`/api/v1/policies/${id}/${path}`, {
    headers: {...(await authorization(process.env['BASE_URL']!, 'agent-b')), 'Idempotency-Key': randomUUID(), 'If-Match': etag}, data,
  });
  expect(answer.status(), await answer.text()).toBe(200);
  const {movements} = await answer.json();
  expect(movements.at(-1).recordedBy.name).toBe(AGENTS['agent-b'].name);
}
