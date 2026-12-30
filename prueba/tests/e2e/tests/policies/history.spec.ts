import {expect} from '@playwright/test';
import {test} from '../login/login';
import {day, shown} from '../quotes/quotes';
import {termEnd} from './policies';
import {issuePolicy} from './endorsements';
import {CancelForm} from './cancellations';
import {AUDIT_COLUMNS, expectRows, MOVEMENT_COLUMNS, movementsTable, VERSION_COLUMNS, versionsTable} from './history';
import {expectInForce, expectScheduled} from './summary';

// With the real API behind Nginx.

test('R05_AC1 R05_AC2 R05_AC3 NFR1_AC1 a policy endorsed and cancelled on the page shows its whole history', async ({page, request}) => {
  const id = await issuePolicy(request, 'Browser History Shop');
  const form = new CancelForm(page);
  await form.open(id);
  const from = shown(day(0));
  const last = shown(termEnd());
  await expectRows(versionsTable(page), VERSION_COLUMNS, [['1', from, '€300,000.00', '€630.00', 'In force']]);
  await expectRows(movementsTable(page), MOVEMENT_COLUMNS, [['Issue', from, '€630.00']]);
  await expectInForce(page, '€630.00');
  await expectScheduled(page, []);

  await form.endorsement.fill('600000.00', termEnd(), 'New stock');
  await form.endorsement.send();
  await expect(form.endorsement.saved).toBeVisible();
  await expectRows(versionsTable(page), VERSION_COLUMNS, [
    ['1', from, '€300,000.00', '€630.00', 'In force'], ['2', last, '€600,000.00', '€1,386.00', 'Scheduled'],
  ]);
  await expectRows(movementsTable(page), MOVEMENT_COLUMNS, [['Issue', from, '€630.00'], ['Endorsement', last, '€2.07']]);
  await expectInForce(page, '€630.00');
  await expectScheduled(page, [`€1,386.00 from ${last}`]);

  await form.fill(day(0), 'Shop closed');
  await form.send();
  await expect(form.saved).toBeVisible();
  const policy = await (await request.get(`/api/v1/policies/${id}`)).json();
  const recorded = policy.movements.map(({recordedAt}: {recordedAt: string}) =>
    `${shown(recordedAt.slice(0, 10))}, ${recordedAt.slice(11, 16)} UTC`);
  const agent = policy.movements[0].recordedBy.name;
  for (const again of [true, false]) {
    await expectRows(versionsTable(page), VERSION_COLUMNS, [
      ['1', from, '€300,000.00', '€630.00', 'Not in force'], ['2', last, '€600,000.00', '€1,386.00', 'Reversed'],
    ]);
    await expectRows(movementsTable(page), [...MOVEMENT_COLUMNS, ...AUDIT_COLUMNS], [
      ['Issue', from, '€630.00', 'Issued from quote', `${agent}, ${recorded[0]}`],
      ['Endorsement', last, '€2.07', 'New stock', `${agent}, ${recorded[1]}`],
      ['Endorsement', last, '-€2.07', `Reversal of the endorsement from ${termEnd()} (version 2): Shop closed`, `${agent}, ${recorded[2]}`],
      ['Cancellation', from, '-€630.00', 'Shop closed', `${agent}, ${recorded[3]}`],
    ]);
    await expect(movementsTable(page).getByRole('link', {name: 'Issued from quote', exact: true}))
      .toHaveAttribute('href', `/quotes/${policy.quoteId}`);
    await expectInForce(page, `None. The policy is cancelled from ${from}.`);
    await expectScheduled(page, []);
    if (again) {
      await page.reload();
    }
  }
});

