import {readFileSync} from 'node:fs';
import {join} from 'node:path';
import {expect, test} from '@playwright/test';
import {
  LIST_OF_QUOTES, LISTS, NEW_QUOTE_WITH_ERRORS, openPolicyWith, openQuoteWith, openView, POLICY_WITH_HISTORY, SEARCH, VIEWS,
} from './pages';

const FRONTEND = join(__dirname, '../../../../src/frontend');

test('S18_AC6 no page asks another address or writes in the console', async ({page, baseURL}) => {
  test.slow();
  const others: string[] = [];
  const written: string[] = [];
  page.on('request', (request) => {
    const {protocol, origin} = new URL(request.url());
    if (origin !== new URL(baseURL!).origin && protocol !== 'data:' && protocol !== 'blob:') {
      others.push(request.url());
    }
  });
  page.on('console', (message) => written.push(`${message.type()}: ${message.text()}`));
  page.on('pageerror', (error) => written.push(`error: ${error.message}`));

  // The browser itself writes about an answer 400, so the errors of a form cannot be here.
  for (const view of VIEWS.filter((one) => one !== NEW_QUOTE_WITH_ERRORS)) {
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

test('S18_AC6 the pages and styles name no other address, also for a font that is not in use yet', async ({page}) => {
  const texts: Promise<{url: string; text: string}>[] = [];
  page.on('response', (response) => {
    if (['document', 'stylesheet'].includes(response.request().resourceType())) {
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
