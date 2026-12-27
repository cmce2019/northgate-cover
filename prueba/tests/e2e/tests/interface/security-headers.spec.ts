import {createServer, request as httpRequest} from 'node:http';
import type {AddressInfo} from 'node:net';
import {expect, type Page} from '@playwright/test';
import {LoginPage, takeTurn, test} from '../login/login';

const url = process.env['BASE_URL']!;

const POLICY = "default-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; object-src 'none'; base-uri 'self'; "
  + "form-action 'self'; frame-ancestors 'none'";
/** In the order of their names. One that is sent twice would be here twice. */
const OURS = [['content-security-policy', POLICY], ['referrer-policy', 'same-origin'], ['x-content-type-options', 'nosniff']];
const NAMES = OURS.map(([name]) => name);

type Raw = {status: number; type: string; security: string[][]; body: string};

/** The lines as they were sent. `fetch` and Playwright join two headers with the same name. */
function ask(address: string): Promise<Raw> {
  return new Promise((resolve, reject) => {
    httpRequest(new URL(address, url), (response) => {
      let body = '';
      response.setEncoding('utf8');
      response.on('data', (chunk: string) => (body += chunk));
      response.on('end', () => {
        const lines = response.rawHeaders.flatMap((name, index, all) => index % 2 === 0 ? [[name.toLowerCase(), all[index + 1]]] : []);
        const security = lines.filter(([name]) => NAMES.includes(name)).sort(([one], [other]) => one.localeCompare(other));
        resolve({status: response.statusCode!, type: (response.headers['content-type'] ?? '').split(';')[0], security, body});
      });
    }).on('error', reject).end();
  });
}

const fileOfTheBuild = async (pattern: RegExp): Promise<string> => {
  const [, file] = pattern.exec((await ask('/')).body) ?? [];
  expect(file, `a file ${pattern} in index.html`).toBeDefined();
  return `/${file}`;
};

const FILES: {name: string; address: () => Promise<string>; type: RegExp}[] = [
  ...['/', '/policies', '/index.html', '/no-such-page', '/no-such-file.js'].map((address) =>
    ({name: address, address: async () => address, type: /^text\/html$/})),
  {name: '/favicon.ico', address: async () => '/favicon.ico', type: /^image\/x-icon$/},
  {name: '/login.json', address: async () => '/login.json', type: /^application\/json$/},
  {name: 'a script of the build', address: () => fileOfTheBuild(/<script\b[^>]*\ssrc="([^"]+\.js)"/), type: /^(text|application)\/javascript$/},
  {name: 'the styles of the build', address: () => fileOfTheBuild(/<link\b[^>]*\shref="([^"]+\.css)"/), type: /^text\/css$/},
];

for (const {name, address, type} of FILES) {
  test(`S40_AC2 the three security headers are sent once with ${name}`, async () => {
    const answer = await ask(await address());
    expect(answer.status).toBe(200);
    expect(answer.type, 'the file that was asked for').toMatch(type);
    expect(answer.security).toEqual(OURS);
  });
}

test('S40_AC2 the API and the login server keep their own security headers, and Nginx adds none', async () => {
  const [health, refused, login] = [await ask('/api/v1/health'), await ask('/api/v1/policies'), await ask(new LoginPage(url).address())];
  expect([health.status, refused.status, login.status]).toEqual([200, 401, 200]);
  expect(health.security).toEqual([['x-content-type-options', 'nosniff']]);
  expect(refused.security).toEqual([['x-content-type-options', 'nosniff']]);
  expect(login.security).toEqual([
    ['content-security-policy', "frame-src 'self'; frame-ancestors 'self'; object-src 'none';"],
    ['referrer-policy', 'no-referrer'],
    ['x-content-type-options', 'nosniff'],
  ]);
});

test('S40_AC2 index.html has no script, style or handler inside, and loads its own for every screen', async () => {
  const {body} = await ask('/');
  const tags = (pattern: RegExp) => body.match(pattern) ?? [];
  expect.soft(tags(/<script\b(?![^>]*\ssrc=)[^>]*>/gi), 'scripts inside').toEqual([]);
  expect.soft(tags(/<style\b[^>]*>/gi), 'styles inside').toEqual([]);
  expect.soft(tags(/<[^>]*\son[a-z]+\s*=[^>]*>/gi), 'handlers inside').toEqual([]);
  expect(tags(/<script\b[^>]*\ssrc="[^"]+\.js"[^>]*>/gi).length, 'scripts of the build').toBeGreaterThan(0);
  const styles = tags(/<link\b[^>]*\srel="stylesheet"[^>]*>/gi);
  expect(styles, 'styles of the build').toHaveLength(1);
  expect(styles[0], 'not only for a printer').not.toMatch(/\smedia=/);
});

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
