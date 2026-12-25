import {expect, test, type Locator, type Page} from '@playwright/test';
import {randomUUID} from 'node:crypto';
import {seen} from '../interface/theme';
import {day, json, problem, shown, titleStatus} from '../quotes/quotes';
import {POLICY, POLICY_ID, termEnd, UUID} from './policies';
import {
  CANCEL_API, CANCELLATION_PREVIEW, CANCELLED, CancelForm, isCancel, isCancelPreview, REVERSAL_PREVIEW, REVERSED,
} from './cancellations';
import {
  ENDORSE_API, ENDORSE_PREVIEW_API, ENDORSED, ENDORSED_AGAIN, ENDORSEMENT_PREVIEW, EndorseForm, expectWrong, description, isEndorse,
  isEndorsePreview, issuePolicy, withETag,
} from './endorsements';
import {expectFigure, expectLatestMovement, IN_FORCE} from './summary';

const UNAVAILABLE = 'The service is not available. Try again in a moment.';
const CHANGED = 'The policy has changed since you opened it. Reload it and try again.';
const UNSURE = 'The change may already be saved. Trying again never saves it twice.';

/** The days from one date to another, with both. */
const days = (from: string, to: string) => (Date.parse(to) - Date.parse(from)) / 86_400_000 + 1;

/** The addresses of every `POST` that the page sends, without the ones of the test itself. */
function posts(page: Page): string[] {
  const sent: string[] = [];
  page.on('request', (request) => {
    if (request.method() === 'POST') {
      sent.push(new URL(request.url()).pathname.replace(/[0-9a-f-]{36}/, '<id>'));
    }
  });
  return sent;
}

const change = (request: import('@playwright/test').APIRequestContext, id: string, etag: string, value: string) =>
  request.post(`/api/v1/policies/${id}/endorsements`, {
    headers: {'Idempotency-Key': randomUUID(), 'If-Match': etag},
    data: {insuredValue: value, effectiveDate: day(0), reason: 'The change of another agent'},
  });

/** Nothing behind the question can be used while it is open. */
const isModal = (question: Locator) => question.evaluate((element) => element.matches(':modal'));

// With the real API behind Nginx.

test('S23_AC5 S23_AC6 S23_AC7 an agent sees the additional premium, goes back, and then confirms', async ({page, request}) => {
  const id = await issuePolicy(request, 'Browser Preview Shop');
  const form = new EndorseForm(page);
  await form.open(id);
  const sent = posts(page);
  const {number} = await (await request.get(`/api/v1/policies/${id}`)).json();
  await form.fill('600000.00', day(0), 'New stock');
  const asked = page.waitForRequest(isEndorsePreview);
  await form.endorse.click();

  await expect(form.question).toHaveAccessibleName(`Change policy ${number} from ${shown(day(0))}?`);
  const term = days(day(0), termEnd());
  await expect(form.question).toContainText('€756.00');
  await expect(form.question).toContainText(`For ${term} of ${term} days of the term`);
  expect((await asked).postDataJSON()).toEqual({insuredValue: '600000.00', effectiveDate: day(0), reason: 'New stock'});
  expect((await asked).headers()['if-match']).toBe('"0"');
  await form.back.click();
  await expect(form.question).toHaveCount(0);
  await form.expectValues('600000.00', day(0), 'New stock');
  expect(sent).toEqual(['/api/v1/policies/<id>/endorsements/preview']);
  const untouched = await request.get(`/api/v1/policies/${id}`);
  expect(untouched.headers()['etag']).toBe('"0"');
  expect((await untouched.json()).movements).toHaveLength(1);

  await form.send();
  await expect(form.saved).toHaveText('Endorsement saved. Additional premium: €756.00.');
  await expect(form.saved).toBeFocused();
  await expectLatestMovement(page, `Endorsement, ${shown(day(0))}, €756.00`);
  expect(sent.slice(1)).toEqual(['/api/v1/policies/<id>/endorsements/preview', '/api/v1/policies/<id>/endorsements']);
});

test('S23_AC5 S23_AC6 S23_AC7 an agent sees the refund with the endorsement that it reverses, and confirms', async ({page, request}) => {
  const id = await issuePolicy(request, 'Browser Refund Shop');
  const form = new CancelForm(page);
  await form.open(id);
  await form.endorsement.fill('600000.00', termEnd(), 'New stock');
  await form.endorsement.send();
  await expect(form.endorsement.saved).toHaveText('Endorsement saved. Additional premium: €2.07.');

  const sent = posts(page);
  await form.fill(day(0), 'Shop closed');
  const asked = page.waitForRequest(isCancelPreview);
  await form.cancel.click();
  await expect(form.question).toBeVisible();
  expect((await asked).headers()['if-match']).toBe('"1"');
  expect((await asked).postDataJSON()).toEqual({effectiveDate: day(0), reason: 'Shop closed'});
  const text = await seen(form.question);
  expect(text).toContain('Total refund €632.07 This policy never gives cover.');
  expect(text).toContain(`Premium of the ${days(day(0), termEnd())} days without cover €630.00`);
  expect(text).toContain(`Change from ${shown(termEnd())}, reversed €2.07`);
  await form.confirm.click();

  await expect(form.saved).toHaveText(`Policy cancelled from ${shown(day(0))}. Total refund: €632.07.`);
  await expect(form.saved).toBeFocused();
  expect(sent).toEqual(['/api/v1/policies/<id>/cancellation/preview', '/api/v1/policies/<id>/cancellation']);
  const {movements} = await (await request.get(`/api/v1/policies/${id}`)).json();
  expect(movements.slice(2).map(({amount}: {amount: string}) => amount)).toEqual(['-2.07', '-630.00']);
});

test('S23_AC7 if the policy changes while the question is open, nothing is saved and the next review asks again', async ({page, request}) => {
  const id = await issuePolicy(request, 'Browser Overtaken Shop');
  const form = new EndorseForm(page);
  await form.open(id);
  await form.fill('700000.00', day(0), 'More stock');
  await form.endorse.click();
  // 1,617.00 - 630.00.
  await expect(form.question).toContainText('€987.00');
  expect((await change(request, id, '"0"', '600000.00')).status()).toBe(200);
  await form.confirm.click();

  await expect(form.alert).toHaveText(CHANGED);
  await expect(form.question).toHaveCount(0);
  await expect(page.getByText(UNSURE)).toHaveCount(0);
  await form.expectValues('700000.00', day(0), 'More stock');
  expect((await (await request.get(`/api/v1/policies/${id}`)).json()).movements).toHaveLength(2);
  await form.reload.click();
  await expectFigure(page, IN_FORCE, '€1,386.00', '€600,000.00');

  const asked = page.waitForRequest(isEndorsePreview);
  await form.endorse.click();
  expect((await asked).headers()['if-match']).toBe('"1"');
  // 1,617.00 - 1,386.00.
  await expect(form.question).toContainText('€231.00');
  await form.confirm.click();
  await expect(form.saved).toHaveText('Endorsement saved. Additional premium: €231.00.');
});

test('S23_AC5 the running API rejects a preview: every field shows its error and no question opens', async ({page, request}) => {
  const id = await issuePolicy(request, 'Browser Rejected Preview Shop');
  const form = new CancelForm(page);
  await form.open(id);
  const sent = posts(page);
  for (const [button, fields] of [
    [form.endorsement.endorse, [form.endorsement.value, form.endorsement.date, form.endorsement.reason]], [form.cancel, [form.date, form.reason]],
  ] as const) {
    const before = await Promise.all(fields.map(description));
    await button.click();
    for (const [index, field] of fields.entries()) {
      await expectWrong(field, before[index]);
    }
    await expect(fields[0]).toBeFocused();
    await expect(form.alert).toHaveCount(1);
    await expect(form.question).toHaveCount(0);
  }
  expect(sent).toEqual(['/api/v1/policies/<id>/endorsements/preview', '/api/v1/policies/<id>/cancellation/preview']);
});

for (const {name, after} of [{name: 'nobody else changes it', after: false}, {name: 'another agent makes a second one', after: true}]) {
  test(`S23_AC8 the answer to a saved endorsement is lost and ${name}: confirming again says its money`, async ({page, request}) => {
    const id = await issuePolicy(request, 'Browser Lost Preview Shop');
    const form = new EndorseForm(page);
    const sent: {key: string; ifMatch: string; body: unknown}[] = [];
    await page.route(ENDORSE_API, async (route) => {
      const headers = route.request().headers();
      sent.push({key: headers['idempotency-key'], ifMatch: headers['if-match'], body: route.request().postDataJSON()});
      if (sent.length > 1) {
        return route.continue();
      }
      expect((await route.fetch()).status()).toBe(200);
      return route.abort();
    });
    await form.open(id);
    await form.fill('600000.00', day(0), 'New stock');
    await form.endorse.click();
    await expect(form.question).toBeVisible();
    const content = await seen(form.question);
    await form.confirm.click();
    await expectAskedAgain(page, form, form.back, content);
    if (after) {
      expect((await change(request, id, '"1"', '700000.00')).status()).toBe(200);
    }

    const repeated = page.waitForResponse((response) => isEndorse(response.request()));
    await form.confirm.click();
    expect((await repeated).headers()['idempotency-replayed']).toBe('true');
    // Not the 231.00 of the other agent.
    await expect(form.saved).toHaveText('Endorsement saved. Additional premium: €756.00.');
    await expect(form.saved).toBeFocused();
    await expect(form.alert).toHaveCount(0);
    await expect(page.getByText(UNSURE)).toHaveCount(0);
    expect(sent).toHaveLength(2);
    expect(sent[1]).toEqual(sent[0]);
    expect(sent[0]).toEqual({
      key: expect.stringMatching(UUID), ifMatch: '"0"', body: {insuredValue: '600000.00', effectiveDate: day(0), reason: 'New stock'},
    });
    const {movements} = await (await request.get(`/api/v1/policies/${id}`)).json();
    expect(movements.map(({amount}: {amount: string}) => amount)).toEqual(['630.00', '756.00', ...(after ? ['231.00'] : [])]);
  });
}

test('S23_AC8 the answer to a saved cancellation is lost: confirming again says its money', async ({page, request}) => {
  const id = await issuePolicy(request, 'Browser Lost Refund Shop');
  const form = new CancelForm(page);
  const keys: string[] = [];
  await page.route(CANCEL_API, async (route) => {
    keys.push(route.request().headers()['idempotency-key']);
    if (keys.length > 1) {
      return route.continue();
    }
    expect((await route.fetch()).status()).toBe(200);
    return route.abort();
  });
  await form.open(id);
  await form.fill(day(0), 'Shop closed');
  await form.cancel.click();
  await expect(form.question).toBeVisible();
  const content = await seen(form.question);
  await form.confirm.click();
  await expectAskedAgain(page, form, form.keep, content);

  const repeated = page.waitForResponse((response) => isCancel(response.request()));
  await form.confirm.click();
  expect((await repeated).headers()['idempotency-replayed']).toBe('true');
  await expect(form.saved).toHaveText(`Policy cancelled from ${shown(day(0))}. Total refund: €630.00.`);
  expect(keys).toEqual([keys[0], keys[0]]);
  expect((await (await request.get(`/api/v1/policies/${id}`)).json()).movements).toHaveLength(2);
});

test('S23_AC8 Go back after the lost answer of a saved change: the next preview says that the policy changed', async ({page, request}) => {
  const id = await issuePolicy(request, 'Browser Lost And Back Shop');
  const form = new EndorseForm(page);
  let changes = 0;
  await page.route(ENDORSE_API, async (route) => {
    changes++;
    expect((await route.fetch()).status()).toBe(200);
    return route.abort();
  });
  await form.open(id);
  await form.fill('600000.00', day(0), 'New stock');
  await form.endorse.click();
  await form.confirm.click();
  await expect(form.alert).toHaveText(UNAVAILABLE);
  await form.back.click();

  await expect(form.question).toHaveCount(0);
  await expect(form.alert).toHaveText(UNAVAILABLE);
  await expect(page.getByText(UNSURE, {exact: true})).toBeVisible();
  await expect(form.reload).toHaveCount(0);
  await form.endorse.click();
  await expect(form.alert).toHaveText(CHANGED);
  await expect(page.getByText(UNSURE)).toHaveCount(0);
  await expect(form.question).toHaveCount(0);
  await form.reload.click();
  await expectFigure(page, IN_FORCE, '€1,386.00', '€600,000.00');
  await expectLatestMovement(page, `Endorsement, ${shown(day(0))}, €756.00`);
  expect(changes).toBe(1);
  expect((await (await request.get(`/api/v1/policies/${id}`)).json()).movements).toHaveLength(2);
});

/** The same question with the first focus, and in it the only alert of the page and the sentence below. */
async function expectAskedAgain(page: Page, form: {question: Locator; alert: Locator}, first: Locator, content: string): Promise<void> {
  await expect(form.question).toBeVisible();
  await expect(first).toBeFocused();
  await expect(form.alert).toHaveCount(1);
  await expect(form.question.getByRole('alert')).toHaveText(UNAVAILABLE);
  await expect(page.getByText(UNSURE, {exact: true})).toHaveCount(1);
  await expect(form.question.getByText(UNSURE, {exact: true})).toBeVisible();
  const text = await seen(form.question);
  expect(text).toContain(`${UNAVAILABLE} ${UNSURE}`);
  expect(text.replace(` ${UNAVAILABLE} ${UNSURE}`, '').replace(`${UNAVAILABLE} ${UNSURE} `, '')).toBe(content);
}

// With answers that the test gives in place of the API.

const openEndorsement = async (page: Page, preview: object = {}) => {
  const form = new EndorseForm(page);
  const asked = await form.answerPreview(() => json({...ENDORSEMENT_PREVIEW, ...preview}));
  await form.openMocked();
  await form.fill('600000.00', '2027-06-24', 'New stock');
  await form.endorse.click();
  await expect(form.question).toBeVisible();
  return {form, asked};
};
const openCancellation = async (page: Page, preview: object = REVERSAL_PREVIEW) => {
  const form = new CancelForm(page);
  const asked = await form.answerPreview(() => json(preview));
  await form.openMocked(() => withETag(ENDORSED, '"1"'));
  await form.fill('2027-06-06', 'Shop closed');
  await form.cancel.click();
  await expect(form.question).toBeVisible();
  return {form, asked};
};

for (const {amount, label, shownAs} of [
  {amount: '376.96', label: 'Additional premium', shownAs: '€376.96'},
  {amount: '-376.96', label: 'Premium to give back', shownAs: '€376.96'},
  {amount: '0.00', label: 'No change in the premium', shownAs: '€0.00'},
  {amount: '1234567.05', label: 'Additional premium', shownAs: '€1,234,567.05'},
]) {
  test(`S23_AC6 S23_AC7 the question and the message of a change of ${amount}`, async ({page}) => {
    const [issue, endorsement] = ENDORSED.movements;
    const saved = new EndorseForm(page);
    const sent = await saved.answer(() => withETag({...ENDORSED, movements: [issue, {...endorsement, amount}]}, '"1"'));
    const {form, asked} = await openEndorsement(page, {amount});

    await expect(form.question).toHaveAccessibleName('Change policy NC-000123 from 24 Jun 2027?');
    await expect(form.question.getByRole('heading', {level: 2})).toHaveText('Change policy NC-000123 from 24 Jun 2027?');
    // At 1280 px: every text, in its order, and nothing else.
    expect(await seen(form.question)).toBe(`Change policy NC-000123 from 24 Jun 2027? ${label} ${shownAs} For 182 of 365 days of the term `
      + 'Before From 24 Jun 2027 Insured value €300,000.00 €600,000.00 Annual premium €630.00 €1,386.00 '
      + 'Earlier versions stay in the policy history. Go back Confirm change');
    await expectLargest(form.question, shownAs);
    await expect(form.back).toBeFocused();
    expect(await isModal(form.question)).toBe(true);
    expect(sent).toEqual([]);
    expect(asked).toEqual([{
      ifMatch: '"0"', body: {insuredValue: '600000.00', effectiveDate: '2027-06-24', reason: 'New stock'}, keyed: false,
    }]);

    await form.confirm.click();
    await expect(form.saved).toHaveText(`Endorsement saved. ${label}: ${shownAs}.`);
    await expect(form.saved).toBeFocused();
    expect(asked).toHaveLength(1);
    expect(sent).toEqual([{key: expect.stringMatching(UUID), ifMatch: '"0"', body: asked[0].body}]);
  });
}

const FROM_JUNE = 'Premium of the 200 days without cover €345.21';
const REVERSED_JUNE = 'Change from 24 Jun 2027, reversed €376.96';
const LAST_COVER = 'Last day with cover: 5 Jun 2027';
for (const {name, preview, total, below, lines} of [
  {name: 'without a reversal', preview: {...REVERSAL_PREVIEW, reversals: [], total: '-345.21'}, total: 'Total refund €345.21', below: LAST_COVER,
    lines: [FROM_JUNE]},
  {name: 'with one reversal', preview: REVERSAL_PREVIEW, total: 'Total refund €722.17', below: LAST_COVER, lines: [FROM_JUNE, REVERSED_JUNE]},
  {
    name: 'with a reversal that the client pays',
    preview: {
      ...REVERSAL_PREVIEW, reversals: [{effectiveDate: '2027-09-14', amount: '207.12'}, ...REVERSAL_PREVIEW.reversals], total: '-515.05',
    },
    total: 'Total refund €515.05', below: LAST_COVER, lines: [FROM_JUNE, 'Change from 14 Sep 2027, reversed -€207.12', REVERSED_JUNE],
  },
  {
    name: 'with two reversals of one day and one without money',
    preview: {
      ...REVERSAL_PREVIEW, total: '-722.17',
      reversals: ['0.00', '-376.96', '0.00'].map((amount) => ({effectiveDate: '2027-06-24', amount})),
    },
    total: 'Total refund €722.17', below: LAST_COVER,
    lines: [FROM_JUNE, 'Change from 24 Jun 2027, reversed €0.00', REVERSED_JUNE, 'Change from 24 Jun 2027, reversed €0.00'],
  },
  {
    name: 'from the term start',
    preview: {...CANCELLATION_PREVIEW, daysRemaining: 365, lastDayWithCover: null, refund: '-630.00', total: '-630.00'},
    total: 'Total refund €630.00', below: 'This policy never gives cover.', lines: ['Premium of the 365 days without cover €630.00'],
  },
  {
    name: 'for the last day',
    preview: {...CANCELLATION_PREVIEW, daysRemaining: 1, lastDayWithCover: '2027-12-21', refund: '-1.73', total: '-1.73'},
    total: 'Total refund €1.73', below: 'Last day with cover: 21 Dec 2027', lines: ['Premium of the 1 day without cover €1.73'],
  },
  {
    name: 'with a total that the client pays',
    preview: {...REVERSAL_PREVIEW, reversals: [{effectiveDate: '2027-06-24', amount: '355.21'}], total: '10.00'},
    total: 'Additional premium €10.00', below: LAST_COVER, lines: [FROM_JUNE, 'Change from 24 Jun 2027, reversed -€355.21'],
  },
  {
    name: 'with a total of zero',
    preview: {...REVERSAL_PREVIEW, reversals: [{effectiveDate: '2027-06-24', amount: '345.21'}], total: '0.00'},
    total: 'Total refund €0.00', below: LAST_COVER, lines: [FROM_JUNE, 'Change from 24 Jun 2027, reversed -€345.21'],
  },
]) {
  test(`S23_AC6 S23_AC7 the question and the message of a cancellation ${name}`, async ({page}) => {
    const cancelling = new CancelForm(page);
    const sent = await cancelling.answer(() => withETag(REVERSED, '"2"'));
    const {form, asked} = await openCancellation(page, {...preview, effectiveDate: '2027-06-06'});

    await expect(form.question).toHaveAccessibleName('Cancel policy NC-000123 from 6 Jun 2027?');
    await expect(form.question.getByRole('heading', {level: 2})).toHaveText('Cancel policy NC-000123 from 6 Jun 2027?');
    expect(await seen(form.question)).toBe(
      `Cancel policy NC-000123 from 6 Jun 2027? ${total} ${below} ${lines.join(' ')} This cannot be undone. Keep policy Confirm cancellation`);
    await expectLargest(form.question, total.slice(total.indexOf('€')));
    await expect(form.keep).toBeFocused();
    expect(await isModal(form.question)).toBe(true);
    expect(sent).toEqual([]);

    await form.confirm.click();
    await expect(form.saved).toHaveText(`Policy cancelled from 6 Jun 2027. ${total.replace(' €', ': €')}.`);
    await expect(form.saved).toBeFocused();
    expect(asked).toEqual([{ifMatch: '"1"', body: {effectiveDate: '2027-06-06', reason: 'Shop closed'}, keyed: false}]);
    expect(sent).toEqual([{key: expect.stringMatching(UUID), ifMatch: '"1"', body: asked[0].body}]);
  });
}

/** The amount has larger letters than any other text of the question. */
async function expectLargest(question: Locator, amount: string): Promise<void> {
  const sizes = await question.evaluate((element) => {
    const found: [text: string, size: number][] = [];
    const texts = document.createTreeWalker(element, NodeFilter.SHOW_TEXT);
    while (texts.nextNode()) {
      const text = texts.currentNode.textContent!.trim();
      if (text) {
        found.push([text, parseFloat(getComputedStyle(texts.currentNode.parentElement!).fontSize)]);
      }
    }
    return found.sort(([, one], [, other]) => other - one);
  });
  expect(sizes[0][0]).toBe(amount);
  expect(sizes[0][1]).toBeGreaterThan(sizes[1][1]);
}

test('S23_AC7 the message has the saved amount, not the one of the preview', async ({page}) => {
  // The rates changed in between ("Known limit").
  const [issue, endorsement] = ENDORSED.movements;
  await new EndorseForm(page).answer(() =>
    withETag({...ENDORSED, movements: [issue, {...endorsement, amount: '-12.30'}]}, '"1"'));
  const {form} = await openEndorsement(page);
  await expect(form.question).toContainText('€376.96');
  await form.confirm.click();

  await expect(form.saved).toHaveText('Endorsement saved. Premium to give back: €12.30.');
});

for (const kind of ['change', 'cancellation'] as const) {
  const open = async (page: Page) => {
    if (kind === 'change') {
      const {form, asked} = await openEndorsement(page);
      return {
        asked, question: form.question, first: form.back, confirm: form.confirm, review: form.endorse, alert: form.alert, saved: form.saved,
        expectValues: () => form.expectValues('600000.00', '2027-06-24', 'New stock'),
        fillAnother: () => form.fill('700000.00', '2027-10-01', 'More stock'),
      };
    }
    const {form, asked} = await openCancellation(page);
    return {
      asked, question: form.question, first: form.keep, confirm: form.confirm, review: form.cancel, alert: form.alert, saved: form.saved,
      expectValues: () => form.expectValues('2027-06-06', 'Shop closed'), fillAnother: () => form.fill('2027-09-14', 'Shop moved'),
    };
  };
  const api = kind === 'change' ? ENDORSE_API : CANCEL_API;
  const good = () => (kind === 'change' ? withETag(ENDORSED, '"1"') : withETag(REVERSED, '"2"'));
  const answerChange = (page: Page, answers: (press: number) => ReturnType<typeof json>) =>
    (kind === 'change' ? new EndorseForm(page) : new CancelForm(page)).answer(answers);

  test(`S23_AC6 the question before a ${kind} closes with its first button and Escape, saves nothing and gives the focus back`, async ({page}) => {
    const sent = await answerChange(page, good);
    const {asked, question, first, review, expectValues} = await open(page);
    const ways = [() => first.click(), () => page.keyboard.press('Escape'), () => page.keyboard.press('Enter')];
    for (const [index, close] of ways.entries()) {
      await expect(first).toBeFocused();
      await close();
      await expect(question).toHaveCount(0);
      await expect(review).toBeFocused();
      await expectValues();
      await expect(titleStatus(page)).toHaveText('Active');
      expect(asked).toHaveLength(index + 1);
      // With the keyboard, from where the focus is.
      await page.keyboard.press('Enter');
      await expect(question).toBeVisible();
    }
    expect(sent).toEqual([]);
  });

  test(`S23_AC6 S23_AC7 a ${kind} with the keyboard only: Tab goes from the first button to the one that confirms`, async ({page}) => {
    const sent = await answerChange(page, good);
    const {first, confirm, saved} = await open(page);
    await expect(first).toBeFocused();
    await page.keyboard.press('Tab');
    await expect(confirm).toBeFocused();
    await page.keyboard.press('Enter');
    await expect(saved).toBeFocused();
    expect(sent).toHaveLength(1);
  });

  test(`S23_AC7 two quick presses on the confirm button save one ${kind}`, async ({page}) => {
    const sent = await answerChange(page, good);
    const {confirm, saved, question} = await open(page);
    await confirm.evaluate((button: HTMLElement) => {
      button.click();
      button.click();
    });
    await expect(saved).toBeVisible();
    await expect(question).toHaveCount(0);
    expect(sent).toHaveLength(1);
  });

  for (const failure of ['503', '500', 'no connection', 'no answer in 10 s'] as const) {
    test(`S23_AC8 a confirmed ${kind} with ${failure}: the question opens again and sends the same request`, async ({page}) => {
      if (failure === 'no answer in 10 s') {
        await page.clock.install();
      }
      const sent: object[] = [];
      let fails = true;
      await page.route(api, async (route) => {
        const headers = route.request().headers();
        sent.push({key: headers['idempotency-key'], ifMatch: headers['if-match'], body: route.request().postDataJSON()});
        if (!fails) {
          return route.fulfill(good());
        }
        if (failure === 'no connection') {
          return route.abort('connectionfailed');
        }
        if (failure !== 'no answer in 10 s') {
          return route.fulfill(problem(Number(failure), failure === '500' ? 'INTERNAL_ERROR' : 'SERVICE_UNAVAILABLE'));
        }
        // Never answered.
        return undefined;
      });
      const {question, first, confirm, alert, saved, asked, review, expectValues} = await open(page);
      const content = await seen(question);
      const lose = async (times: number) => {
        await confirm.click();
        await expect.poll(() => sent.length).toBe(times);
        if (failure === 'no answer in 10 s') {
          await expect(question).toHaveCount(0);
          await expect(review).toBeDisabled();
          await page.clock.runFor(9_000);
          await expect(question).toHaveCount(0);
          await page.clock.runFor(1_500);
        }
        await expect(question).toBeVisible();
        await expect(first).toBeFocused();
        await expect(alert).toHaveCount(1);
        const message = await question.getByRole('alert').innerText();
        expect(message).toMatch(/\w+ \w+/);
        expect(message).not.toContain('may already be saved');
        const text = await seen(question);
        expect(text).toContain(`${message} ${UNSURE}`);
        expect(text.replace(`${message} ${UNSURE} `, '')).toBe(content);
      };
      await lose(1);
      await lose(2);

      // The error and the sentence move to the page.
      const message = await alert.innerText();
      await page.keyboard.press('Escape');
      await expect(question).toHaveCount(0);
      await expect(review).toBeFocused();
      await expect(alert).toHaveText(message);
      await expect(page.getByText(UNSURE, {exact: true})).toBeVisible();
      await expectValues();

      // The next review asks again, and the key is still the same, because nothing was saved.
      await review.click();
      await expect(question).toBeVisible();
      await expect(page.getByText(UNSURE)).toHaveCount(0);
      await expect(alert).toHaveCount(0);
      expect(asked).toHaveLength(2);
      fails = false;
      await confirm.click();
      await expect(saved).toBeVisible();
      await expect(alert).toHaveCount(0);
      expect(sent).toHaveLength(3);
      expect(sent[1]).toEqual(sent[0]);
      expect(sent[2]).toEqual(sent[0]);
    });
  }

  test(`S23_AC8 other values after a ${kind} that failed keep the key, and any other error closes the question`, async ({page}) => {
    const sent = await answerChange(page, (press) => [
      problem(503, 'SERVICE_UNAVAILABLE'), problem(422, 'EFFECTIVE_DATE_OUT_OF_RANGE', {min: '2026-12-23', max: '2027-12-22'},
        {effectiveDate: 'OUT_OF_RANGE'}), good(),
    ][press - 1]);
    const {question, first, confirm, alert, saved, review, asked, fillAnother} = await open(page);
    await confirm.click();
    await expect(alert).toHaveText(UNAVAILABLE);
    await first.click();
    await fillAnother();
    await review.click();
    await expect(question).toBeVisible();
    await confirm.click();
    await expect(alert).toHaveText('The effective date must be from 23 Dec 2026 to 22 Dec 2027.');
    await expect(question).toHaveCount(0);
    await expect(page.getByText(UNSURE)).toHaveCount(0);
    await expect(page.locator('[aria-invalid=true]')).toBeFocused();
    await review.click();
    await confirm.click();
    await expect(saved).toBeVisible();
    expect(sent.map(({key}) => key)).toEqual([sent[0].key, sent[0].key, sent[0].key]);
    expect(sent[1].body).toEqual(asked[1].body);
    expect(sent[1].body).not.toEqual(sent[0].body);
  });
}

for (const failure of ['503', '422', 'no connection', 'no answer in 10 s'] as const) {
  test(`S23_AC5 S23_AC8 a preview with ${failure} opens no question and says nothing of a saved change`, async ({page}) => {
    if (failure === 'no answer in 10 s') {
      await page.clock.install();
    }
    const form = new EndorseForm(page);
    const sent = await form.answer(() => withETag(ENDORSED, '"1"'));
    await form.openMocked();
    let fails = true;
    await page.route(ENDORSE_PREVIEW_API, (route) => {
      if (!fails) {
        return route.fulfill(json(ENDORSEMENT_PREVIEW));
      }
      return failure === 'no connection' ? route.abort('connectionfailed') : failure === '503' ? route.fulfill(problem(503, 'SERVICE_UNAVAILABLE'))
        : failure === '422' ? route.fulfill(problem(422, 'INSURED_VALUE_UNCHANGED', {}, {insuredValue: 'INVALID_VALUE'})) : undefined;
    });
    await form.fill('600000.00', '2027-06-24', 'New stock');
    await form.endorse.click();
    if (failure === 'no answer in 10 s') {
      await expect(form.endorse).toBeDisabled();
      await page.clock.runFor(10_500);
    }
    await expect(form.alert).toHaveText(failure === '422' ? 'The new insured value is the same as the current one.' : UNAVAILABLE);
    await expect(form.question).toHaveCount(0);
    await expect(page.getByText(UNSURE)).toHaveCount(0);
    await form.expectValues('600000.00', '2027-06-24', 'New stock');
    await expect(form.endorse).toBeEnabled();

    fails = false;
    await form.endorse.click();
    await expect(form.question).toBeVisible();
    await expect(form.alert).toHaveCount(0);
    expect(sent).toEqual([]);
  });
}

test('S23_AC5 while a preview is calculated both buttons are disabled, and what was typed later is not what is confirmed', async ({page}) => {
  const form = new CancelForm(page);
  const sent = await form.endorsement.answer(() => withETag(ENDORSED_AGAIN, '"2"'));
  await form.openMocked(() => withETag(ENDORSED, '"1"'));
  let release = () => {};
  const asked: unknown[] = [];
  await page.route(ENDORSE_PREVIEW_API, async (route) => {
    asked.push(route.request().postDataJSON());
    await new Promise<void>((done) => (release = done));
    await route.fulfill(json(ENDORSEMENT_PREVIEW));
  });
  const {value, date, reason, endorse, question, confirm} = form.endorsement;
  await form.endorsement.fill('700000.00', '2027-06-24', 'More stock');
  await reason.press('Tab');
  await endorse.click();
  await expect.poll(() => asked.length).toBe(1);
  await expect(endorse).toBeDisabled();
  await expect(form.cancel).toBeDisabled();
  await expect(question).toHaveCount(0);
  if (await value.isEditable()) {
    await value.fill('800000.00');
    await value.press('Enter');
    await date.press('Enter');
  }
  release();

  await expect(question).toBeVisible();
  expect(asked).toHaveLength(1);
  await confirm.click();
  await expect(form.endorsement.saved).toHaveText('Endorsement saved. Additional premium: €115.18.');
  expect(sent.map(({body}) => body)).toEqual([{insuredValue: '700000.00', effectiveDate: '2027-06-24', reason: 'More stock'}]);
  await expect(form.cancel).toBeEnabled();
});

test('S23_AC7 the message leaves with the next review', async ({page}) => {
  await new EndorseForm(page).answer(() => withETag(ENDORSED, '"1"'));
  const {form} = await openEndorsement(page);
  await form.confirm.click();
  await expect(form.saved).toBeVisible();
  await form.fill('700000.00', '2027-06-24', 'More stock');
  await form.endorse.click();
  await expect(form.question).toBeVisible();
  await form.back.click();
  await expect(form.question).toHaveCount(0);
  await expect(form.saved).toHaveCount(0);
});

test('S23_AC5 S23_AC6 the reason is in no address and the console stays empty', async ({page}) => {
  const written: string[] = [];
  page.on('console', (message) => written.push(message.text()));
  page.on('pageerror', (error) => written.push(error.message));
  const addresses: string[] = [];
  page.on('request', (request) => addresses.push(request.url(), request.headers()['referer'] ?? ''));
  await new CancelForm(page).answer(() => withETag(REVERSED, '"2"'));
  const form = new CancelForm(page);
  await form.openMocked(() => withETag(ENDORSED, '"1"'));
  await form.endorsement.fill('700000.00', '2027-06-24', 'secret-endorsement-reason');
  await form.endorsement.endorse.click();
  await form.endorsement.back.click();
  await form.fill('2027-06-06', 'secret-cancellation-reason');
  await form.send();
  await expect(form.saved).toBeVisible();
  expect([...addresses, page.url()].filter((address) => address.includes('secret-'))).toEqual([]);
  expect(addresses.filter((address) => address.endsWith('/preview'))).toHaveLength(2);
  expect(written).toEqual([]);
  expect(new URL(page.url()).pathname).toBe(`/policies/${POLICY_ID}`);
  expect(POLICY.movements).toHaveLength(1);
});

test('S23_AC6 S23_AC8 another policy closes the question and starts without its error', async ({page}) => {
  const {form} = await openEndorsement(page);
  await page.route(ENDORSE_API, (route) => route.fulfill(problem(503, 'SERVICE_UNAVAILABLE')));
  await form.confirm.click();
  await expect(form.alert).toHaveText(UNAVAILABLE);
  const other = '019b4a5e-7c00-7abc-8def-999999999999';
  await page.route(`**/api/v1/policies/${other}`, (route) => route.fulfill(withETag({...CANCELLED, id: other, number: 'NC-000999'}, '"3"')));
  // In the page, as the button to go back of the browser does. It is not a new load.
  await page.evaluate((path) => {
    history.pushState(null, '', path);
    dispatchEvent(new PopStateEvent('popstate'));
  }, `/policies/${other}`);
  await expect(page.locator('h1')).toHaveText('Policy NC-000999');
  await expect(form.question).toHaveCount(0);
  await expect(form.alert).toHaveCount(0);
  await expect(page.getByText(UNSURE)).toHaveCount(0);
});
