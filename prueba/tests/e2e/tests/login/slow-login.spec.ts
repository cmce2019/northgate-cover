import {setTimeout as wait} from 'node:timers/promises';
import {expect} from '@playwright/test';
import {test} from './login';
import {AUTH_PATH} from './tokens';

/*
 * The page of `test` waits for the login before the 5 s of the first look begin (E36). Without that wait a login server that is only slow
 * fails any test of the page.
 */
const heading = {name: 'Policies', exact: true};

/** More than the 5 s of an `expect`, and less than the 12 s that the page gives its login. */
const SLOW_LOGIN_MS = 6_000;

test('E36_AC1 a login of 6 s does not use up the time of the first look at the page', async ({page}) => {
  test.slow();
  let held = 0;
  await page.route((address) => address.pathname === AUTH_PATH, async (route) => {
    held++;
    await wait(SLOW_LOGIN_MS);
    await route.continue();
  });

  await page.goto('/policies');
  await expect(page.getByRole('heading', heading)).toBeVisible();
  expect(held, 'slow logins after goto').toBe(1);

  await page.reload();
  await expect(page.getByRole('heading', heading)).toBeVisible();
  expect(held, 'slow logins after goto and reload').toBe(2);
});

test('E36_AC2 a page whose application never starts fails after 15 s', async ({page}) => {
  test.slow();
  const isScript = (address: URL) => address.pathname.endsWith('.js');
  await page.route(isScript, (route) => route.fulfill({contentType: 'text/javascript', body: ''}));
  let loaded = 0;
  page.once('load', () => (loaded = performance.now()));

  const message = await page.goto('/policies').then(() => 'goto did not fail', (error: Error) => error.message);
  const seconds = (performance.now() - loaded) / 1000;
  expect(message).toContain('the application has started, so its login has ended');
  expect(message, 'no address and no token').not.toMatch(/https?:|localhost|127\.0\.0\.1|\/policies|\/auth|(code|state)=|eyJ/);
  expect(loaded, 'the empty page was loaded').toBeGreaterThan(0);
  expect(seconds, 'seconds from the empty page to the failure').toBeGreaterThan(14.9);
  expect(seconds, 'seconds from the empty page to the failure').toBeLessThan(20);

  // With its scripts the same page starts, so it was their absence that failed.
  await page.unroute(isScript);
  await page.goto('/policies');
  await expect(page.getByRole('heading', heading)).toBeVisible();
});
