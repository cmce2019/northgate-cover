import {readFileSync} from 'node:fs';
import {join} from 'node:path';
import {expect, test, type Page} from '@playwright/test';
import {json, problem} from '../quotes/quotes';
import {drawnColours} from './pixels';
import {COMPUTER, header, LIST_OF_QUOTES, openView, PHONE, QUOTE_READY, SEARCH, settled, UNKNOWN_ADDRESS, VIEWS} from './pages';
import {COLOUR, expectLook, look, seen} from './theme';

const AGENT_API = '**/api/v1/agent';
const SIZES = [COMPUTER, PHONE];

test('S22_AC2 the contract has the agent, with the schema that exists', () => {
  const contract = readFileSync(join(__dirname, '../../../../especificacion/openapi.yaml'), 'utf8');
  const path = contract.split(/^(?=  \/)/m).find((part) => part.startsWith('  /agent:')) ?? '';
  expect(path).toMatch(/operationId: getCurrentAgent\b/);
  expect(path).toMatch(/#\/components\/schemas\/Agent['"}\s]/);
});

test('S22_AC2 the API says who is working, through Nginx, and the answer is never kept', async ({request}) => {
  const response = await request.get('/api/v1/agent');
  expect(response.status()).toBe(200);
  expect(await response.json()).toEqual({id: 'agent-a', name: 'Agent A'});
  expect(response.headers()['cache-control']).toBe('no-store');
  expect(response.headers()['content-type']).toMatch(/^application\/json/);
});

for (const view of VIEWS.filter(({dialog}) => !dialog)) {
  test(`S22_AC2 the ${view.name} says who is working`, async ({page}) => {
    await page.setViewportSize(COMPUTER);
    await openView(page, view);
    await expect.poll(() => seen(header(page))).toBe('Northgate Cover Policies Quotes Working as Agent A');
    await page.setViewportSize(PHONE);
    await expect.poll(async () => (await seen(header(page))).split(' ').sort().join(' ')).toBe('A Agent Cover Northgate Policies Quotes');
  });
}

test('S22_AC2 the name is the one of the API, as text', async ({page}) => {
  await page.route(AGENT_API, (route) => route.fulfill(json({id: 'agent-x', name: '<b>Zoë</b> Marsh'})));
  await openView(page, SEARCH);
  await expect.poll(() => seen(header(page))).toMatch(/ Working as <b>Zoë<\/b> Marsh$/);
});

const FAILURES: Record<string, (page: Page) => Promise<unknown>> = {
  'an error': (page) => page.route(AGENT_API, (route) => route.fulfill(problem(503, 'SERVICE_UNAVAILABLE'))),
  'no answer': (page) => page.route(AGENT_API, (route) => route.abort('connectionrefused')),
  // Nobody waits for it: the page works before the answer comes, and also if it never does.
  'an answer that does not come': (page) => page.route(AGENT_API, () => undefined),
};
for (const [name, fail] of Object.entries(FAILURES)) {
  test(`S22_AC2 after ${name} about the agent the header shows no name, and the page works`, async ({page}) => {
    // The browser itself writes that the request failed. Anything else is an error that the page did not expect.
    const errors: string[] = [];
    page.on('pageerror', (error) => errors.push(error.message));
    page.on('console', (message) => message.type() === 'error' && !message.text().startsWith('Failed to load resource')
      && errors.push(message.text()));
    const asked = page.waitForRequest(AGENT_API);
    await fail(page);
    await openView(page, LIST_OF_QUOTES);
    await asked;
    await settled(page);
    expect(await seen(header(page))).toBe('Northgate Cover Policies Quotes');
    await expect(page.getByRole('alert')).toHaveCount(0);
    await expect(page.getByText('Service: available')).toBeVisible();
    await header(page).getByRole('link', {name: 'Policies', exact: true}).click();
    await expect(page.getByRole('heading', {name: 'Policies', exact: true})).toBeVisible();
    await expect(page.getByRole('alert')).toHaveCount(0);
    expect(await seen(header(page))).toBe('Northgate Cover Policies Quotes');
    expect(errors).toEqual([]);
  });
}

for (const size of SIZES) {
  test(`S22_AC2 S22_AC9 colours, height and places of the header, ${size.width} px`, async ({page}) => {
    await page.setViewportSize(size);
    await openView(page, SEARCH);
    const [banner, brand, policies, quotes, agent] = [header(page), header(page).getByText('Northgate Cover', {exact: true}),
      ...['Policies', 'Quotes'].map((name) => header(page).getByRole('link', {name, exact: true})),
      header(page).getByText(/Agent A\s*$/).last()];
    await expect(agent).toBeVisible();
    const phone = size === PHONE;
    // Two rows of 56 px on a phone, as in the picture.
    await expectLook(banner, {background: COLOUR.header, height: phone ? 112 : 56, x: 0, y: 0, width: size.width}, 'header');
    for (const [name, text] of Object.entries({brand, policies, quotes, agent})) {
      await expectLook(text, {colour: COLOUR.white, background: COLOUR.header}, name);
    }
    const middle = async (element: typeof brand) => {
      const {y, height} = await look(element);
      return y + height / 2;
    };
    const [side, end] = phone ? [16, 344] : [64, 1216];
    expect((await look(agent)).right, 'the name ends where the content ends').toBeCloseTo(end, 0);
    expect(Math.abs(await middle(agent) - await middle(brand)), 'name of the application and agent in one row').toBeLessThan(4);
    expect((await look(brand)).x).toBeGreaterThan(side + 26);
    expect((await look(quotes)).x).toBeGreaterThanOrEqual((await look(policies)).right);
    if (phone) {
      expect((await look(policies)).y, 'the links are in the second row').toBeGreaterThanOrEqual(55);
      expect(Math.abs(await middle(policies) - await middle(quotes))).toBeLessThan(1);
    } else {
      expect((await look(policies)).x, 'the links are next to the name').toBeGreaterThan((await look(brand)).right);
      expect((await look(policies)).x - (await look(brand)).right).toBeLessThan(60);
      expect(Math.abs(await middle(policies) - await middle(brand))).toBeLessThan(4);
    }
  });

  test(`S22_AC2 S22_AC9 the logo is an arch that only decorates, ${size.width} px`, async ({page}) => {
    await page.setViewportSize(size);
    await openView(page, UNKNOWN_ADDRESS);
    const logo = header(page).locator('svg');
    await expect(logo).toHaveCount(1);
    const shape = logo.locator('path');
    await expect(shape).toHaveAttribute('d', 'M3 24V12a10 10 0 0 1 20 0v12h-6V13a4 4 0 0 0-8 0v11z');
    await expect(logo).toHaveAttribute('viewBox', '0 0 26 26');
    const {width, height, x, right} = await look(logo);
    expect({width, height, x}).toEqual({width: 26, height: 26, x: size === PHONE ? 16 : 64});
    expect(right).toBeLessThan((await look(header(page).getByText('Northgate Cover', {exact: true}))).x);
    const fill = await shape.evaluate((element) => getComputedStyle(element).fill);
    expect(fill).toBe('rgb(169, 199, 255)');
    expect(await logo.evaluate((element) => element.closest('[aria-hidden=true]') !== null), 'hidden from a screen reader').toBe(true);
  });

  test(`S22_AC9 only the current link has a white line of 4 px at the bottom of the header, ${size.width} px`, async ({page}) => {
    await page.setViewportSize(size);
    for (const {view, current, other} of [
      {view: SEARCH, current: 'Policies', other: 'Quotes'}, {view: QUOTE_READY, current: 'Quotes', other: 'Policies'},
    ]) {
      await openView(page, view);
      await page.mouse.move(size.width / 2, size.height - 5);
      const {bottom} = await look(header(page));
      const line = async (name: string) => {
        const {x, width} = await look(header(page).getByRole('link', {name, exact: true}));
        return drawnColours(page, {x: Math.round(x + width / 2), y: bottom - 6, width: 1, height: 6});
      };
      const {header: blue, white} = COLOUR;
      expect(await line(current), current).toEqual([blue, blue, white, white, white, white]);
      expect(await line(other), other).toEqual([blue, blue, blue, blue, blue, blue]);
    }
  });

  test(`S22_AC9 the focus in the header is a white outline, ${size.width} px`, async ({page}) => {
    await page.setViewportSize(size);
    await openView(page, UNKNOWN_ADDRESS);
    const stops: string[] = [];
    for (let presses = 0; presses < 6; presses++) {
      await page.keyboard.press('Tab');
      const focused = header(page).locator(':focus');
      if (await focused.count() === 0) {
        break;
      }
      stops.push((await focused.innerText()).trim());
      const outline = await focused.evaluate((element) => {
        const {outlineStyle, outlineWidth, outlineColor} = getComputedStyle(element);
        return {drawn: outlineStyle !== 'none' && parseFloat(outlineWidth) >= 2, outlineColor};
      });
      expect(outline, stops.at(-1)).toEqual({drawn: true, outlineColor: 'rgb(255, 255, 255)'});
    }
    expect(stops).toEqual(expect.arrayContaining(['Policies', 'Quotes']));
  });
}
