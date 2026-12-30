import AxeBuilder from '@axe-core/playwright';
import {expect} from '@playwright/test';
import {test} from '../login/login';
import {expectPolicy, issueButton} from '../policies/policies';
import {day, expectDetails, QuoteForm} from '../quotes/quotes';
import {keysOfDate, tabTo} from './focus';
import {CHECKED_BY_AXE, COMPUTER, header, openView, PHONE} from './pages';

for (const size of [PHONE, COMPUTER]) {
  for (const view of CHECKED_BY_AXE) {
    test(`S18_AC5 axe finds nothing on the ${view.name}, ${size.width} px`, async ({page}) => {
      await page.setViewportSize(size);
      await openView(page, view);
      const {violations} = await new AxeBuilder({page}).withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa']).analyze();
      expect(violations.map(({id, nodes}) => ({id, nodes: nodes.map(({html, failureSummary}) => `${html} ${failureSummary}`)}))).toEqual([]);
    });
  }
}

test('S18_AC5 an agent creates a quote and issues it with the keyboard only, and always sees the focus', async ({page, request}) => {
  test.slow();
  const keys = await keysOfDate(page, day(0));
  const name = `Keyboard Shop ${Date.now()}`;
  await page.goto('/quotes');
  await expect(header(page)).toBeVisible();
  await tabTo(page, page.getByRole('main').getByRole('link', {name: 'New quote', exact: true}));
  await page.keyboard.press('Enter');

  const form = new QuoteForm(page);
  await expect(form.create).toBeEnabled();
  await tabTo(page, form.name);
  await page.keyboard.type(name);
  await tabTo(page, form.type);
  await page.keyboard.type('Retail');
  await expect(form.type.locator('option:checked')).toHaveText('Retail shop');
  await tabTo(page, form.value);
  await page.keyboard.type('300000.00');
  await tabTo(page, form.startDate);
  await page.keyboard.type(keys);
  await expect(form.startDate).toHaveValue(day(0));
  await tabTo(page, form.create);
  await page.keyboard.press('Enter');

  await expectDetails(page, {'Business name': name, 'Annual premium': '€630.00', Status: 'Ready'});
  await tabTo(page, issueButton(page));
  await page.keyboard.press('Enter');
  await expect(page).toHaveURL(/\/policies\/[0-9a-f-]{36}$/);
  const {number} = await (await request.get(`/api/v1${new URL(page.url()).pathname}`)).json();
  await expectPolicy(page, number, {'Business name': name, Status: 'Active'});
});
