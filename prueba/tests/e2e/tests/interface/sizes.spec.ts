import {expect, type Page} from '@playwright/test';
import {test} from '../login/login';
import {CancelForm} from '../policies/cancellations';
import {issueButton} from '../policies/policies';
import {expectFigure, IN_FORCE} from '../policies/summary';
import {day, detail, QuoteForm, titleStatus} from '../quotes/quotes';
import {measure} from './measure';
import {
  dataRows, doubleText, grid, header, LIST_OF_QUOTES, LISTS, LONG_NAME, NEW_QUOTE, openList, openView, PHONE, phoneColumns, SEARCH,
  settled, SIZES, VIEWS,
} from './pages';

const NOTHING_LOST = {sideways: 0, hidden: [], overlaps: [], scrolled: []};

for (const size of SIZES) {
  for (const text of [100, 200]) {
    for (const view of VIEWS) {
      test(`S18_AC4 ${view.name}, ${size.width} px, text at ${text}%: nothing is cut, covered or to the side`, async ({page}) => {
        test.slow();
        await page.setViewportSize(size);
        if (text === 200) {
          await doubleText(page);
        }
        await openView(page, view);
        expect(await page.evaluate(() => getComputedStyle(document.documentElement).fontSize)).toBe(text === 200 ? '32px' : '16px');
        if (view.dialog) {
          expect(await measure(page, {inside: 'dialog[open]'})).toEqual(NOTHING_LOST);
        } else {
          expect(await measure(page)).toEqual(NOTHING_LOST);
        }
        if (view === LIST_OF_QUOTES || view === SEARCH) {
          // Whole, and not an end with three dots. That each of its lines can be seen is in the measure.
          await expect(dataRows(page).getByText(LONG_NAME, {exact: true})).toHaveCount(1);
        }
      });
    }
  }
}

for (const list of LISTS) {
  test(`S18_AC4 ${list.heading}: a phone shows ${list.first.join(', ')} of each row without scrolling`, async ({page}) => {
    await page.setViewportSize(PHONE);
    await openList(page, list, 6);
    await settled(page);
    await expect(header(page)).toBeVisible();

    const {hidden} = await measure(page, {scrollBoxes: false});
    const expected = list.first.flatMap((column) => {
      const index = list.columns.indexOf(column);
      return [column, ...Array.from({length: 6}, (_, row) => list.texts(row)[index])];
    });
    const missing = expected.filter((text) => hidden.includes(`"${text.slice(0, 40)}"`));
    expect(missing).toEqual([]);
  });
}

/** The headings with a line that is not whole inside the header, with the pixels that it is out. */
function cutHeadings(page: Page): Promise<string[]> {
  return grid(page).getByRole('columnheader').evaluateAll((headings) => headings.flatMap((heading) => {
    const text = document.createRange();
    text.selectNodeContents(heading);
    const lines = Array.from(text.getClientRects()).filter(({width, height}) => width > 0 && height > 0);
    const room = heading.getBoundingClientRect();
    const out = Math.max(...lines.map(({top, bottom}) => Math.max(room.top - top, bottom - room.bottom)));
    // Half a pixel is only how the browser rounds.
    return out <= 0.5 ? [] : [`${heading.textContent!.trim()}: ${out} px`];
  }));
}

// `measure` forgives 12% of a line at each edge, and a heading of three lines in a header for two is out by less.
for (const list of LISTS) {
  for (const text of [100, 200]) {
    test(`S18_AC4 ${list.heading}, text at ${text}%: the header has room for every line of each heading`, async ({page}) => {
      if (text === 200) {
        await doubleText(page);
      }
      await openList(page, list, 6);
      const cut: Record<number, string[]> = {};
      for (const size of SIZES) {
        await page.setViewportSize(size);
        await settled(page);
        const headings = grid(page).getByRole('columnheader');
        if (text === 100) {
          await expect(headings).toHaveCount(size === PHONE ? phoneColumns(list).length : list.columns.length);
        } else {
          // With the text at 200% a wider window can also be narrow for the grid.
          await expect.poll(() => headings.count()).toBeGreaterThanOrEqual(phoneColumns(list).length);
        }
        cut[size.width] = await cutHeadings(page);
      }
      expect(cut).toEqual({360: [], 768: [], 1280: []});
    });
  }
}

/** The options that a closed `select` would cut, with the pixels that they need and have. */
async function cutOptions(page: Page): Promise<string[]> {
  const lists = page.getByRole('main').locator('select');
  await expect(lists).toHaveCount(1);
  return lists.evaluate((element) => {
    const list = element as HTMLSelectElement;
    return Array.from(list.options, ({text}) => {
      // The browser draws the text, so nothing can measure it. A copy with only this option and no limit is as wide as it needs.
      const copy = list.cloneNode() as HTMLSelectElement;
      copy.add(new Option(text));
      copy.style.cssText = 'position: absolute; width: max-content; min-width: 0; max-width: none; height: auto; min-height: 0; max-height: none';
      list.after(copy);
      const [needs, has] = [copy, list].map((one) => one.getBoundingClientRect());
      copy.remove();
      return needs.width > has.width + 0.5 || needs.height > has.height + 0.5
        ? `${text}: ${needs.width} x ${needs.height} in ${has.width} x ${has.height}` : '';
    }).filter(Boolean);
  });
}

// Only with the text at 200% may a closed select cut its option.
for (const size of SIZES) {
  for (const view of [LIST_OF_QUOTES, NEW_QUOTE, SEARCH]) {
    test(`S18_AC4 ${view.name}, ${size.width} px: the closed select shows each of its options whole`, async ({page}) => {
      await page.setViewportSize(size);
      await openView(page, view);
      expect(await cutOptions(page)).toEqual([]);
    });
  }
}

/** What a click must reach to use the control. For a field it is the outlined box of Material around it. */
async function expectHighEnough(page: Page, inside = 'body'): Promise<void> {
  const low = await page.evaluate((selector) =>
    Array.from(document.querySelector(selector)!.querySelectorAll('nav a, button, input, select, textarea'))
      .filter((control) => control.checkVisibility({visibilityProperty: true}))
      .map((control) => {
        const box = control.closest('.mat-mdc-text-field-wrapper') ?? control;
        return {control: `${control.tagName} ${control.id || control.textContent!.trim()}`, height: box.getBoundingClientRect().height};
      })
      .filter(({height}) => height < 44), inside);
  expect(low).toEqual([]);
}

for (const view of VIEWS) {
  test(`S18_AC4 ${view.name}: buttons, fields and links of the navigation are at least 44 px high on a phone`, async ({page}) => {
    await page.setViewportSize(PHONE);
    await openView(page, view);
    await expectHighEnough(page, view.dialog ? 'dialog[open]' : 'body');
  });
}

for (const view of VIEWS.filter(({dialog}) => !dialog)) {
  test(`S18_AC4 ${view.name}: a click anywhere in the box of a field gives it the focus on a phone`, async ({page}) => {
    await page.setViewportSize(PHONE);
    await openView(page, view);
    const fields = page.getByRole('main').locator('input, select, textarea');
    for (const field of await fields.all()) {
      const box = field.locator('xpath=ancestor-or-self::*[contains(concat(" ", @class, " "), " mat-mdc-text-field-wrapper ")][1]');
      await expect(box, 'the field is in an outlined box').toHaveCount(1);
      await box.scrollIntoViewIfNeeded();
      const {width, height} = (await box.boundingBox())!;
      for (const position of [{x: 4, y: 4}, {x: width / 2, y: height - 4}, {x: width - 4, y: height / 2}]) {
        await field.evaluate((element) => (element as HTMLElement).blur());
        await box.click({position});
        await expect(field).toBeFocused();
        // Closes the options of a select or the calendar of a date.
        await page.keyboard.press('Escape');
      }
    }
  });
}

test('S18_AC4 on a phone an agent creates a quote, issues it, endorses the policy and cancels it', async ({page}) => {
  test.slow();
  await page.setViewportSize(PHONE);
  const expectFits = async () => {
    await settled(page);
    await expect(header(page)).toBeVisible();
    expect(await measure(page)).toEqual(NOTHING_LOST);
  };
  const quote = new QuoteForm(page);
  await quote.open();
  await quote.fill(`Phone Shop ${Date.now()}`, 'Retail shop', '300000.00', day(0));
  await expectFits();
  await quote.create.click();
  await expect(detail(page, 'Annual premium')).toHaveText('€630.00');
  await expectFits();
  await issueButton(page).click();

  const policy = new CancelForm(page);
  await expect(page).toHaveURL(/\/policies\/[0-9a-f-]{36}$/);
  await expect(titleStatus(page)).toHaveText('Active');
  await expectFits();
  await policy.endorsement.fill('600000.00', day(0), 'More stock');
  await policy.endorsement.endorse.click();
  await expect(policy.endorsement.question).toBeVisible();
  expect(await measure(page, {inside: 'dialog[open]'})).toEqual(NOTHING_LOST);
  await policy.endorsement.confirm.click();
  await expect(policy.endorsement.saved).toBeVisible();
  await expectFigure(page, IN_FORCE, '€1,386.00', '€600,000.00');
  await expectFits();

  await policy.fill(day(1), 'Shop closed');
  await policy.cancel.click();
  await expect(policy.question).toBeVisible();
  expect(await measure(page, {inside: 'dialog[open]'})).toEqual(NOTHING_LOST);
  await policy.confirm.click();
  await expect(policy.saved).toBeVisible();
  await expect(titleStatus(page)).toHaveText('Cancelled');
  await expectFits();
});
