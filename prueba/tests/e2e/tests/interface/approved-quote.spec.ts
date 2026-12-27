import {expect, type Page} from '@playwright/test';
import {test} from '../login/login';
import {issueButton, ISSUED_QUOTE, POLICY_ID} from '../policies/policies';
import {summary} from '../policies/summary';
import {detail, json, QUOTE, QUOTE_ID, REFERENCE_DATA, titleName, titleStatus, withStatus} from '../quotes/quotes';
import {APPROVED as APPROVED_QUOTE, PENDING, REVIEW, ReviewForm, reviewHeading, WAITING_SENTENCE} from '../quotes/review';
import {COMPUTER, PHONE, settled} from './pages';
import {cardOf, COLOUR, expectLook, look, markCards} from './theme';

const REJECTED = {...withStatus(PENDING, 'REJECTED'), review: {...REVIEW, decision: 'REJECTED'}};

async function openQuote(page: Page, quote: object): Promise<void> {
  await page.route('**/api/v1/reference-data', (route) => route.fulfill(json(REFERENCE_DATA)));
  await page.route(`**/api/v1/quotes/${QUOTE_ID}`, (route) => route.fulfill(json(quote)));
  await page.goto(`/quotes/${QUOTE_ID}`);
  await expect(page.getByRole('term').first()).toBeVisible();
  await settled(page);
  await markCards(page);
}

/** The panel with this heading. */
const panel = (page: Page, name: string) => cardOf(page.getByRole('main').getByRole('heading', {name, exact: true, level: 2}));
const text = async (page: Page, name: string) => (await panel(page, name).innerText()).replace(/\s+/g, ' ').trim();

for (const size of [COMPUTER, PHONE]) {
  test(`S22_AC3 a quote starts with its title, the status next to it and the business name below, ${size.width} px`, async ({page}) => {
    await page.setViewportSize(size);
    await openQuote(page, PENDING);
    const heading = page.getByRole('heading', {level: 1});
    await expect(heading).toHaveText('Quote');
    await expect(titleStatus(page)).toHaveText('Waiting for review');
    await expect(titleName(page)).toHaveText('Corner Shop');
    const [title, status, name] = [await look(heading), await look(titleStatus(page)), await look(titleName(page))];
    expect(status.x, 'the status is to the right of the title').toBeGreaterThan(title.x);
    expect(status.y, 'and in the same row').toBeLessThan(title.bottom);
    expect(status.bottom).toBeGreaterThan(title.y);
    expect(name.y, 'the name is below both').toBeGreaterThanOrEqual(Math.max(title.bottom, status.bottom) - 4);
    expect(name.y).toBeLessThan((await look(page.getByRole('term').first())).y);
    // They leave the summary, so nothing says them twice.
    const labels = (await summary(page)).map(({label}) => label);
    expect(labels.filter((label) => ['Status', 'Business name', 'Policy'].includes(label))).toEqual([]);
  });

  test(`S22_AC4 the annual premium is the first value of the summary and the largest text of the page, ${size.width} px`, async ({page}) => {
    await page.setViewportSize(size);
    await openQuote(page, QUOTE);
    expect((await summary(page))[0]).toEqual({label: 'Annual premium', text: '€1,050.00'});
    const labels = (await summary(page)).map(({label}) => label);
    expect(labels).toEqual(expect.arrayContaining(['Insured value', 'Business type', 'Start date', 'Valid until', 'Created by']));

    const sizes = await page.evaluate(() => {
      const texts = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
      const found: {text: string; size: number}[] = [];
      while (texts.nextNode()) {
        const parent = texts.currentNode.parentElement!;
        if (texts.currentNode.textContent!.trim() && parent.checkVisibility()) {
          found.push({text: texts.currentNode.textContent!.trim(), size: parseFloat(getComputedStyle(parent).fontSize)});
        }
      }
      return found.sort((one, other) => other.size - one.size);
    });
    expect(sizes[0].text).toBe('€1,050.00');
    expect(sizes[1].size, `${sizes[1].text} is smaller`).toBeLessThan(sizes[0].size);
  });

  test(`S22_AC4 the panel is ${size === PHONE ? 'below' : 'next to'} the summary, ${size.width} px`, async ({page}) => {
    await page.setViewportSize(size);
    for (const [quote, name] of [[QUOTE, 'Issue policy'], [PENDING, 'Review'], [ISSUED_QUOTE, 'Policy']] as const) {
      await openQuote(page, quote);
      const [left, right] = [await look(cardOf(detail(page, 'Annual premium'))), await look(panel(page, name))];
      if (size === PHONE) {
        expect(right.y - left.bottom, name).toBeCloseTo(20, 0);
        expect(right.x, name).toBeCloseTo(left.x, 0);
      } else {
        expect(right.x - left.right, name).toBeCloseTo(20, 0);
        expect(right.y, name).toBeCloseTo(left.y, 0);
      }
    }
  });
}

test('S22_AC4 the panel of a ready quote says what is issued, and what can change afterwards', async ({page}) => {
  await openQuote(page, QUOTE);
  const said = await text(page, 'Issue policy');
  expect(said).toMatch(/First day with cover\s*5 Jan 2027\s*Annual premium\s*€1,050\.00/);
  expect(said).toContain('After issue, you can only change the insured value or cancel the policy.');
  await expect(panel(page, 'Issue policy').getByRole('button', {name: 'Issue policy', exact: true})).toBeEnabled();
  // The API sends neither of these, and the page calculates no date.
  await expect(page.getByText(/Last day with cover|Premium of the term/)).toHaveCount(0);
  await expect(page.getByRole('main').getByRole('heading', {level: 2})).toHaveText(['Issue policy']);
});

test('S22_AC4 a quote that waits has its reasons, the comment and the decision in one card', async ({page}) => {
  await openQuote(page, PENDING);
  const review = new ReviewForm(page);
  const card = panel(page, 'Review');
  await expect(card).toHaveCount(1);
  for (const part of [review.comment, review.approve, review.reject, page.getByText(WAITING_SENTENCE, {exact: true}),
    page.getByText('Your decision is final. If you reject, the agent must create a new quote.', {exact: true}),
    page.getByText('Why it needs a review', {exact: true})]) {
    await expect(part).toBeVisible();
    expect(await cardOf(part).evaluate((element, other) => element.isSameNode(other) || other!.contains(element),
      await card.elementHandle())).toBe(true);
  }

  // The yellow box: the smallest element with a background of its own around the title of the reasons.
  const box = await page.getByText('Why it needs a review', {exact: true}).evaluate((element) => {
    let around: Element = element;
    while (/, 0\)$|^transparent$/.test(getComputedStyle(around).backgroundColor)) {
      around = around.parentElement!;
    }
    const context = new OffscreenCanvas(1, 1).getContext('2d')!;
    context.fillStyle = getComputedStyle(around).backgroundColor;
    context.fillRect(0, 0, 1, 1);
    const [red, green, blue] = context.getImageData(0, 0, 1, 1).data;
    return {text: (around as HTMLElement).innerText.replace(/\s+/g, ' ').trim(), red, green, blue};
  });
  expect(box.text).toBe('Why it needs a review Insured value above €1,234,567.89 Restaurant with an insured value above €345,678.90');
  expect(box.red - box.blue, 'yellow').toBeGreaterThan(20);
  expect(box.green - box.blue, 'yellow').toBeGreaterThan(15);
  await expect(issueButton(page)).toHaveCount(0);
});

test('S22_AC4 the panel of an issued quote leads to its policy', async ({page}) => {
  await openQuote(page, ISSUED_QUOTE);
  expect(await text(page, 'Policy')).toBe('Policy Policy NC-000123 was issued from this quote. Open policy');
  await expect(panel(page, 'Policy').getByRole('link', {name: 'Open policy', exact: true})).toHaveAttribute('href', `/policies/${POLICY_ID}`);
});

for (const [name, quote, decision] of [
  ['approved and ready', APPROVED_QUOTE, 'Approved'],
  ['approved and issued', {...withStatus(APPROVED_QUOTE, 'ISSUED'), policy: ISSUED_QUOTE.policy}, 'Approved'],
  ['approved and expired', withStatus(APPROVED_QUOTE, 'EXPIRED'), 'Approved'],
  ['rejected', REJECTED, 'Rejected'],
] as const) {
  test(`S22_AC4 a quote that is ${name} keeps the decision in a card`, async ({page}) => {
    await openQuote(page, quote);
    await expect(reviewHeading(page)).toBeVisible();
    const said = await text(page, 'Review');
    for (const part of [`Decision ${decision}`, 'Reviewed by Agent C', 'Reviewed on 23 Dec 2026, 09:15 UTC', 'Comment Seen on site',
      'Insured value above €1,234,567.89']) {
      expect(said).toContain(part);
    }
    expect(said).not.toContain('Your decision is final.');
    await expectLook(panel(page, 'Review'), {background: COLOUR.white, borderColour: COLOUR.card, borderWidth: 1, radius: 12}, 'card');
    const terms = (await summary(page)).map(({label}) => label);
    expect(terms.filter((term, index) => terms.indexOf(term) !== index), 'no term twice').toEqual([]);
    // The next step of the status is there too, below.
    if (quote.status !== 'REJECTED' && quote.status !== 'EXPIRED') {
      const next = panel(page, quote.status === 'READY' ? 'Issue policy' : 'Policy');
      expect((await look(next)).y).toBeGreaterThanOrEqual((await look(panel(page, 'Review'))).bottom);
    }
    await expect(page.getByRole('heading', {name: 'Issue policy', exact: true})).toHaveCount(quote.status === 'READY' ? 1 : 0);
    await expect(page.getByRole('heading', {name: 'Policy', exact: true})).toHaveCount(quote.status === 'ISSUED' ? 1 : 0);
  });
}
