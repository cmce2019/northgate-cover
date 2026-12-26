import {expect, type Page} from '@playwright/test';
import {test} from '../login/login';
import {movementsTable} from '../policies/history';
import {APPROVED, dataRows, doubleText, grid, LISTS, openList, openView, POLICY_SCHEDULED, settled, SIZES, VIEWS} from './pages';
import AxeBuilder from '@axe-core/playwright';

/** Everything that the console gets from now on, with the errors that nobody caught. */
function consoleOf(page: Page): string[] {
  const written: string[] = [];
  page.on('console', (message) => written.push(`${message.type()}: ${message.text()}`));
  page.on('pageerror', (error) => written.push(`error: ${error.message}`));
  return written;
}

const setText = (page: Page, size: string) => page.evaluate((value) => (document.documentElement.style.fontSize = value), size);

// The line above a list or table comes and goes with the width, and on a phone the name makes the first cell higher.
for (const list of LISTS) {
  for (const text of [100, 200]) {
    test(`S22_AC1 S18_AC6 ${list.heading}, text at ${text}%: the console stays empty between a phone and a computer`, async ({page}) => {
      const written = consoleOf(page);
      if (text === 200) {
        await doubleText(page);
      }
      await page.setViewportSize({width: 1280, height: 800});
      await openList(page, list);
      for (const width of [800, 620, 412, 360, 412, 700, 1280, 2400, 360]) {
        await page.setViewportSize({width, height: 800});
        await settled(page);
        await expect(dataRows(page)).toHaveCount(20);
      }
      expect(written).toEqual([]);
    });
  }

  test(`S22_AC1 S18_AC6 ${list.heading}: the console stays empty when the text grows and shrinks on a phone`, async ({page}) => {
    const written = consoleOf(page);
    await page.setViewportSize({width: 360, height: 640});
    await openList(page, list);
    for (const size of ['200%', '100%', '150%', '200%']) {
      await setText(page, size);
      await settled(page);
    }
    await expect(grid(page)).toBeVisible();
    expect(written).toEqual([]);
  });
}

for (const text of [100, 200]) {
  test(`S22_AC1 S18_AC6 policy, text at ${text}%: the console stays empty while the lines of its tables come and go`, async ({page}) => {
    const written = consoleOf(page);
    if (text === 200) {
      await doubleText(page);
    }
    await page.setViewportSize({width: 1280, height: 800});
    await openView(page, POLICY_SCHEDULED);
    for (const width of [800, 620, 412, 360, 412, 700, 1280, 2400, 360]) {
      await page.setViewportSize({width, height: 800});
      await settled(page);
    }
    await setText(page, text === 200 ? '100%' : '200%');
    await settled(page);
    await expect(movementsTable(page)).toBeVisible();
    expect(written).toEqual([]);
  });
}

for (const size of SIZES) {
  for (const view of APPROVED) {
    test(`S22_AC1 S18_AC5 axe finds nothing on the ${view.name}, ${size.width} px`, async ({page}) => {
      await page.setViewportSize(size);
      await openView(page, view);
      const {violations} = await new AxeBuilder({page}).withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa']).analyze();
      expect(violations.map(({id, nodes}) => ({id, nodes: nodes.map(({html, failureSummary}) => `${html} ${failureSummary}`)}))).toEqual([]);
    });
  }
}

test('S22_AC1 no page has two elements with the same ID', async ({page}) => {
  for (const view of VIEWS) {
    await page.unrouteAll({behavior: 'wait'});
    await openView(page, view);
    const ids = await page.locator('[id]').evaluateAll((elements) => elements.map(({id}) => id));
    expect(ids.filter((id, index) => ids.indexOf(id) !== index), view.name).toEqual([]);
  }
});
