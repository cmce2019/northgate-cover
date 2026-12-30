import {expect} from '@playwright/test';
import {test} from '../login/login';
import {CancelForm} from '../policies/cancellations';
import {issueButton} from '../policies/policies';
import {expectFigure, IN_FORCE} from '../policies/summary';
import {day, detail, QuoteForm, titleStatus} from '../quotes/quotes';
import {measure} from './measure';
import {header, PHONE, settled} from './pages';

const NOTHING_LOST = {sideways: 0, hidden: [], overlaps: [], scrolled: []};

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
