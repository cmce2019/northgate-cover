import {createServer} from 'node:http';
import type {AddressInfo} from 'node:net';
import {expect, type Page} from '@playwright/test';
import {takeTurn, test} from '../login/login';

const url = process.env['BASE_URL']!;

async function openPolicies(page: Page): Promise<void> {
  await page.goto('/policies');
  await expect(page.getByRole('heading', {name: 'Policies', exact: true})).toBeVisible();
}

/** Puts a script and a picture that cannot be read into the page, as a text of somebody else could, and says what ran. */
const addInlineScripts = (page: Page) => page.evaluate(() => new Promise<string[]>((resolve) => {
  const ran: string[] = [];
  Object.assign(window, {ranInline: (name: string) => ran.push(name)});
  const script = document.createElement('script');
  script.textContent = 'ranInline("script")';
  document.body.append(script);
  const box = document.createElement('div');
  box.innerHTML = '<img src="data:image/png;base64,AAAA" onerror="ranInline(\'onerror\')">';
  // Added after the attribute, so it is called after it: then both had their chance.
  box.querySelector('img')!.addEventListener('error', () => resolve(ran));
  document.body.append(box);
}));

test('S40_AC2 S40_AC6 an inline script and an onerror do not run, and the listener of the page tests notices both', async ({browser, storageState, page, blocked}) => {
  // The same page in a browser that ignores the policy: there both run, so the next part proves that the policy stops them.
  const ignoring = await browser.newContext({baseURL: url, storageState, bypassCSP: true});
  const without = await ignoring.newPage();
  await takeTurn();
  await openPolicies(without);
  expect(await addInlineScripts(without), 'what runs without the policy').toEqual(['script', 'onerror']);
  await ignoring.close();
  expect(blocked).toEqual([]);

  await openPolicies(page);
  expect(await addInlineScripts(page), 'what runs with the policy').toEqual([]);
  await expect.poll(() => blocked.length, {message: 'what the listener got'}).toBe(2);
  // Taken out here, or this test would fail because of them.
  expect(blocked.splice(0).sort()).toEqual([
    `script-src-attr blocked inline at ${url}/policies`, `script-src-elem blocked inline at ${url}/policies`,
  ]);
});

test('S40_AC2 a page of another address cannot show the application in a frame', async ({page}) => {
  // An error of Nginx has no such header. It shows that this page can have a frame with something of our address.
  const other = createServer((_request, response) => response.setHeader('Content-Type', 'text/html').end(
    `<!doctype html><title>Another site</title><iframe name="error" src="${url}/api"></iframe><iframe name="application" src="${url}/policies"></iframe>`));
  await new Promise<void>((resolve) => other.listen(0, '127.0.0.1', resolve));
  try {
    const shown: Record<string, string[]> = {error: [], application: []};
    page.on('framenavigated', (frame) => shown[frame.name()]?.push(frame.url().split('?')[0]));
    await page.goto(`http://127.0.0.1:${(other.address() as AddressInfo).port}/`);
    await expect(page.frameLocator('[name=error]').getByText('There is nothing at this address.')).toBeVisible();
    // The page that the browser itself writes, and never one of ours before it.
    await expect.poll(() => shown, {message: 'what each frame showed, in its order'})
      .toEqual({error: [`${url}/api`], application: ['chrome-error://chromewebdata/']});
  } finally {
    other.closeAllConnections();
    other.close();
  }
});
