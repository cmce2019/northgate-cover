import {expect} from '@playwright/test';
import {test} from './login/login';

const available = 'Service: available';
const unavailable = 'Service: unavailable';

test('E01_AC2 the page shows the state that the API gives through Nginx', async ({page}) => {
  const answer = page.waitForResponse((response) => new URL(response.url()).pathname === '/api/v1/health');
  await page.goto('/');

  const response = await answer;
  expect(new URL(response.url()).origin).toBe(new URL(page.url()).origin);
  expect(response.status()).toBe(200);
  expect(response.headers()['content-type']).toMatch(/^application\/json/);
  expect((await response.json()).status).toBe('UP');
  await expect(page.getByText(available)).toBeVisible();
  await expect(page.getByText(unavailable)).toHaveCount(0);
});

test('E01_AC2 the page waits for the first answer', async ({page}) => {
  let release = () => {};
  const held = new Promise<void>((done) => (release = done));
  await page.route('**/api/v1/health', async (route) => {
    await held;
    await route.continue();
  });
  const asked = page.waitForRequest('**/api/v1/health');
  await page.goto('/');
  await asked;
  await expect(page.getByText(/Service: (un)?available/)).toHaveCount(0);

  release();
  await expect(page.getByText(available)).toBeVisible();
});

test('E01_AC3 any answer other than UP, or none, shows the service as unavailable', async ({page}) => {
  const answers = [
    {status: 503, contentType: 'application/json', body: '{"status":"DOWN"}'},
    {status: 200, contentType: 'application/json', body: '{"status":"DOWN"}'},
    {status: 503, contentType: 'text/html', body: '<html></html>'},
    undefined,
  ];
  for (const answer of answers) {
    await page.unrouteAll();
    await page.route('**/api/v1/health', (route) => (answer ? route.fulfill(answer) : route.abort()));
    await page.goto('/');
    await expect(page.getByText(unavailable), JSON.stringify(answer)).toBeVisible();
    await expect(page.getByText(available)).toHaveCount(0);
  }
});

test('E01_AC7 a deep link returns the Angular application', async ({page, request}) => {
  const home = await request.get('/');
  const deep = await request.get('/any/page');
  expect(deep.status()).toBe(200);
  expect(deep.headers()['content-type']).toMatch(/^text\/html/);
  expect(await deep.text()).toBe(await home.text());

  const scripts: {url: string; status: number; type: string}[] = [];
  page.on('response', (response) => {
    if (response.request().resourceType() === 'script') {
      scripts.push({url: response.url(), status: response.status(), type: response.headers()['content-type'] ?? ''});
    }
  });
  await page.goto('/any/page');
  // Angular writes its version when it starts, so the scripts were found from the deep path too.
  await expect(page.locator('[ng-version]')).toBeAttached();
  expect(scripts.length).toBeGreaterThan(0);
  for (const script of scripts) {
    expect(script.status, script.url).toBe(200);
    expect(script.type, script.url).toContain('javascript');
  }
});

for (const path of ['/api/nothing', '/api/v1/nothing', '/api/v1/any/page', '/api/index.html', '/api/']) {
  test(`E01_AC7 ${path} never returns the HTML of the application`, async ({request}) => {
    const home = await (await request.get('/')).text();
    const script = /<script[^>]*src="([^"]+)"/.exec(home)?.[1];
    expect(script, 'the application has a script').toBeTruthy();

    const response = await request.get(path, {headers: {Accept: 'text/html'}});
    expect(response.status()).toBeGreaterThanOrEqual(400);
    expect(await response.text()).not.toContain(script);
  });
}
