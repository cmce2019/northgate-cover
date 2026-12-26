import {expect, type Page} from '@playwright/test';
import {test} from './login/login';
import {POLICY_ID} from './policies/policies';
import {SearchPage} from './policies/search';
import {QUOTE_ID} from './quotes/quotes';

const available = 'Service: available';
const unavailable = 'Service: unavailable';

/** Everything that the page writes in the console, and every error that nobody caught. */
function watchConsole(page: Page): string[] {
  const written: string[] = [];
  page.on('console', (message) => written.push(`${message.type()}: ${message.text()}`));
  page.on('pageerror', (error) => written.push(`error: ${error.message}`));
  return written;
}

async function expectNavigation(page: Page): Promise<void> {
  const navigation = page.getByRole('navigation');
  await expect(navigation.getByRole('link', {name: 'Policies', exact: true})).toHaveAttribute('href', '/policies');
  await expect(navigation.getByRole('link', {name: 'Quotes', exact: true})).toHaveAttribute('href', '/quotes');
}

for (const path of ['/any/page', '/any', '/policies/a/b', '/quotes/a/b']) {
  test(`S06_AC1 ${path} says that the page does not exist and leads to the search`, async ({page}) => {
    const written = watchConsole(page);
    await page.goto(path);

    const main = page.getByRole('main');
    await expect(main.getByText('This page does not exist.', {exact: true})).toBeVisible();
    await expectNavigation(page);
    await expect(page.getByRole('contentinfo')).toContainText(available);
    expect(new URL(page.url()).pathname).toBe(path);
    expect(written).toEqual([]);

    await main.getByRole('link', {name: 'Search policies', exact: true}).click();
    await expect(page).toHaveURL(/\/policies$/);
    await expect(new SearchPage(page).heading).toBeVisible();
    expect(written).toEqual([]);
  });
}

test('S06_AC1 a quote address that is not an ID shows exactly what an unknown quote shows', async ({page}) => {
  const main = page.getByRole('main');
  const shownFor = async (id: string, status: number): Promise<string> => {
    const answer = page.waitForResponse(`**/api/v1/quotes/${id}`);
    await page.goto(`/quotes/${id}`);
    expect((await answer).status()).toBe(status);
    await expect(main.getByRole('alert')).toHaveText('This quote does not exist.');
    await expect(main.getByRole('link', {name: 'New quote', exact: true})).toHaveAttribute('href', '/quotes/new');
    await expect(page.getByRole('button', {name: 'Try again'})).toHaveCount(0);
    return main.innerText();
  };

  const unknown = await shownFor(QUOTE_ID, 404);
  expect(await shownFor('abc', 400)).toBe(unknown);
});

test('S06_AC4 the search is the first page', async ({page}) => {
  await page.goto('/');
  await expect(page).toHaveURL(/\/policies$/);
  await expect(new SearchPage(page).heading).toBeVisible();
  await expect(new SearchPage(page).text).toBeEnabled();
});

test('S06_AC4 every page has the navigation, and the state of the service at the bottom', async ({page}) => {
  for (const path of ['/', '/policies', `/policies/${POLICY_ID}`, '/quotes', '/quotes/new', `/quotes/${QUOTE_ID}`, '/any/page']) {
    await test.step(path, async () => {
      await page.goto(path);
      await expectNavigation(page);
      const footer = page.getByRole('contentinfo');
      await expect(footer.getByText(available)).toBeVisible();
      await expect(page.getByText(available)).toHaveCount(1);
      const main = page.getByRole('main');
      await expect(main).toHaveCount(1);
      await expect.poll(async () => {
        const [above, below] = [await main.boundingBox(), await footer.boundingBox()];
        return above !== null && below !== null && below.y >= above.y + above.height - 1;
      }, 'the state is under the page').toBe(true);
    });
  }
});

test('S06_AC4 every page says when the service is not available', async ({page}) => {
  await page.route('**/api/v1/health', (route) =>
    route.fulfill({status: 503, contentType: 'application/json', body: '{"status":"DOWN"}'}));
  for (const path of ['/policies', '/quotes/new', '/any/page']) {
    await page.goto(path);
    await expect(page.getByRole('contentinfo').getByText(unavailable)).toBeVisible();
    await expect(page.getByText(available)).toHaveCount(0);
  }
});

test('S06_AC4 the links of the navigation open the policies and the quotes', async ({page}) => {
  await page.goto('/quotes/new');
  await page.getByRole('navigation').getByRole('link', {name: 'Policies', exact: true}).click();
  await expect(new SearchPage(page).heading).toBeVisible();
  await expect(page).toHaveURL(/\/policies$/);
  await page.getByRole('navigation').getByRole('link', {name: 'Quotes', exact: true}).click();
  await expect(page.getByRole('heading', {name: 'Quotes', exact: true})).toBeVisible();
  await expect(page).toHaveURL(/\/quotes$/);
});

test('S06_AC4 the link of an unknown policy opens the search', async ({page}) => {
  await page.goto(`/policies/${POLICY_ID}`);
  await expect(page.getByRole('main').getByRole('alert')).toHaveText('This policy does not exist.');
  await page.getByRole('main').getByRole('link', {name: 'Search policies', exact: true}).click();
  await expect(page).toHaveURL(/\/policies$/);
  await expect(new SearchPage(page).heading).toBeVisible();
  await expect(new SearchPage(page).text).toBeEnabled();
});
