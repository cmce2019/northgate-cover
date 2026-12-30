import {expect} from '@playwright/test';
import {test} from '../login/login';
import {issuePolicy} from './endorsements';
import {expectPolicy} from './policies';
import {SearchPage} from './search';

// With the running API

test('R06_AC1 R06_AC5 an agent finds a policy, opens it and comes back to the same search', async ({page, request}) => {
  const name = `Browser Search ${Date.now()}`;
  const policyId = await issuePolicy(request, `${name} One`);
  await issuePolicy(request, `${name} Two`);
  const {number} = await (await request.get(`/api/v1/policies/${policyId}`)).json();
  const search = new SearchPage(page);
  const link = search.main.getByRole('link', {name: number, exact: true});
  const expectSearch = async () => {
    await expect(search.text).toHaveValue(`${name} one`);
    await search.expectStatus('Active');
    await search.expectAddress(`${name} one`, 'ACTIVE');
    await expect(link).toBeVisible();
    await expect(search.main.getByRole('link', {name: /^NC-/})).toHaveCount(1);
  };
  await page.goto('/policies');
  await expect(search.heading).toBeVisible();

  await search.text.pressSequentially(name);
  await expect(search.main.getByRole('link', {name: /^NC-/})).toHaveCount(2);
  await search.text.pressSequentially(' one');
  await search.status.selectOption({label: 'Active'});
  await expectSearch();
  await page.reload();
  await expectSearch();

  await link.click();
  await expect(page).toHaveURL(new RegExp(`/policies/${policyId}$`));
  await expectPolicy(page, number, {'Business name': `${name} One`});
  await page.goBack();
  await expectSearch();

  await search.status.selectOption({label: 'Cancelled'});
  await expect(search.nothing).toBeVisible();
  await search.text.fill(number);
  await search.status.selectOption({label: 'All'});
  await expect(link).toBeVisible();
});
