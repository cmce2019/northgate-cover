import {expect, test, type Page} from '@playwright/test';
import {randomUUID} from 'node:crypto';
import {day, detail, problem, shown} from '../quotes/quotes';
import {expectPolicy, POLICY, termEnd} from './policies';
import {ENDORSED, issuePolicy, withETag} from './endorsements';
import {CANCELLED, CancelForm, openPage, REVERSED} from './cancellations';
import {
  AUDIT_COLUMNS, column, expectRows, MOVEMENT_COLUMNS, movementsTable, values, VERSION_COLUMNS, versionsTable,
} from './history';

const FIRST_ROW = ['1', '23 Dec 2026', '€300,000.00', '€630.00'];
const SECOND_ROW = ['2', '24 Jun 2027', '€600,000.00', '€1,386.00'];
const ISSUE_ROW = ['Issue', '23 Dec 2026', '€630.00'];
const ENDORSEMENT_ROW = ['Endorsement', '24 Jun 2027', '€376.96'];
const CANCELLATION_ROW = ['Cancellation', '14 Sep 2027', '-€379.73'];

/** The versions as the API sends them on another day, with one state for each. */
const withStates = (policy: typeof ENDORSED, ...states: string[]) =>
  policy.versions.map((version, index) => ({...version, state: states[index]}));

const expectStates = (page: Page, states: string[]) =>
  expectRows(versionsTable(page), ['State'], states.map((state) => [state]));

// With the real API behind Nginx.

test('R05_AC1 R05_AC2 R05_AC3 NFR1_AC1 a policy endorsed and cancelled on the page shows its whole history', async ({page, request}) => {
  const id = await issuePolicy(request, 'Browser History Shop');
  const form = new CancelForm(page);
  await form.open(id);
  const from = shown(day(0));
  const last = shown(termEnd());
  await expectRows(versionsTable(page), VERSION_COLUMNS, [['1', from, '€300,000.00', '€630.00', 'In force']]);
  await expectRows(movementsTable(page), MOVEMENT_COLUMNS, [['Issue', from, '€630.00']]);
  await expect(detail(page, 'Premium in force')).toHaveText('€630.00');
  await expect(values(page, 'Scheduled premium')).toHaveCount(0);

  await form.endorsement.fill('600000.00', termEnd(), 'New stock');
  await form.endorsement.endorse.click();
  await expect(form.endorsement.saved).toBeVisible();
  await expectRows(versionsTable(page), VERSION_COLUMNS, [
    ['1', from, '€300,000.00', '€630.00', 'In force'], ['2', last, '€600,000.00', '€1,386.00', 'Scheduled'],
  ]);
  await expectRows(movementsTable(page), MOVEMENT_COLUMNS, [['Issue', from, '€630.00'], ['Endorsement', last, '€2.07']]);
  await expect(detail(page, 'Premium in force')).toHaveText('€630.00');
  await expect(values(page, 'Scheduled premium')).toHaveText([`€1,386.00 from ${last}`]);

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
      ['Issue', from, '€630.00', `Issued from quote ${policy.quoteId}`, agent, recorded[0]],
      ['Endorsement', last, '€2.07', 'New stock', agent, recorded[1]],
      ['Endorsement', last, '-€2.07', `Reversal of the endorsement from ${termEnd()} (version 2): Shop closed`, agent, recorded[2]],
      ['Cancellation', from, '-€630.00', 'Shop closed', agent, recorded[3]],
    ]);
    await expect(detail(page, 'Premium in force')).toHaveText(`None. The policy is cancelled from ${from}.`);
    await expect(values(page, 'Scheduled premium')).toHaveCount(0);
    if (again) {
      await page.reload();
    }
  }
});

for (const {name, id} of [{name: 'an unknown policy', id: randomUUID()}, {name: 'an address that is not an ID', id: 'abc'}]) {
  test(`R05_AC4 ${name} says that it does not exist and leads to a new quote and to the search`, async ({page}) => {
    await page.goto(`/policies/${id}`);

    await expect(page.getByRole('alert')).toHaveText('This policy does not exist.');
    const main = page.getByRole('main');
    await expect(main.getByRole('link', {name: 'New quote', exact: true})).toHaveAttribute('href', '/quotes/new');
    // Its page is of S06, which tests that the link works.
    await expect(main.getByRole('link', {name: 'Search policies', exact: true})).toHaveAttribute('href', '/policies');
    await expect(page.getByRole('button', {name: 'Try again'})).toHaveCount(0);
    await expect(page.getByRole('term')).toHaveCount(0);
    await expect(page.getByRole('table')).toHaveCount(0);
  });
}

// With answers that the running API cannot give today.

test('R05_AC1 the page of a cancelled policy shows its versions and its movements', async ({page}) => {
  await openPage(page, CANCELLED);

  await expectRows(versionsTable(page), VERSION_COLUMNS, [[...FIRST_ROW, 'In force'], [...SECOND_ROW, 'Scheduled']]);
  await expectRows(movementsTable(page), MOVEMENT_COLUMNS, [ISSUE_ROW, ENDORSEMENT_ROW, CANCELLATION_ROW]);
  for (const name of ['Versions', 'Premium movements']) {
    await expect(page.getByRole('heading', {name, exact: true, level: 2})).toBeVisible();
  }
  await expect(versionsTable(page).getByRole('columnheader')).toHaveText(VERSION_COLUMNS);
  const headers = (await movementsTable(page).getByRole('columnheader').allTextContents()).map((header) => header.trim());
  expect(headers.slice(0, 3)).toEqual(MOVEMENT_COLUMNS);
  expect(headers.slice(3).sort()).toEqual([...AUDIT_COLUMNS].sort());
  // The terms of the stories before stay.
  await expectPolicy(page, 'NC-000123', {
    'Insured value': '€600,000.00', 'Annual premium': '€1,386.00', 'Latest movement': 'Cancellation, 14 Sep 2027, -€379.73',
  });
});

test('R05_AC1 the amounts are aligned right, and a wide table scrolls inside its own box', async ({page}) => {
  const [issue, ...others] = CANCELLED.movements;
  await page.setViewportSize({width: 375, height: 800});
  await openPage(page, {...CANCELLED, movements: [{...issue, reason: 'r'.repeat(500)}, ...others]});

  for (const [table, name] of [
    [versionsTable(page), 'Insured value'], [versionsTable(page), 'Annual premium'], [movementsTable(page), 'Amount'],
  ] as const) {
    await expect(table).toBeVisible();
    const cells = await column(table, name);
    expect(await cells.count(), name).toBeGreaterThan(1);
    for (const align of await cells.evaluateAll((all) => all.map((cell) => getComputedStyle(cell).textAlign))) {
      expect(['right', 'end'], name).toContain(align);
    }
  }
  expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBe(0);
});

test('R05_AC1 after an endorsement and a cancellation both tables and the terms change without a reload', async ({page}) => {
  const form = new CancelForm(page);
  let opened = 0;
  await form.endorsement.answer(() => withETag(ENDORSED, '"1"'));
  await form.answer(() => withETag(REVERSED, '"2"'));
  await form.openMocked(() => {
    opened++;
    return withETag(POLICY, '"0"');
  });
  await expectRows(versionsTable(page), VERSION_COLUMNS, [[...FIRST_ROW, 'In force']]);
  await expectRows(movementsTable(page), MOVEMENT_COLUMNS, [ISSUE_ROW]);

  await form.endorsement.fill('600000.00', '2027-06-24', 'New stock');
  await form.endorsement.endorse.click();
  await expectRows(versionsTable(page), VERSION_COLUMNS, [[...FIRST_ROW, 'In force'], [...SECOND_ROW, 'Scheduled']]);
  await expectRows(movementsTable(page), MOVEMENT_COLUMNS, [ISSUE_ROW, ENDORSEMENT_ROW]);
  await expect(values(page, 'Scheduled premium')).toHaveText(['€1,386.00 from 24 Jun 2027']);

  await form.fill('2027-06-06', 'Shop closed');
  await form.send();
  await expect(form.saved).toBeVisible();
  await expectStates(page, ['In force', 'Reversed']);
  await expectRows(movementsTable(page), MOVEMENT_COLUMNS, [
    ISSUE_ROW, ENDORSEMENT_ROW, ['Endorsement', '24 Jun 2027', '-€376.96'], ['Cancellation', '6 Jun 2027', '-€345.21'],
  ]);
  await expect(detail(page, 'Premium in force')).toHaveText('€630.00');
  await expect(values(page, 'Scheduled premium')).toHaveCount(0);
  expect(opened).toBe(1);
});

const FUTURE = {
  ...POLICY, termStart: '2027-01-10', termEnd: '2028-01-09', premiumInForce: null, noPremiumReason: 'NOT_STARTED',
  versions: [{...POLICY.versions[0], effectiveFrom: '2027-01-10', state: 'SCHEDULED'}],
  movements: [{...POLICY.movements[0], effectiveDate: '2027-01-10'}],
};
const [future] = FUTURE.versions;
const [, second] = ENDORSED.versions;

/** ENDORSED after its cancellation from the day version 2 starts, which reverses nothing. */
const NEVER_REACHED = {
  ...CANCELLED, cancelledFrom: '2027-06-24', versions: withStates(CANCELLED, 'IN_FORCE', 'NOT_IN_FORCE'),
  movements: CANCELLED.movements.map((movement) =>
    movement.type === 'CANCELLATION' ? {...movement, effectiveDate: '2027-06-24', amount: '-691.10'} : movement),
};

for (const {criterion, name, policy, premium, scheduled, states} of [
  {
    criterion: 'R05_AC2', name: 'before the second version starts', policy: ENDORSED,
    premium: '€630.00', scheduled: ['€1,386.00 from 24 Jun 2027'], states: ['In force', 'Scheduled'],
  },
  {
    criterion: 'R05_AC2', name: 'on the day the second version starts',
    policy: {...ENDORSED, premiumInForce: '1386.00', versions: withStates(ENDORSED, 'NOT_IN_FORCE', 'IN_FORCE')},
    premium: '€1,386.00', scheduled: [], states: ['Not in force', 'In force'],
  },
  {
    criterion: 'R05_AC2', name: 'with a reversed version, before the cancellation', policy: REVERSED,
    premium: '€630.00', scheduled: [], states: ['In force', 'Reversed'],
  },
  {
    criterion: 'R05_AC2', name: 'with a reversed version, after the cancellation',
    policy: {...REVERSED, premiumInForce: null, noPremiumReason: 'CANCELLED', versions: withStates(REVERSED, 'NOT_IN_FORCE', 'REVERSED')},
    premium: 'None. The policy is cancelled from 6 Jun 2027.', scheduled: [], states: ['Not in force', 'Reversed'],
  },
  {
    criterion: 'R05_AC2', name: 'with a version from the day of the cancellation, which is not reversed and never starts',
    policy: NEVER_REACHED, premium: '€630.00', scheduled: [], states: ['In force', 'Not in force'],
  },
  {
    criterion: 'R05_AC2', name: 'with two later versions, oldest first',
    policy: {
      ...ENDORSED,
      versions: [...ENDORSED.versions, {...second, number: 3, insuredValue: '700000.00', annualPremium: '1617.00', effectiveFrom: '2027-09-14'}],
    },
    premium: '€630.00', scheduled: ['€1,386.00 from 24 Jun 2027', '€1,617.00 from 14 Sep 2027'],
    states: ['In force', 'Scheduled', 'Scheduled'],
  },
  {
    criterion: 'R05_AC2', name: 'with two later versions from the same day, of which only the newest starts',
    policy: {
      ...ENDORSED,
      versions: [
        ...withStates(ENDORSED, 'IN_FORCE', 'NOT_IN_FORCE'), {...second, number: 3, insuredValue: '700000.00', annualPremium: '1617.00'},
      ],
    },
    premium: '€630.00', scheduled: ['€1,617.00 from 24 Jun 2027'], states: ['In force', 'Not in force', 'Scheduled'],
  },
  {
    // No API sends this. The dates alone say `Scheduled`, so the page shows the state that it gets and decides nothing.
    criterion: 'R05_AC2', name: 'exactly as the API sends it, whatever the dates say',
    policy: {...ENDORSED, versions: withStates(ENDORSED, 'IN_FORCE', 'NOT_IN_FORCE')},
    premium: '€630.00', scheduled: [], states: ['In force', 'Not in force'],
  },
  {
    criterion: 'R05_AC3', name: 'before the term', policy: FUTURE,
    premium: 'None. The term starts on 10 Jan 2027.', scheduled: ['€630.00 from 10 Jan 2027'], states: ['Scheduled'],
  },
  {
    criterion: 'R05_AC3', name: 'before the term, cancelled from a later day',
    policy: {...FUTURE, status: 'CANCELLED', cancelledFrom: '2027-02-01'},
    premium: 'None. The term starts on 10 Jan 2027.', scheduled: ['€630.00 from 10 Jan 2027'], states: ['Scheduled'],
  },
  {
    criterion: 'R05_AC3', name: 'before the term, with a second version from the day of the cancellation',
    policy: {
      ...FUTURE, status: 'CANCELLED', cancelledFrom: '2027-02-01',
      versions: [future, {...second, effectiveFrom: '2027-02-01', state: 'NOT_IN_FORCE'}],
    },
    premium: 'None. The term starts on 10 Jan 2027.', scheduled: ['€630.00 from 10 Jan 2027'], states: ['Scheduled', 'Not in force'],
  },
  {
    criterion: 'R05_AC3', name: 'before the term, cancelled from its first day',
    policy: {
      ...FUTURE, status: 'CANCELLED', cancelledFrom: '2027-01-10', noPremiumReason: 'CANCELLED',
      versions: [{...future, state: 'NOT_IN_FORCE'}],
    },
    premium: 'None. The policy is cancelled from 10 Jan 2027.', scheduled: [], states: ['Not in force'],
  },
  {
    criterion: 'R05_AC3', name: 'after the term',
    policy: {
      ...POLICY, status: 'EXPIRED', premiumInForce: null, noPremiumReason: 'ENDED',
      versions: [{...future, effectiveFrom: '2026-12-23', state: 'NOT_IN_FORCE'}],
    },
    premium: 'None. The term ended on 22 Dec 2027.', scheduled: [], states: ['Not in force'],
  },
  {
    criterion: 'R05_AC3', name: 'from the day of the cancellation',
    policy: {...CANCELLED, premiumInForce: null, noPremiumReason: 'CANCELLED', versions: withStates(CANCELLED, 'NOT_IN_FORCE', 'NOT_IN_FORCE')},
    premium: 'None. The policy is cancelled from 14 Sep 2027.', scheduled: [], states: ['Not in force', 'Not in force'],
  },
]) {
  test(`${criterion} the premium and the state of each version ${name}`, async ({page}) => {
    // Another day than the one of the API: the page must not use this clock.
    await page.clock.setFixedTime('2031-05-05T12:00:00Z');
    await openPage(page, policy);

    await expect(detail(page, 'Premium in force')).toHaveText(premium);
    await expect(values(page, 'Scheduled premium')).toHaveText(scheduled);
    await expect(page.getByRole('term').filter({hasText: 'Scheduled premium'})).toHaveCount(scheduled.length > 0 ? 1 : 0);
    await expectStates(page, states);
  });
}

test('R05_AC4 the same code after a change is not about the address of the policy', async ({page}) => {
  const form = new CancelForm(page);
  await form.endorsement.answer(() => problem(400, 'VALIDATION_FAILED', {}, {reason: 'REQUIRED'}));
  await form.openMocked();
  await form.endorsement.endorse.click();

  await expect(form.alert).toBeVisible();
  await expect(form.alert).not.toHaveText('This policy does not exist.');
  await expect(versionsTable(page)).toBeVisible();
});

for (const timezoneId of ['America/Los_Angeles', 'Asia/Tokyo']) {
  test.describe(timezoneId, () => {
    test.use({timezoneId});

    test('NFR1_AC1 each movement shows its reason, its author and its time in UTC', async ({page}) => {
      const [issue, endorsement, reversal, cancellation] = REVERSED.movements;
      const later = {recordedBy: {id: 'agent-c', name: 'Agent C'}, recordedAt: '2027-01-31T23:45:59.999999Z'};
      await openPage(page, {...REVERSED, movements: [issue, endorsement, {...reversal, ...later}, {...cancellation, ...later}]});

      await expectRows(movementsTable(page), ['Type', ...AUDIT_COLUMNS], [
        ['Issue', `Issued from quote ${POLICY.quoteId}`, 'Agent B', '23 Dec 2026, 09:15 UTC'],
        ['Endorsement', 'New stock', 'Agent B', '23 Dec 2026, 09:15 UTC'],
        ['Endorsement', 'Reversal of the endorsement from 2027-06-24 (version 2): Shop closed', 'Agent C', '31 Jan 2027, 23:45 UTC'],
        ['Cancellation', 'Shop closed', 'Agent C', '31 Jan 2027, 23:45 UTC'],
      ]);
    });
  });
}

test('NFR1_AC1 line breaks in a reason are visible, and HTML in it is only text', async ({page}) => {
  const [issue, endorsement] = ENDORSED.movements;
  const html = '<b>Bold</b> <img src="/none" onerror="document.title=\'broken\'"> &amp;';
  await openPage(page, {
    ...ENDORSED, movements: [issue, {...endorsement, reason: 'New stock:\n- shelves\n- tables'}, {...endorsement, id: randomUUID(), reason: html}],
  });
  await expectRows(movementsTable(page), ['Type'], [['Issue'], ['Endorsement'], ['Endorsement']]);

  const reasons = await (await column(movementsTable(page), 'Reason')).evaluateAll(
    (cells) => cells.map((cell) => (cell as HTMLElement).innerText.trim()));
  expect(reasons[1]).toBe('New stock:\n- shelves\n- tables');
  expect(reasons[2]).toBe(html);
  await expect(movementsTable(page).locator('img, b')).toHaveCount(0);
  expect(await page.title()).not.toBe('broken');
});
