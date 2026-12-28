import {expect, type Page, type Route} from '@playwright/test';
import {DISCOVERY, expectLoginForm, passwordsOf, takeTurn, test, testWithoutSession, testWithOwnSession, typeLogin} from '../login/login';
import {isLogout, TOKEN_API} from '../login/tokens';
import {problem} from '../quotes/quotes';
import {measure} from './measure';
import {COMPUTER, doubleText, header, openView, SEARCH, SESSION_ENDED, settled, TABLET, UNKNOWN_ADDRESS, VIEWS} from './pages';
import {COLOUR, labelLook, look, seen} from './theme';

/*
 * The name of the environment in the header and in the title of the tab (E26). The test answers /login.json with the value that overlays/dev
 * adds to it. What the overlays give is in kubernetes/overlays.spec.ts.
 */
const NAME = 'Development';
const ALBA = ' Working as Alba Marsh Log out';
const FILE = '**/login.json';
/** As a phone of today, from the story. The other tests of the pages use one of 360 px. */
const PHONE = {width: 390, height: 844};

/** The real file of this copy, with `environment` as the test wants it. */
async function answerWith(page: Page, environment: unknown): Promise<void> {
  await page.unroute(FILE);
  await page.route(FILE, async (route) => {
    const response = await route.fetch();
    await route.fulfill({response, json: {...(await response.json()) as object, environment}});
  });
}

/** With an open question the header has no role, so it is found by its element. */
const said = async (page: Page) => {
  try {
    return {title: await page.title(), header: await seen(page.locator('header').filter({hasText: 'Northgate Cover'}))};
  } catch {
    // The browser changes the document.
    return undefined;
  }
};

/** Not with the assertions of a locator, whose failure lists the addresses that the page went to. */
async function expectSaid(page: Page, name: string, rest = ''): Promise<void> {
  await expect.poll(() => said(page), {message: 'the title of the tab and the header', timeout: 15_000})
    .toEqual({title: `Northgate Cover · ${name}`, header: `Northgate Cover ${name} Policies Quotes${rest}`});
}

/** As before this story. */
async function expectNoName(page: Page, rest = ''): Promise<void> {
  await expect.poll(() => said(page), {message: 'the title of the tab and the header', timeout: 15_000})
    .toEqual({title: 'Northgate Cover', header: `Northgate Cover Policies Quotes${rest}`});
}

for (const view of VIEWS) {
  test(`E26_AC1 the ${view.name} says Development next to Northgate Cover, and so does the tab`, async ({page}) => {
    await page.setViewportSize(COMPUTER);
    await answerWith(page, NAME);
    await openView(page, view);
    await expectSaid(page, NAME, view === SESSION_ENDED ? '' : ALBA);
  });
}

test('E26_AC1 the name stays in the header and in the tab while the agent goes from page to page', async ({page}) => {
  await answerWith(page, NAME);
  await openView(page, SEARCH);
  for (const name of ['Quotes', 'Policies']) {
    await header(page).getByRole('link', {name, exact: true}).click();
    await expect(page.getByRole('main').getByRole('heading', {name, exact: true})).toBeVisible();
    await expectSaid(page, NAME, ALBA);
  }
});

testWithoutSession('E26_AC1 the name is there after an agent has typed the login', async ({page}) => {
  await answerWith(page, NAME);
  await page.goto('/policies');
  await expectLoginForm(page);
  await typeLogin(page, 'agent-a', (await passwordsOf(process.env['BASE_URL']!))['agent-a']);
  await expectSaid(page, NAME, ALBA);
});

const main = (page: Page) => page.getByRole('main');
const unavailable = (route: Route) => route.fulfill(problem(503, 'SERVICE_UNAVAILABLE'));

/** In each of them nobody is logged in, and the page has read its settings. */
const FAILED_LOGINS: Record<string, (page: Page) => Promise<unknown>> = {
  'the login server does not answer with its configuration': async (page) => {
    await page.route(`**${DISCOVERY}`, unavailable);
    await page.goto('/policies');
  },
  'the login gives no tokens': async (page) => {
    await page.route(TOKEN_API, unavailable);
    await page.goto('/policies');
  },
  'the login comes back with an error': (page) => page.goto('/?error=access_denied&state=x'),
};
for (const [name, open] of Object.entries(FAILED_LOGINS)) {
  test(`E26_AC1 the name is there when ${name}, and after Try again`, async ({page}) => {
    await answerWith(page, NAME);
    await open(page);
    await expect(main(page).getByRole('alert')).toHaveText('The service is not available. Try again in a moment.', {timeout: 15_000});
    await expectSaid(page, NAME);

    await page.unroute(`**${DISCOVERY}`);
    await page.unroute(TOKEN_API);
    await takeTurn();
    await main(page).getByRole('link', {name: 'Try again', exact: true}).click();
    await expectSaid(page, NAME, ALBA);
  });
}

testWithOwnSession('E26_AC1 the name is there while the page logs out, and when that did not work', async ({page}) => {
  await answerWith(page, NAME);
  await openView(page, SEARCH);
  const logouts: Route[] = [];
  await page.route(isLogout, (route) => void logouts.push(route));
  await header(page).getByRole('button', {name: 'Log out', exact: true}).click();
  await expect(main(page).getByRole('status')).toHaveText('Logging out…');
  await expectSaid(page, NAME);

  await expect.poll(() => logouts.length, 'logouts that wait').toBe(1);
  await logouts[0].abort('connectionrefused');
  await expect(main(page).getByRole('button', {name: 'Log out again', exact: true})).toBeVisible({timeout: 15_000});
  await expectSaid(page, NAME);
});

const NOTHING_LOST = {sideways: 0, hidden: [], overlaps: [], scrolled: []};

/** The pixels between the two texts: to the side in one row, or down in one column. Undefined if they are in neither. */
async function between(page: Page): Promise<number | undefined> {
  const [brand, name] = await Promise.all(['Northgate Cover', NAME].map((text) => look(header(page).getByText(text, {exact: true}))));
  const [aside, down] = [Math.max(name.x - brand.right, brand.x - name.right), Math.max(name.y - brand.bottom, brand.y - name.bottom)];
  return down < 0 ? aside : aside < 0 ? down : undefined;
}

for (const size of [PHONE, TABLET, COMPUTER]) {
  for (const text of [100, 200]) {
    test(`E26_AC1 ${size.width} px, text at ${text}%: the name is a label of the header next to Northgate Cover, and nothing is cut or covered`, async ({page}) => {
      test.slow();
      await page.setViewportSize(size);
      if (text === 200) {
        await doubleText(page);
      }
      await answerWith(page, NAME);
      const expectWhole = async () => {
        await settled(page);
        const name = header(page).getByText(NAME, {exact: true});
        await expect(name).toBeInViewport({ratio: 1});
        // `measure` looks at every text of the page, also at this one.
        expect(await measure(page)).toEqual(NOTHING_LOST);
        const gap = await between(page);
        expect(gap, 'the two texts are in one row or in one column').toBeDefined();
        expect(gap, 'px between the two texts').toBeGreaterThanOrEqual(0);
        expect(gap, 'px between the two texts').toBeLessThanOrEqual(text === 200 ? 64 : 32);
      };
      await openView(page, SEARCH);
      await expectWhole();
      const {border, ...colours} = await labelLook(header(page).getByText(NAME, {exact: true}));
      expect(colours).toEqual({background: COLOUR.header, text: COLOUR.white});
      expect(border, 'a border that is seen').not.toMatch(/^#002f65|alpha 0$/);

      // Without an agent the header has other room.
      await page.route(`**${DISCOVERY}`, unavailable);
      await page.goto('/quotes');
      await expect(main(page).getByRole('alert')).toBeVisible({timeout: 15_000});
      await expectWhole();
    });
  }
}

/** Where everything in the header is, so that an empty label is noticed too. */
const placesOf = (page: Page): Promise<string[]> => header(page).evaluate((element) =>
  [element, ...element.querySelectorAll('*')].map((one) => ({name: one.tagName.toLowerCase(), box: one.getBoundingClientRect()}))
    .filter(({box: {width, height}}) => width > 0 && height > 0)
    .map(({name, box: {x, y, width, height}}) => `${name} ${[x, y, width, height].map(Math.round).join(' ')}`));

/** Not a text, or an empty one. `undefined` is not written, so it is the file of Compose. */
const NO_NAME: Record<string, unknown> = {
  'no value': undefined, 'an empty text': '', null: null, 'a number': 7, true: true, 'a list with a text': [NAME], 'an object': {name: NAME},
};
for (const [name, value] of Object.entries(NO_NAME)) {
  test(`E26_AC2 with ${name} in place of Development the header and the tab are as with the file of Compose`, async ({page}) => {
    await answerWith(page, NAME);
    await openView(page, UNKNOWN_ADDRESS);
    await expectSaid(page, NAME, ALBA);

    await page.unroute(FILE);
    await openView(page, UNKNOWN_ADDRESS);
    await expectNoName(page, ALBA);
    const places = await placesOf(page);

    await answerWith(page, value);
    await openView(page, UNKNOWN_ADDRESS);
    await expectNoName(page, ALBA);
    expect(await placesOf(page)).toEqual(places);
  });
}

test('E26_AC2 the name is the value of the file, as text and never as HTML', async ({page}) => {
  await answerWith(page, '<b>x</b>');
  await openView(page, UNKNOWN_ADDRESS);
  await expectSaid(page, '<b>x</b>', ALBA);
  await expect(header(page).locator('b')).toHaveCount(0);
});

test('E26_AC2 without an answer for the file the page does not know where it is, and says no name', async ({page}) => {
  await answerWith(page, NAME);
  await page.goto('/policies');
  await expectSaid(page, NAME, ALBA);

  await page.unroute(FILE);
  await page.route(FILE, unavailable);
  await page.goto('/policies');
  await expect(main(page).getByRole('alert')).toBeVisible({timeout: 15_000});
  await expectNoName(page);
});
