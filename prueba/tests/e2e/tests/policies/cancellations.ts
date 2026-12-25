import {expect, type Locator, type Page} from '@playwright/test';
import {json, REFERENCE_DATA} from '../quotes/quotes';
import {POLICY_ID, termEnd} from './policies';
import {answerPreviews, ENDORSED, EndorseForm, POLICY_API, previewFor, withETag, type Asked, type Sent} from './endorsements';

export const CANCEL_API = '**/api/v1/policies/*/cancellation';
export const CANCEL_PREVIEW_API = `${CANCEL_API}/preview`;

const [firstVersion, secondVersion] = ENDORSED.versions;
const [issue, endorsement] = ENDORSED.movements;
const cancellation = {
  ...issue, id: '019b4a5e-7c00-7abc-8def-cccccccccccc', type: 'CANCELLATION', effectiveDate: '2027-09-14', amount: '-379.73',
  reason: 'Shop closed',
};

/** ENDORSED after its cancellation from 14 September 2027. */
export const CANCELLED = {
  ...ENDORSED, status: 'CANCELLED', cancelledFrom: '2027-09-14', movements: [issue, endorsement, cancellation],
};

/** ENDORSED after its cancellation from 6 June 2027, which reverses the endorsement. */
export const REVERSED = {
  ...CANCELLED,
  cancelledFrom: '2027-06-06',
  versions: [firstVersion, {...secondVersion, state: 'REVERSED'}],
  movements: [
    issue,
    endorsement,
    {
      ...endorsement, id: '019b4a5e-7c00-7abc-8def-dddddddddddd', amount: '-376.96',
      reason: 'Reversal of the endorsement from 2027-06-24 (version 2): Shop closed',
    },
    {...cancellation, effectiveDate: '2027-06-06', amount: '-345.21'},
  ],
};

/** What the API says before the change from ENDORSED to CANCELLED. */
export const CANCELLATION_PREVIEW = {
  effectiveDate: '2027-09-14', daysRemaining: 100, daysInTerm: 365, lastDayWithCover: '2027-09-13' as string | null, refund: '-379.73',
  reversals: [] as {effectiveDate: string; amount: string}[], total: '-379.73',
};

/** What the API says before the change from ENDORSED to REVERSED. */
export const REVERSAL_PREVIEW = {
  ...CANCELLATION_PREVIEW, effectiveDate: '2027-06-06', daysRemaining: 200, lastDayWithCover: '2027-06-05', refund: '-345.21',
  reversals: [{effectiveDate: '2027-06-24', amount: '-376.96'}], total: '-722.17',
};

export const isCancelPreview = (request: {method(): string; url(): string}) =>
  request.method() === 'POST' && /^\/api\/v1\/policies\/[0-9a-f-]{36}\/cancellation\/preview$/.test(new URL(request.url()).pathname);

export const isCancel = (request: {method(): string; url(): string}) =>
  request.method() === 'POST' && /^\/api\/v1\/policies\/[0-9a-f-]{36}\/cancellation$/.test(new URL(request.url()).pathname);

/** The page of a policy, with the form to cancel it and the question that follows. */
export class CancelForm {
  readonly endorsement: EndorseForm;
  readonly heading: Locator;
  readonly date: Locator;
  readonly reason: Locator;
  /** The button of the form, `Review cancellation`. It only asks what the client gets back. */
  readonly cancel: Locator;
  readonly question: Locator;
  readonly keep: Locator;
  readonly confirm: Locator;
  readonly reload: Locator;
  readonly alert: Locator;
  readonly saved: Locator;
  private previewed = false;

  constructor(readonly page: Page) {
    this.endorsement = new EndorseForm(page);
    this.heading = page.getByRole('heading', {name: 'Cancel policy', exact: true});
    this.date = page.getByLabel('Cancellation date', {exact: true});
    this.reason = page.getByLabel('Cancellation reason', {exact: true});
    this.cancel = page.getByRole('button', {name: 'Review cancellation', exact: true});
    // A closed dialog has no role, so nothing in it is found either.
    this.question = page.getByRole('dialog');
    this.keep = this.question.getByRole('button', {name: 'Keep policy', exact: true});
    this.confirm = this.question.getByRole('button', {name: 'Confirm cancellation', exact: true});
    // One of each for the page, for both forms.
    this.reload = this.endorsement.reload;
    this.alert = this.endorsement.alert;
    this.saved = page.getByRole('status').filter({
      hasText: /^\s*Policy cancelled from \d{1,2} [A-Z][a-z]{2} \d{4}\. (Total refund|Additional premium): €[\d,]+\.\d\d\.\s*$/,
    });
  }

  async open(policyId: string): Promise<void> {
    await this.endorsement.open(policyId);
    await this.expectReady();
  }

  /** Opens a policy that no API has. `current` is what the API answers now. */
  async openMocked(current?: () => ReturnType<typeof withETag>): Promise<void> {
    if (!this.previewed) {
      await this.answerPreview((body) => previewFor(body, body.effectiveDate === REVERSAL_PREVIEW.effectiveDate ? REVERSAL_PREVIEW
        : {...CANCELLATION_PREVIEW, effectiveDate: body.effectiveDate}));
    }
    await this.endorsement.openMocked(current);
    await this.expectReady();
  }

  /** Answers every cancellation in the browser and keeps what the page sent. */
  async answer(answers: (request: number) => ReturnType<typeof json>): Promise<Sent[]> {
    const sent: Sent[] = [];
    await this.page.route(CANCEL_API, (route) => {
      const request = route.request();
      sent.push({key: request.headers()['idempotency-key'], ifMatch: request.headers()['if-match'], body: request.postDataJSON()});
      return route.fulfill(answers(sent.length));
    });
    return sent;
  }

  /** Answers every preview in the browser. Without it, `openMocked` answers with the money of CANCELLED or REVERSED. */
  answerPreview(answers: (body: Record<string, string>, press: number) => ReturnType<typeof json>): Promise<Asked[]> {
    this.previewed = true;
    return answerPreviews(this.page, CANCEL_PREVIEW_API, answers);
  }

  async fill(date: string, reason: string): Promise<void> {
    await this.date.fill(date);
    await this.reason.fill(reason);
  }

  /** Both presses that a cancellation needs. */
  async send(): Promise<void> {
    await this.cancel.click();
    await this.confirm.click();
    await expect(this.question).toHaveCount(0);
  }

  async expectValues(date: string, reason: string): Promise<void> {
    await expect(this.date).toHaveValue(date);
    await expect(this.reason).toHaveValue(reason);
  }

  /** The page offers no change, and does not ask anything. */
  async expectNoForms(): Promise<void> {
    for (const gone of [this.heading, this.cancel, this.date, this.reason, this.question, this.endorsement.heading,
      this.endorsement.endorse, this.endorsement.value]) {
      await expect(gone).toHaveCount(0);
    }
  }

  private async expectReady(): Promise<void> {
    await expect(this.heading).toBeVisible();
    await expect(this.cancel).toBeEnabled();
  }
}

/** Opens a policy that no API has and that may not have any form. */
export async function openPage(page: Page, policy: object): Promise<void> {
  await page.route('**/api/v1/reference-data', (route) => route.fulfill(json(REFERENCE_DATA)));
  await page.route(POLICY_API, (route) => route.fulfill(withETag(policy, '"2"')));
  await page.goto(`/policies/${POLICY_ID}`);
}

/** The refund for the last day of a policy of 630.00 that starts today. Its term can have a leap day. */
export function lastDayRefund(today: string): string {
  const days = (Date.parse(termEnd()) - Date.parse(today)) / 86_400_000 + 1;
  return days === 366 ? '-€1.72' : '-€1.73';
}
