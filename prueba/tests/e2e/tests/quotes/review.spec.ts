import {expect} from '@playwright/test';
import {test} from '../login/login';
import {issueButton} from '../policies/policies';
import {day, expectDetails, QuoteForm} from './quotes';
import {reviewHeading, WAITING_SENTENCE} from './review';

test('R07_AC2 a large and risky quote shows why it waits and cannot be issued', async ({page}) => {
  const quote = new QuoteForm(page);
  await quote.open();
  await quote.fill('Browser Workshop', 'Workshop', '1500000', day(1));
  await quote.create.click();

  await expectDetails(page, {'Business name': 'Browser Workshop', Status: 'Waiting for review'});
  await expect(reviewHeading(page)).toBeVisible();
  await expect(page.getByText(WAITING_SENTENCE, {exact: true})).toBeVisible();
  await expect(page.getByRole('listitem').filter({hasText: /insured value above/i})).toHaveText(
    ['Insured value above €1,000,000.00', 'Workshop with an insured value above €500,000.00']);
  await expect(issueButton(page)).toHaveCount(0);
});
