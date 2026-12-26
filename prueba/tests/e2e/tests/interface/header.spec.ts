import {expect, type Page} from '@playwright/test';
import {test} from '../login/login';
import {header, LISTS, openPolicyWith, openQuoteWith, openView, UNKNOWN_ADDRESS, VIEWS, type View} from './pages';

/** The names of the links that are marked as the current section. */
const current = (page: Page): Promise<string[]> =>
  page.locator('header nav a[aria-current="page"]').allInnerTexts().then((names) => names.map((name) => name.trim()));

async function expectHeader(page: Page, section: View['section']): Promise<void> {
  await expect(header(page)).toHaveCount(1);
  await expect(header(page).getByText('Northgate Cover', {exact: true})).toBeVisible();
  const navigation = header(page).getByRole('navigation');
  await expect(page.getByRole('navigation')).toHaveCount(1);
  for (const [name, address] of [['Policies', '/policies'], ['Quotes', '/quotes']]) {
    const link = navigation.getByRole('link', {name, exact: true});
    await expect(link).toBeVisible();
    await expect(link).toHaveAttribute('href', address);
  }
  await expect.poll(() => current(page), 'the current section').toEqual(section ? [section] : []);
}

for (const view of VIEWS.filter(({dialog}) => !dialog)) {
  test(`S18_AC2 the ${view.name} has the header, the navigation and its section`, async ({page}) => {
    await openView(page, view);
    await expectHeader(page, view.section);
  });
}

test('S18_AC2 the header has the same place and texts on every page, and the section follows the agent', async ({page}) => {
  await openView(page, UNKNOWN_ADDRESS);
  // The name of the agent comes from the login (E19_AC4).
  await expect(header(page)).toContainText('Alba Marsh');
  const texts = await header(page).innerText();
  const place = await header(page).boundingBox();
  const expectSame = async () => {
    await expect(header(page)).toContainText('Alba Marsh');
    expect(await header(page).innerText()).toBe(texts);
    expect(await header(page).boundingBox()).toEqual(place);
  };

  for (const {heading} of LISTS) {
    await header(page).getByRole('link', {name: heading, exact: true}).click();
    await expect(page.getByRole('heading', {name: heading, exact: true})).toBeVisible();
    await expectHeader(page, heading as View['section']);
    await expectSame();
  }
  // The filters and the page of a list do not leave its section.
  await page.goto('/quotes?status=EXPIRED&page=1');
  await expectHeader(page, 'Quotes');
  await expectSame();
  await openQuoteWith(page, 'READY');
  await expectHeader(page, 'Quotes');
  await expectSame();
  await openPolicyWith(page, 'ACTIVE');
  await expectHeader(page, 'Policies');
  await expectSame();
});
