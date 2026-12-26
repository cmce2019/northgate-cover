import {readFileSync} from 'node:fs';
import {join} from 'node:path';
import {expect, type Page} from '@playwright/test';
import {test} from '../login/login';
import {
  dataRows, doubleText, grid, LIST_OF_QUOTES, LISTS, NEW_QUOTE_WITH_ERRORS, openList, openPolicyWith, openQuoteWith, openView,
  phoneColumns, POLICY_WITH_HISTORY, SEARCH, SESSION_ENDED, settled, VIEWS,
} from './pages';

const FRONTEND = join(__dirname, '../../../../src/frontend');

/** Everything that the console gets from now on, with the errors that nobody caught. */
function consoleOf(page: Page): string[] {
  const written: string[] = [];
  page.on('console', (message) => written.push(`${message.type()}: ${message.text()}`));
  page.on('pageerror', (error) => written.push(`error: ${error.message}`));
  return written;
}

const textSize = (page: Page) => page.evaluate(() => getComputedStyle(document.documentElement).fontSize);

test('S18_AC6 no page asks another address or writes in the console', async ({page, baseURL}) => {
  test.slow();
  const others: string[] = [];
  const written = consoleOf(page);
  page.on('request', (request) => {
    const {protocol, origin} = new URL(request.url());
    if (origin !== new URL(baseURL!).origin && protocol !== 'data:' && protocol !== 'blob:') {
      others.push(request.url());
    }
  });

  // The browser itself writes about an answer 400 or 401, so the errors of a form and the end of a session cannot be here.
  for (const view of VIEWS.filter((one) => ![NEW_QUOTE_WITH_ERRORS, SESSION_ENDED].includes(one))) {
    await test.step(view.name, async () => {
      await page.unrouteAll({behavior: 'wait'});
      await openView(page, view);
      expect({others, written}).toEqual({others: [], written: []});
    });
  }
  for (const list of LISTS) {
    for (const status of Object.keys(list.statuses)) {
      await page.unrouteAll({behavior: 'wait'});
      await (list.path === '/quotes' ? openQuoteWith : openPolicyWith)(page, status);
    }
  }
  expect({others, written}).toEqual({others: [], written: []});
});

for (const list of LISTS) {
  test(`S18_AC6 ${list.heading}: the console stays empty with the text at 200% on a busy computer`, async ({page}) => {
    const written = consoleOf(page);
    await doubleText(page);
    // The browser draws before each timer, as when the computer is busy, so also before the grid measures itself for the first time.
    await page.addInitScript(() => {
      const start = window.setTimeout.bind(window);
      window.setTimeout = ((task: TimerHandler, wait = 0, ...values: unknown[]) =>
        start(task, Math.max(50, wait), ...values)) as typeof window.setTimeout;
    });
    await openList(page, list);
    await settled(page);
    expect(await textSize(page)).toBe('32px');
    expect(written).toEqual([]);
  });

  test(`S18_AC6 ${list.heading}: the console stays empty with the text at 200% while the window gets narrower`, async ({page}) => {
    const written = consoleOf(page);
    await doubleText(page);
    await page.setViewportSize({width: 2400, height: 800});
    await openList(page, list);
    await settled(page);
    for (const width of [2000, 1600, 1300]) {
      await page.setViewportSize({width, height: 800});
      await settled(page);
    }
    expect(await textSize(page)).toBe('32px');
    expect(written).toEqual([]);
  });

  test(`S18_AC6 ${list.heading}: the console stays empty when the text grows to 200%, and the columns grow with it`, async ({page}) => {
    const written = consoleOf(page);
    const columns = () => grid(page).getByRole('columnheader').evaluateAll((headings) =>
      headings.map((heading) => `${heading.textContent!.trim()}: ${Math.round(heading.getBoundingClientRect().width)} px`));
    await page.setViewportSize({width: 1280, height: 800});
    await openList(page, list);
    await settled(page);
    expect(await textSize(page)).toBe('16px');
    await page.evaluate(() => (document.documentElement.style.fontSize = '200%'));
    await settled(page);
    expect(await textSize(page)).toBe('32px');
    expect(written).toEqual([]);

    // As wide as when the list is opened with this text: a grid that does not notice the change would also write nothing.
    const grown = await columns();
    // At 200% this window can be narrow for the grid, which then has the columns of a phone.
    expect([list.columns.length, phoneColumns(list).length]).toContain(grown.length);
    await doubleText(page);
    await page.reload();
    await expect(dataRows(page)).toHaveCount(20);
    await settled(page);
    expect(grown).toEqual(await columns());
  });
}

test('S18_AC6 the pages and styles name no other address, also for a font that is not in use yet', async ({page}) => {
  const texts: Promise<{url: string; text: string}>[] = [];
  page.on('response', (response) => {
    // A redirect of the login has no body.
    if (['document', 'stylesheet'].includes(response.request().resourceType()) && response.status() < 300) {
      texts.push(response.text().then((text) => ({url: response.url(), text})));
    }
  });
  for (const view of [LIST_OF_QUOTES, POLICY_WITH_HISTORY, SEARCH]) {
    await openView(page, view);
  }
  const styles = await page.evaluate(() => Array.from(document.querySelectorAll('style'), ({textContent}) => textContent ?? ''));
  const found = [...await Promise.all(texts), ...styles.map((text) => ({url: 'a style in the page', text}))];
  expect(found.length).toBeGreaterThanOrEqual(3);
  for (const {url, text} of found) {
    expect(text.match(/(url\(|@import|src=|href=)\s*["']?(https?:)?\/\/[^"')\s]*/g), url).toBeNull();
  }
});

test('S18_AC6 the size limits of the build are the ones of before', () => {
  // verify.sh and the image of web run `ng build`, which fails above them.
  const {scripts} = JSON.parse(readFileSync(join(FRONTEND, 'package.json'), 'utf8'));
  expect(scripts.build).toBe('ng build');
  const {build} = JSON.parse(readFileSync(join(FRONTEND, 'angular.json'), 'utf8')).projects.frontend.architect;
  expect(build.defaultConfiguration).toBe('production');
  expect(build.configurations.production.budgets).toEqual([
    {type: 'initial', maximumWarning: '500kB', maximumError: '1MB'},
    {type: 'anyComponentStyle', maximumWarning: '4kB', maximumError: '8kB'},
  ]);
});
