import {createHash} from 'node:crypto';
import {readFileSync} from 'node:fs';
import {join, posix} from 'node:path';
import {expect, type Page} from '@playwright/test';
import {test} from '../login/login';
import {ISSUED_QUOTE} from '../policies/policies';
import {json, problem, QUOTE, QUOTE_ID, QuoteForm, REFERENCE_DATA, titleStatus, withStatus} from '../quotes/quotes';
import {PENDING, REVIEW} from '../quotes/review';
import {images, readme, ROOT} from '../readme/readme';
import {LIST_OF_QUOTES, NEW_QUOTE, openPolicyWith, openView, PHONE, QUOTE_STATUSES, SEARCH, SIZES} from './pages';
import {COLOUR, expectLook, look} from './theme';

const main = (page: Page) => page.getByRole('main');
const newQuote = (page: Page) => main(page).getByRole('link', {name: 'New quote', exact: true});

// The three of S18_AC4, a narrower and a wider window, and both sides of the width where a phone starts.
for (const size of [...SIZES, {width: 320, height: 640}, {width: 599, height: 800}, {width: 600, height: 800}, {width: 2000, height: 900}]) {
  test.describe(`${size.width} px`, () => {
    test.use({viewport: size});

    test('S26_AC1 New quote is the filled button of the quotes, and an outlined one like Next in the policies', async ({page}) => {
      await openView(page, LIST_OF_QUOTES);
      await expectLook(newQuote(page), {background: COLOUR.main, colour: COLOUR.white}, 'New quote in the quotes');

      await openView(page, SEARCH);
      const outlined = {background: COLOUR.white, colour: COLOUR.main, borderColour: COLOUR.card, borderWidth: 1};
      const next = main(page).getByRole('button', {name: 'Next', exact: true});
      await expect(next).toBeEnabled();
      await expectLook(next, outlined, 'Next');
      await expectLook(newQuote(page), outlined, 'New quote in the policies');
      const [link, button] = [await look(newQuote(page)), await look(next)];
      expect({radius: link.radius, fontSize: link.fontSize, height: link.height})
        .toEqual({radius: button.radius, fontSize: button.fontSize, height: button.height});
    });

    test('S26_AC1 New quote has the same place, size, text and address in both lists', async ({page}) => {
      const found = [];
      for (const view of [LIST_OF_QUOTES, SEARCH]) {
        await openView(page, view);
        await expect(newQuote(page)).toHaveCount(1);
        await expect(newQuote(page)).toHaveAttribute('href', '/quotes/new');
        const {x, y, width, height} = await look(newQuote(page));
        found.push({x, y, width, height});
      }
      // The button of the quotes does not change, so it says where the one of the policies was before this story.
      expect(found[1]).toEqual(found[0]);
    });
  });
}

const QUOTES_BY_STATUS: Record<string, object> = {
  READY: QUOTE,
  PENDING_REVIEW: PENDING,
  REJECTED: {...withStatus(PENDING, 'REJECTED'), review: {...REVIEW, decision: 'REJECTED'}},
  EXPIRED: withStatus(QUOTE, 'EXPIRED'),
  START_DATE_PASSED: withStatus(QUOTE, 'START_DATE_PASSED'),
  ISSUED: ISSUED_QUOTE,
};

for (const [status, text] of Object.entries(QUOTE_STATUSES)) {
  test(`S26_AC2 the page of a quote with the status ${status} has no link New quote`, async ({page}) => {
    await page.route('**/api/v1/reference-data', (route) => route.fulfill(json(REFERENCE_DATA)));
    await page.route(`**/api/v1/quotes/${QUOTE_ID}`, (route) => route.fulfill(json(QUOTES_BY_STATUS[status])));
    await page.goto(`/quotes/${QUOTE_ID}`);

    // The quote is on the page, so a link that is not there will not come later.
    await expect(titleStatus(page)).toHaveText(text);
    await expect(page.getByRole('term').first()).toBeVisible();
    await expect(page.getByRole('link', {name: 'New quote'})).toHaveCount(0);
    await expect(page.locator('a[href="/quotes/new"]')).toHaveCount(0);
  });
}

test('S26_AC2 the page of a quote that does not exist keeps the link New quote, and it opens the form', async ({page}) => {
  await page.route('**/api/v1/reference-data', (route) => route.fulfill(json(REFERENCE_DATA)));
  await page.route(`**/api/v1/quotes/${QUOTE_ID}`, (route) => route.fulfill(problem(404, 'QUOTE_NOT_FOUND')));
  await page.goto(`/quotes/${QUOTE_ID}`);

  await expect(main(page).getByRole('alert')).toHaveText('This quote does not exist.');
  await expect(newQuote(page)).toHaveCount(1);
  await newQuote(page).click();
  await expect(page).toHaveURL(/\/quotes\/new$/);
  await expect(new QuoteForm(page).create).toBeEnabled();
});

for (const size of SIZES) {
  test(`S26_AC3 the link of a new quote is Back to quotes and opens the quotes, ${size.width} px`, async ({page}) => {
    await page.setViewportSize(size);
    await openView(page, NEW_QUOTE);
    const back = main(page).getByRole('link', {name: 'Back to quotes', exact: true});
    await expect(back).toHaveAttribute('href', '/quotes');
    await expect(page.getByText('Back to policies')).toHaveCount(0);

    // Next to the button, or below it on a phone, where both use the whole width.
    const [link, create] = [await look(back), await look(new QuoteForm(page).create)];
    if (size === PHONE) {
      expect(link.y).toBeGreaterThanOrEqual(create.bottom);
    } else {
      expect(link.x).toBeGreaterThanOrEqual(create.right);
      expect(link.y).toBeLessThan(create.bottom);
      expect(link.bottom).toBeGreaterThan(create.y);
    }

    await back.click();
    await expect(page).toHaveURL(/\/quotes$/);
    await expect(page.getByRole('heading', {name: 'Quotes', exact: true})).toBeVisible();
  });
}

test('S26_AC3 the page of a policy keeps Back to policies', async ({page}) => {
  await openPolicyWith(page, 'ACTIVE');
  await expect(main(page).getByRole('link', {name: 'Back to policies', exact: true})).toHaveAttribute('href', '/policies');
  await expect(page.getByText('Back to quotes')).toHaveCount(0);
});

/*
 * This does not prove that the picture shows the page as it is now, or that its data is the one of S08: no test here compares them.
 * The reviewer opens the picture next to the running application for that.
 */
test('S26_AC4 the picture of a quote in the README is a new one, 1280 px wide', () => {
  const file = 'extras/docs/screenshots/quote.png';
  expect(images(readme()).filter(({target}) => posix.normalize(target) === file)).toHaveLength(1);
  const picture = readFileSync(join(ROOT, file));
  expect(picture.subarray(0, 8).toString('hex'), 'signature of a PNG').toBe('89504e470d0a1a0a');
  expect(picture.readUInt32BE(16), 'width').toBe(1280);
  // The picture of S08, which has the link New quote below the quote.
  expect(createHash('sha256').update(picture).digest('hex')).not.toBe('b6531fe3e3e028fe25360b36568625d410e733daaf7ed9f829987271e0bc6fd4');
  // The one of E04, which has no `Issue by` (S31_AC3).
  expect(createHash('sha256').update(picture).digest('hex')).not.toBe('387fd23143f502c42eabbab0aa32f72d69f2e95d7c4b140afc465e5c910e127c');
});
