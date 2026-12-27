import AxeBuilder from '@axe-core/playwright';
import {expect} from '@playwright/test';
import {test} from '../login/login';
import {expectPolicy, issueButton} from '../policies/policies';
import {day, expectDetails, QuoteForm} from '../quotes/quotes';
import {expectFocusSeen, keysOfDate, rememberUnfocused, tabTo} from './focus';
import {CHECKED_BY_AXE, COMPUTER, header, openView, PHONE, SIZES, VIEWS} from './pages';

for (const size of SIZES) {
  for (const view of CHECKED_BY_AXE) {
    test(`S18_AC5 axe finds nothing on the ${view.name}, ${size.width} px`, async ({page}) => {
      await page.setViewportSize(size);
      await openView(page, view);
      const {violations} = await new AxeBuilder({page}).withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa']).analyze();
      expect(violations.map(({id, nodes}) => ({id, nodes: nodes.map(({html, failureSummary}) => `${html} ${failureSummary}`)}))).toEqual([]);
    });
  }
}

for (const size of [COMPUTER, PHONE]) {
  for (const view of VIEWS) {
    test(`S18_AC5 the focus is seen at every stop of Tab on the ${view.name}, ${size.width} px`, async ({page}) => {
      await page.setViewportSize(size);
      await openView(page, view);
      await rememberUnfocused(page);
      // Where the focus is now: a date has several stops, and every other thing one. Empty outside the page or at the start again.
      const stop = () => page.evaluate(() => {
        const element = document.activeElement!;
        const last = document.querySelector('[data-stop=last]');
        if (element === document.body || (element !== last && element.hasAttribute('data-stop'))) {
          return '';
        }
        last?.setAttribute('data-stop', 'seen');
        element.setAttribute('data-stop', 'last');
        return `${element.tagName} ${element.id || element.textContent!.trim().slice(0, 20)}`;
      });

      const stops: string[] = [];
      // An error or a question already put the focus somewhere, which must be seen too.
      if (!(await stop())) {
        await page.keyboard.press('Tab');
        stops.push(await stop());
      }
      for (let presses = 0; presses < 60; presses++) {
        await expectFocusSeen(page);
        await page.keyboard.press('Tab');
        const next = await stop();
        if (!next) {
          break;
        }
        stops.push(next);
      }
      expect(stops.length, stops.join()).toBeGreaterThanOrEqual(view.dialog ? 1 : 2);
      expect(stops.length, stops.join()).toBeLessThan(60);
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
