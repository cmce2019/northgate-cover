import {expect} from '@playwright/test';
import {test} from '../login/login';
import {CANCELLED, CancelForm, openPage} from '../policies/cancellations';
import {ENDORSED, issuePolicy} from '../policies/endorsements';
import {MOVEMENT_COLUMNS, movementsTable, versionsTable} from '../policies/history';
import {POLICY} from '../policies/policies';
import {IN_FORCE, NOT_IN_FORCE, summary} from '../policies/summary';
import {QUOTE_ID, titleName, titleStatus} from '../quotes/quotes';
import {COMPUTER, openPolicyWith, PHONE} from './pages';
import {look} from './theme';

const [first, second] = ENDORSED.versions;
/** The example of S22_AC5. */
const EXAMPLE = {...ENDORSED, versions: [first, {...second, effectiveFrom: '2027-02-01'}]};
const FULL_ID = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i;

for (const size of [COMPUTER, PHONE]) {
  test(`S22_AC3 a policy starts with the way back, its title and status, and the business below, ${size.width} px`, async ({page}) => {
    await page.setViewportSize(size);
    await openPage(page, {...POLICY, businessName: 'Harbour Lane Books'});
    const heading = page.getByRole('heading', {level: 1});
    await expect(heading).toHaveText('Policy NC-000123');
    await expect(titleStatus(page)).toHaveText('Active');
    await expect(titleName(page)).toHaveText('Harbour Lane Books, retail shop');
    const back = page.getByRole('main').getByRole('link', {name: 'Back to policies', exact: true});
    await expect(back).toHaveAttribute('href', '/policies');

    const [link, title, status, name] = await Promise.all([back, heading, titleStatus(page), titleName(page)].map(look));
    expect(link.bottom, 'the link is above the title').toBeLessThanOrEqual(title.y);
    if (size === COMPUTER) {
      expect(status.x, 'the status is next to the title').toBeGreaterThan(title.x);
      expect(status.y).toBeLessThan(title.bottom);
    }
    expect(status.y).toBeGreaterThan(title.y - 1);
    expect(name.y, 'the name is below').toBeGreaterThanOrEqual(status.bottom - 4);
    expect(name.y).toBeLessThan((await look(page.getByRole('term').first())).y);
    await back.click();
    await expect(page.getByRole('heading', {name: 'Policies', exact: true})).toBeVisible();
  });
}

test('S22_AC3 the type after the name is the one of the reference data', async ({page}) => {
  for (const [businessType, text] of [['OFFICE', 'office'], ['RESTAURANT', 'restaurant'], ['WORKSHOP', 'workshop']]) {
    await page.unrouteAll({behavior: 'wait'});
    await openPage(page, {...POLICY, businessType});
    await expect(titleName(page)).toHaveText(`Corner Shop, ${text}`);
  }
});

test('S22_AC5 the summary shows what is true today and what is scheduled', async ({page}) => {
  // The page compares no dates, so another day changes nothing.
  await page.clock.setFixedTime('2031-05-05T12:00:00Z');
  await openPage(page, EXAMPLE);
  await expect(page.getByRole('term').first()).toHaveText(IN_FORCE);
  const values = await summary(page);
  expect(values.slice(0, 2)).toEqual([
    {label: 'Annual premium in force today', text: '€630.00 Insured value €300,000.00'},
    {label: 'Scheduled from 1 Feb 2027', text: '€1,386.00 Insured value €600,000.00'},
  ]);
  // Nothing else: the old terms showed a scheduled value as if it were true today.
  expect(values.slice(2)).toEqual([
    {label: 'Term start', text: '23 Dec 2026'}, {label: 'Term end', text: '22 Dec 2027'}, {label: 'Quote', text: 'Open quote'},
  ]);
});

test('S22_AC5 the values follow the state of the versions, with each scheduled one, oldest first', async ({page}) => {
  const third = {...second, number: 3, insuredValue: '700000.00', annualPremium: '1617.00', effectiveFrom: '2027-09-14'};
  await openPage(page, {...EXAMPLE, versions: [...EXAMPLE.versions, third]});
  await expect(page.getByRole('term').first()).toHaveText(IN_FORCE);
  expect((await summary(page)).filter(({label}) => /premium|Scheduled/i.test(label))).toEqual([
    {label: IN_FORCE, text: '€630.00 Insured value €300,000.00'},
    {label: 'Scheduled from 1 Feb 2027', text: '€1,386.00 Insured value €600,000.00'},
    {label: 'Scheduled from 14 Sep 2027', text: '€1,617.00 Insured value €700,000.00'},
  ]);

  // The second version is in force: its insured value and not the one of the first.
  await page.unrouteAll({behavior: 'wait'});
  await openPage(page, {
    ...EXAMPLE, premiumInForce: '1386.00', versions: [{...first, state: 'NOT_IN_FORCE'}, {...EXAMPLE.versions[1], state: 'IN_FORCE'}, third],
  });
  await expect(page.getByRole('term').first()).toHaveText(IN_FORCE);
  expect((await summary(page)).filter(({label}) => /premium|Scheduled/i.test(label))).toEqual([
    {label: IN_FORCE, text: '€1,386.00 Insured value €600,000.00'},
    {label: 'Scheduled from 14 Sep 2027', text: '€1,617.00 Insured value €700,000.00'},
  ]);
});

test('S22_AC5 without a premium in force the first value is the sentence that says why', async ({page}) => {
  await openPage(page, {
    ...POLICY, termStart: '2027-01-10', termEnd: '2028-01-09', premiumInForce: null, noPremiumReason: 'NOT_STARTED',
    versions: [{...first, effectiveFrom: '2027-01-10', state: 'SCHEDULED'}],
  });
  await expect(page.getByRole('term').first()).toHaveText(NOT_IN_FORCE);
  expect((await summary(page)).slice(0, 2)).toEqual([
    {label: 'Premium in force', text: 'None. The term starts on 10 Jan 2027.'},
    {label: 'Scheduled from 10 Jan 2027', text: '€630.00 Insured value €300,000.00'},
  ]);
});

test('S22_AC5 a cancelled policy also says from when', async ({page}) => {
  await openPage(page, CANCELLED);
  await expect(titleStatus(page)).toHaveText('Cancelled');
  const labels = (await summary(page)).map(({label}) => label);
  expect(labels.slice(0, 2)).toEqual([IN_FORCE, 'Scheduled from 24 Jun 2027']);
  expect(labels.slice(2)).toEqual(['Term start', 'Term end', 'Quote', 'Cancelled from']);
});

test('S22_AC5 the premium in force is the largest text of the page', async ({page}) => {
  for (const size of [COMPUTER, PHONE]) {
    await page.setViewportSize(size);
    await openPage(page, EXAMPLE);
    await expect(page.getByRole('term').first()).toBeVisible();
    const largest = await page.evaluate(() => {
      const texts = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
      const found: {text: string; size: number}[] = [];
      while (texts.nextNode()) {
        const parent = texts.currentNode.parentElement!;
        if (texts.currentNode.textContent!.trim() && parent.checkVisibility()) {
          found.push({text: texts.currentNode.textContent!.trim(), size: parseFloat(getComputedStyle(parent).fontSize)});
        }
      }
      const most = Math.max(...found.map((one) => one.size));
      return found.filter((one) => one.size === most).map(({text}) => text);
    });
    expect(largest, `${size.width} px`).toEqual(['€630.00']);
  }
});

test('S22_AC6 the author and the time are in one column, and the reason of the issue is a link to the quote', async ({page, request}) => {
  // With the real API, which still sends the reason with the ID of the quote.
  const id = await issuePolicy(request, 'Approved History Shop');
  const policy = await (await request.get(`/api/v1/policies/${id}`)).json();
  expect(policy.movements[0].reason).toBe(`Issued from quote ${policy.quoteId}`);
  await page.goto(`/policies/${id}`);
  await expect(movementsTable(page).getByRole('columnheader')).toHaveText([...MOVEMENT_COLUMNS, 'Reason', 'Recorded']);
  expect(await page.getByRole('main').innerText()).not.toMatch(FULL_ID);
  await movementsTable(page).getByRole('link', {name: 'Issued from quote', exact: true}).click();
  await expect(page).toHaveURL(new RegExp(`/quotes/${policy.quoteId}$`));
  await expect(page.getByRole('heading', {name: 'Quote', exact: true})).toBeVisible();
});

test('S22_AC6 only the reason of an issue is a link, and an agent can write the same words', async ({page}) => {
  const [issue, endorsement] = ENDORSED.movements;
  const same = `Issued from quote ${QUOTE_ID}`;
  await openPage(page, {...ENDORSED, movements: [issue, {...endorsement, reason: same}]});
  const reasons = movementsTable(page).locator('tbody tr').getByRole('cell').filter({hasText: 'Issued from quote'});
  await expect(reasons).toHaveText(['Issued from quote', same]);
  await expect(movementsTable(page).getByRole('link')).toHaveCount(1);
  await expect(movementsTable(page).getByRole('link')).toHaveAttribute('href', `/quotes/${POLICY.quoteId}`);
});

test('S22_AC6 the reason of an issue is a link in every status, and no page of a policy shows a full ID', async ({page}) => {
  for (const status of ['ACTIVE', 'CANCELLED', 'EXPIRED']) {
    await page.unrouteAll({behavior: 'wait'});
    await openPolicyWith(page, status);
    await expect(movementsTable(page).getByRole('link', {name: 'Issued from quote', exact: true})).toHaveCount(1);
    expect(await page.getByRole('main').innerText()).not.toMatch(FULL_ID);
  }
});

test('S22_AC1 the page keeps its order: summary, versions, movements, forms', async ({page}) => {
  for (const size of [COMPUTER, PHONE]) {
    await page.setViewportSize(size);
    await openPage(page, EXAMPLE);
    await new CancelForm(page).heading.waitFor();
    await expect(page.getByRole('main').getByRole('heading', {level: 2}))
      .toHaveText(['Versions', 'Premium movements', 'Endorse policy', 'Cancel policy']);
    const [summaryBox, versions, movements] = await Promise.all(
      [page.getByRole('term').first(), versionsTable(page), movementsTable(page)].map(look));
    expect(versions.y).toBeGreaterThan(summaryBox.y);
    expect(movements.y).toBeGreaterThan(versions.bottom);
  }
});
