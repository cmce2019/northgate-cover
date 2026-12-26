import {readFileSync} from 'node:fs';
import {join} from 'node:path';
import {expect, type Page} from '@playwright/test';
import {AGENTS, test} from '../login/login';
import {answerWithName} from '../login/tokens';
import {drawnColours} from './pixels';
import {COMPUTER, header, LIST_OF_QUOTES, openView, PHONE, QUOTE_READY, SEARCH, SESSION_ENDED, UNKNOWN_ADDRESS, VIEWS} from './pages';
import {COLOUR, expectLook, look, seen} from './theme';

const SIZES = [COMPUTER, PHONE];

test('S22_AC2 the contract has the agent, with the schema that exists', () => {
  const contract = readFileSync(join(__dirname, '../../../../especificacion/openapi.yaml'), 'utf8');
  const path = contract.split(/^(?=  \/)/m).find((part) => part.startsWith('  /agent:')) ?? '';
  expect(path).toMatch(/operationId: getCurrentAgent\b/);
  expect(path).toMatch(/#\/components\/schemas\/Agent['"}\s]/);
});

test('S22_AC2 NFR1_AC3 the API says who is working, through Nginx, and the answer is never kept', async ({request}) => {
  const response = await request.get('/api/v1/agent');
  expect(response.status()).toBe(200);
  expect(await response.json()).toEqual({id: AGENTS['agent-a'].sub, name: 'Alba Marsh'});
  expect(response.headers()['cache-control']).toBe('no-store');
  expect(response.headers()['content-type']).toMatch(/^application\/json/);
});

for (const view of VIEWS.filter((one) => !one.dialog && one !== SESSION_ENDED)) {
  test(`S22_AC2 E19_AC4 the ${view.name} says who is working`, async ({page}) => {
    await page.setViewportSize(COMPUTER);
    await openView(page, view);
    await expect.poll(() => seen(header(page))).toBe('Northgate Cover Policies Quotes Working as Alba Marsh Log out');
    await page.setViewportSize(PHONE);
    await expect.poll(async () => (await seen(header(page))).split(' ').sort().join(' ')).toBe('Alba Cover Log Marsh Northgate Policies Quotes out');
  });
}

for (const size of SIZES) {
  test(`E19_AC4 after the end of the session the header has neither a name nor Log out, ${size.width} px`, async ({page}) => {
    await page.setViewportSize(size);
    await openView(page, SESSION_ENDED);
    expect(await seen(header(page))).toBe('Northgate Cover Policies Quotes');
  });
}

test('S22_AC2 E19_AC4 the name is the one of the login, as text, and no page asks the API for it', async ({page}) => {
  const asked: string[] = [];
  page.on('request', (request) => new URL(request.url()).pathname === '/api/v1/agent' && asked.push(request.url()));
  await answerWithName(page, '<b>Zoë</b> Marsh');
  await openView(page, SEARCH);
  await expect.poll(() => seen(header(page))).toMatch(/ Working as <b>Zoë<\/b> Marsh Log out$/);
  await header(page).getByRole('link', {name: 'Quotes', exact: true}).click();
  await expect(page.getByRole('heading', {name: 'Quotes', exact: true})).toBeVisible();
  await openView(page, LIST_OF_QUOTES);
  await expect.poll(() => seen(header(page))).toMatch(/ Working as <b>Zoë<\/b> Marsh Log out$/);
  expect(asked, 'requests for the agent of the API').toEqual([]);
});

for (const size of SIZES) {
  test(`S22_AC2 S22_AC9 E19_AC4 colours, height and places of the header, ${size.width} px`, async ({page}) => {
    await page.setViewportSize(size);
    await openView(page, SEARCH);
    const [banner, brand, policies, quotes, agent, logOut] = [header(page), header(page).getByText('Northgate Cover', {exact: true}),
      ...['Policies', 'Quotes'].map((name) => header(page).getByRole('link', {name, exact: true})),
      header(page).getByText(/Alba Marsh\s*$/).last(), header(page).getByRole('button', {name: 'Log out', exact: true})];
    await expect(agent).toBeVisible();
    const phone = size === PHONE;
    // Two rows of 56 px on a phone, as in the picture.
    await expectLook(banner, {background: COLOUR.header, height: phone ? 112 : 56, x: 0, y: 0, width: size.width}, 'header');
    for (const [name, text] of Object.entries({brand, policies, quotes, agent, logOut})) {
      await expectLook(text, {colour: COLOUR.white, background: COLOUR.header}, name);
    }
    const middle = async (element: typeof brand) => {
      const {y, height} = await look(element);
      return y + height / 2;
    };
    const [side, end] = phone ? [16, 344] : [64, 1216];
    expect((await look(logOut)).right, 'the button ends where the content ends').toBeCloseTo(end, 0);
    expect((await look(logOut)).height, 'height of the button').toBeGreaterThanOrEqual(44);
    expect(Math.abs(await middle(agent) - await middle(brand)), 'name of the application and agent in one row').toBeLessThan(4);
    expect((await look(brand)).x).toBeGreaterThan(side + 26);
    expect((await look(quotes)).x).toBeGreaterThanOrEqual((await look(policies)).right);
    if (phone) {
      expect((await look(policies)).y, 'the links are in the second row').toBeGreaterThanOrEqual(55);
      expect(Math.abs(await middle(policies) - await middle(quotes))).toBeLessThan(1);
      expect((await look(agent)).right, 'the name ends where the content ends').toBeCloseTo(end, 0);
      expect((await look(logOut)).y, 'the button is in the second row').toBeGreaterThanOrEqual(55);
      expect(Math.abs(await middle(logOut) - await middle(quotes)), 'button and links in one row').toBeLessThan(4);
      expect((await look(logOut)).x).toBeGreaterThanOrEqual((await look(quotes)).right);
    } else {
      expect((await look(policies)).x, 'the links are next to the name').toBeGreaterThan((await look(brand)).right);
      expect((await look(policies)).x - (await look(brand)).right).toBeLessThan(60);
      expect(Math.abs(await middle(policies) - await middle(brand))).toBeLessThan(4);
      expect(Math.abs(await middle(logOut) - await middle(brand)), 'button and name in one row').toBeLessThan(4);
      expect((await look(agent)).x, 'the name is at the right').toBeGreaterThan((await look(quotes)).right);
      expect((await look(logOut)).x, 'the button is to the right of the name').toBeGreaterThanOrEqual((await look(agent)).right);
      expect((await look(logOut)).x - (await look(agent)).right).toBeLessThan(60);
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
    expect(stops).toEqual(expect.arrayContaining(['Policies', 'Quotes', 'Log out']));
  });
}
