import {expect, type APIRequestContext, type Locator, type Page, type Route} from '@playwright/test';
import {randomUUID} from 'node:crypto';
import {AGENTS, authorization} from '../login/login';
import type {CancelForm} from './cancellations';
import {POLICY_API, type withETag} from './endorsements';

/* A policy that another agent changes while it is open (S11). */

export const NOTICE = 'This policy was updated. Reload to see the changes.';
export const CHANGED = 'The policy has changed since you opened it. Reload it and try again.';
export const OVER = {CANCELLED: 'This policy is cancelled.', EXPIRED: 'This policy has expired.'};
/** More than the 10 seconds in which the page asks only once. */
export const NEXT_CHECK_MS = 10_500;

export const notice = (page: Page): Locator => page.getByText(NOTICE, {exact: true});
/** The line with the insured value that the policy has now, in one of the forms. */
export const currentValue = (form: Locator): Locator => form.getByText(/^\s*Current value:/);
/** The form with this button. */
export const formOf = (button: Locator): Locator => button.locator('xpath=ancestor::form');

/** Playwright never hides a page, so the page is told what the browser says when the agent goes to another tab, or comes back. */
async function tellVisibility(page: Page, state: 'hidden' | 'visible'): Promise<void> {
  await page.evaluate((now) => {
    Object.defineProperty(document, 'visibilityState', {configurable: true, get: () => now});
    Object.defineProperty(document, 'hidden', {configurable: true, get: () => now === 'hidden'});
    document.dispatchEvent(new Event('visibilitychange', {bubbles: true}));
  }, state);
}

export const leaveTab = (page: Page): Promise<void> => tellVisibility(page, 'hidden');

export async function comeBack(page: Page): Promise<void> {
  await leaveTab(page);
  await tellVisibility(page, 'visible');
}

/** Comes back when the page may ask again, and waits for the notice. The test has changed the policy, and installed the clock. */
export async function comeBackToNotice(page: Page): Promise<void> {
  await page.clock.runFor(NEXT_CHECK_MS);
  await comeBack(page);
  await expect(notice(page)).toBeVisible();
}

/** The paths of the policies that the page asks for from now on, in their order. */
export function loadsOf(page: Page): string[] {
  const loads: string[] = [];
  page.on('request', (request) => {
    const {pathname} = new URL(request.url());
    if (request.method() === 'GET' && /^\/api\/v1\/policies\/[0-9a-f-]{36}$/.test(pathname)) {
      loads.push(pathname);
    }
  });
  return loads;
}

/** From now on each request for the policy waits here until the test answers it. */
export async function holdLoads(page: Page): Promise<Route[]> {
  const held: Route[] = [];
  await page.route(POLICY_API, (route) => {
    held.push(route);
  });
  return held;
}

/** Another policy in the same page, as Back of the browser does it. */
export async function openOther(page: Page, policy: {id: string; number: string},
  current: () => ReturnType<typeof withETag>): Promise<void> {
  await page.route(`**/api/v1/policies/${policy.id}`, (route) => route.fulfill(current()));
  await page.evaluate((path) => {
    history.pushState(null, '', path);
    dispatchEvent(new PopStateEvent('popstate'));
  }, `/policies/${policy.id}`);
  await expect(page.locator('h1')).toHaveText(`Policy ${policy.number}`);
}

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

/** What the agent has typed in both forms. */
const TYPED = {endorsement: ['400000.00', '2027-06-24', 'Less stock'], cancellation: ['2027-09-14', 'Shop closed']} as const;

export async function fillBoth(form: CancelForm): Promise<void> {
  await form.endorsement.fill(...TYPED.endorsement);
  await form.fill(...TYPED.cancellation);
}

export async function expectBothKept(form: CancelForm): Promise<void> {
  await form.endorsement.expectValues(...TYPED.endorsement);
  await form.expectValues(...TYPED.cancellation);
}
