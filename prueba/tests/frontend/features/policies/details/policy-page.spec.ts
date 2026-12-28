import { provideHttpClient, withInterceptors } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { ActivatedRoute, convertToParamMap, provideRouter } from '@angular/router';
import { BehaviorSubject, of } from 'rxjs';
import { apiErrorInterceptor } from '../../../../../src/frontend/src/app/core/errors/api-error';
import { PolicyPage } from '../../../../../src/frontend/src/app/features/policies/details/policy-page';

const POLICY = {
  id: 'p1',
  number: 'NC-000123',
  quoteId: 'q1',
  businessName: 'Corner Shop',
  businessType: 'RETAIL_SHOP',
  status: 'ACTIVE',
  termStart: '2026-12-23',
  termEnd: '2027-12-22',
  premiumInForce: null,
  versions: [
    {
      number: 1,
      insuredValue: '300000.00',
      annualPremium: '630.00',
      effectiveFrom: '2026-12-23',
      state: 'NOT_IN_FORCE',
    },
    {
      number: 2,
      insuredValue: '600000.00',
      annualPremium: '1386.00',
      effectiveFrom: '2027-06-24',
      state: 'NOT_IN_FORCE',
    },
  ],
  movements: [],
};

const REFERENCE = {
  businessTypes: [{ code: 'RETAIL_SHOP', name: 'Retail shop' }],
  minInsuredValue: '10000.00',
  maxInsuredValue: '2000000.00',
  businessTimeZone: 'Europe/Madrid',
};

describe('PolicyPage', () => {
  afterEach(() => {
    vi.useRealTimers();
    document.body.replaceChildren();
  });

  function render() {
    TestBed.configureTestingModule({
      providers: [
        provideHttpClient(withInterceptors([apiErrorInterceptor])),
        provideHttpClientTesting(),
        provideRouter([]),
        { provide: ActivatedRoute, useValue: { paramMap: of(convertToParamMap({ id: 'p1' })) } },
      ],
    });
    const http = TestBed.inject(HttpTestingController);
    const fixture = TestBed.createComponent(PolicyPage);
    const page = () => {
      fixture.detectChanges();
      return fixture.nativeElement as HTMLElement;
    };
    const answer = (body: object, status = 200) => {
      page();
      http.expectOne('/api/v1/policies/p1').flush(body, { status, statusText: 'x' });
      http
        .match('/api/v1/reference-data')
        .filter((request) => !request.cancelled)
        .forEach((request) => request.flush(REFERENCE));
    };
    const details = () => {
      const terms = Array.from(page().querySelectorAll('dt'));
      return Object.fromEntries(
        terms.map((term) => [
          term.textContent?.trim(),
          term.nextElementSibling?.textContent?.trim(),
        ]),
      );
    };
    const retry = () =>
      Array.from(page().querySelectorAll('button')).find(
        (button) => button.textContent?.trim() === 'Try again',
      );
    return { page, answer, details, retry };
  }

  it('R02_AC1_shows_the_policy_with_its_term_and_its_quote', () => {
    const { answer, details, page } = render();

    answer(POLICY);

    expect(page().querySelector('h1')?.textContent?.trim()).toBe('Policy NC-000123');
    expect(details()).toEqual({
      'Term start': '23 Dec 2026',
      'Term end': '22 Dec 2027',
      'Premium in force': 'None.',
      Quote: 'Open quote',
    });
    expect(page().querySelector('a[href="/quotes/q1"]')).not.toBeNull();
  });

  it('S22_AC3_puts_the_status_next_to_the_title_and_the_business_below_it', () => {
    const { answer, page } = render();

    answer(POLICY);

    expect(page().querySelector('.title h1 + app-status-label')?.textContent?.trim()).toBe(
      'Active',
    );
    expect(page().querySelector('.subtitle')?.textContent?.trim()).toBe('Corner Shop, retail shop');
    expect(page().querySelector('a[href="/policies"]')?.textContent?.trim()).toBe(
      'Back to policies',
    );
  });

  it('S22_AC8_leads_to_both_forms_of_an_active_policy_and_puts_the_focus_on_their_heading', () => {
    const { answer, page } = render();
    answer(POLICY);
    document.body.append(page());

    const links = Array.from(page().querySelectorAll<HTMLAnchorElement>('.shortcuts a'));
    expect(links.map((link) => link.textContent?.trim())).toEqual(['Endorse', 'Cancel policy']);
    links[1].click();

    expect(document.activeElement?.id).toBe('cancel-heading');
  });

  it.each([
    [404, 'POLICY_NOT_FOUND'],
    [400, 'VALIDATION_FAILED'],
  ])('R05_AC4_after_%i_%s_says_that_the_policy_does_not_exist', (status, code) => {
    const { answer, page, retry } = render();

    answer({ code }, status);

    expect(page().querySelector('[role=alert]')?.textContent?.trim()).toBe(
      'This policy does not exist.',
    );
    expect(retry()).toBeUndefined();
    expect(page().querySelector('a[href="/quotes/new"]')?.textContent?.trim()).toBe('New quote');
    expect(page().querySelector('a[href="/policies"]')?.textContent?.trim()).toBe(
      'Search policies',
    );
  });

  it('NFR2_AC6_gives_up_a_load_after_10_seconds', () => {
    vi.useFakeTimers();
    const { page, retry } = render();
    page();

    vi.advanceTimersByTime(9_999);
    expect(page().querySelector('[role=status]')?.textContent?.trim()).toBe('Loading…');
    vi.advanceTimersByTime(1);

    expect(page().querySelector('[role=alert]')?.textContent?.trim()).toBe(
      'The service is not available. Try again in a moment.',
    );
    expect(retry()).toBeDefined();
  });

  it('R02_AC1_asks_again_after_a_failure', () => {
    const { answer, retry, page } = render();
    answer({ code: 'SERVICE_UNAVAILABLE' }, 503);

    retry()?.click();
    answer(POLICY);

    expect(page().querySelector('.title app-status-label')?.textContent?.trim()).toBe('Active');
  });
});

const URL = '/api/v1/policies/p1';
const ENDORSE_URL = `${URL}/endorsements`;
const PREVIEW_URL = `${ENDORSE_URL}/preview`;
const PREVIEW = {
  effectiveDate: '2027-06-24',
  daysRemaining: 182,
  daysInTerm: 365,
  before: { insuredValue: '300000.00', annualPremium: '630.00' },
  after: { insuredValue: '600000.00', annualPremium: '1386.00' },
  amount: '-376.96',
};
const RECORDED = {
  reason: 'New stock',
  recordedBy: { id: 'agent-b', name: 'Agent B' },
  recordedAt: '2026-12-23T09:15:30.123456Z',
};
const ISSUE = {
  id: 'm1',
  type: 'ISSUE',
  effectiveDate: '2026-12-23',
  amount: '630.00',
  ...RECORDED,
};
const ENDORSEMENT = {
  id: 'm2',
  type: 'ENDORSEMENT',
  effectiveDate: '2027-06-24',
  amount: '-376.96',
  ...RECORDED,
};
const ISSUED = { ...POLICY, versions: [POLICY.versions[0]], movements: [ISSUE] };
const ENDORSED = { ...POLICY, movements: [ISSUE, ENDORSEMENT] };

describe('PolicyPage endorsing', () => {
  // jsdom has no modal dialogs, and it does not scroll.
  beforeAll(() => {
    window.scrollTo = () => undefined;
    HTMLDialogElement.prototype.showModal = function (this: HTMLDialogElement) {
      this.open = true;
    };
    HTMLDialogElement.prototype.close = function (this: HTMLDialogElement) {
      this.open = false;
      this.dispatchEvent(new Event('close'));
    };
  });
  // Some tests put the page in the document, for the focus.
  afterEach(() => document.body.replaceChildren());

  const paramMap = new BehaviorSubject(convertToParamMap({ id: 'p1' }));

  function open(policy: object = ISSUED, etag: string | null = '"0"') {
    paramMap.next(convertToParamMap({ id: 'p1' }));
    TestBed.configureTestingModule({
      providers: [
        provideHttpClient(withInterceptors([apiErrorInterceptor])),
        provideHttpClientTesting(),
        provideRouter([]),
        { provide: ActivatedRoute, useValue: { paramMap } },
      ],
    });
    const http = TestBed.inject(HttpTestingController);
    const fixture = TestBed.createComponent(PolicyPage);
    const page = () => {
      fixture.detectChanges();
      return fixture.nativeElement as HTMLElement;
    };
    const headers: Record<string, string> = etag === null ? {} : { ETag: etag };
    page();
    http.expectOne(URL).flush(policy, { headers });
    http.expectOne('/api/v1/reference-data').flush(REFERENCE);
    const field = (id: string) => page().querySelector(`#${id}`) as HTMLInputElement;
    const type = (id: string, value: string) => {
      field(id).value = value;
      field(id).dispatchEvent(new Event('input'));
    };
    const button = (text: string) =>
      Array.from(page().querySelectorAll('button')).find((b) => b.textContent?.trim() === text);
    const click = (text: string) => (button(text) as HTMLButtonElement).click();
    const review = () => click('Review change');
    const previewed = () => http.expectOne(PREVIEW_URL);
    const confirm = () => {
      page();
      click('Confirm change');
      page();
    };
    // Both presses that a change needs, with the money of the preview in between.
    const press = () => {
      review();
      previewed().flush(PREVIEW);
      confirm();
    };
    const fill = () => {
      type('insuredValue', '600000.00');
      type('effectiveDate', '2027-06-24');
      type('reason', 'New stock');
    };
    const sent = () => http.expectOne(ENDORSE_URL);
    const save = (body: object = ENDORSED, newETag = '"1"') =>
      sent().flush(body, { headers: { ETag: newETag } });
    const fail = (status: number, code: string, errors: object[] = []) =>
      sent().flush({ code, errors, params: {} }, { status, statusText: 'x' });
    const text = (selector: string) => page().querySelector(selector)?.textContent?.trim();
    const headings = () =>
      Array.from(page().querySelectorAll('h2'), (heading) => heading.textContent?.trim());
    /** The type, date and amount of the last row of the movements. */
    const latest = () =>
      Array.from(
        page().querySelectorAll(
          'table[aria-labelledby=movements-heading] tbody tr:last-child td:nth-child(-n + 3)',
        ),
        (cell) => cell.textContent?.trim(),
      ).join(', ');
    const values = () => ['insuredValue', 'effectiveDate', 'reason'].map((id) => field(id).value);
    const hint = (id: string) => text(`#${id}-hint`)?.replace(/\s+/g, ' ');
    return {
      http,
      fixture,
      page,
      field,
      type,
      button,
      press,
      review,
      previewed,
      confirm,
      fill,
      sent,
      save,
      fail,
      text,
      headings,
      latest,
      values,
      hint,
      click,
    };
  }

  // Chromium writes in the console when such an element arrives while something else has the focus.
  it('S18_AC6_puts_no_autofocus_in_the_page', () => {
    const { page, fill, review, previewed } = open();
    expect(page().querySelector('[autofocus]')).toBeNull();

    fill();
    review();
    previewed().flush(PREVIEW);

    // Only an open question has one, on its first button.
    expect(page().querySelector('[autofocus]')?.textContent?.trim()).toBe('Go back');
  });

  describe('the alert of the page', () => {
    const scrollIntoView = vi.fn();

    // jsdom has no layout: here everything is above the window.
    beforeEach(() => {
      scrollIntoView.mockReset();
      Element.prototype.scrollIntoView = scrollIntoView;
      vi.spyOn(Element.prototype, 'getBoundingClientRect').mockReturnValue({
        top: -100,
        bottom: -60,
        height: 40,
      } as DOMRect);
    });

    afterEach(() => {
      delete (Element.prototype as Partial<Element>).scrollIntoView;
      vi.restoreAllMocks();
    });

    const scrolledToAlert = () =>
      scrollIntoView.mock.contexts.filter(
        (element) => (element as Element).getAttribute('role') === 'alert',
      ).length;

    it('S28_AC1_is_brought_into_sight_after_a_change_that_was_not_saved', async () => {
      const { fill, press, fail, fixture } = open();
      fill();
      press();
      fail(412, 'POLICY_CHANGED');
      await fixture.whenStable();

      expect(scrolledToAlert()).toBe(1);
    });

    it('S28_AC1_is_brought_into_sight_when_the_policy_cannot_be_loaded_again', async () => {
      const { fill, press, fail, click, http, fixture } = open();
      fill();
      press();
      fail(412, 'POLICY_CHANGED');
      await fixture.whenStable();
      scrollIntoView.mockClear();
      // After POLICY_CHANGED the page asks once by itself.
      http.expectOne(URL);
      click('Reload policy');
      http.expectOne(URL).flush({ code: 'SERVICE_UNAVAILABLE' }, { status: 503, statusText: 'x' });
      await fixture.whenStable();

      expect(scrolledToAlert()).toBe(1);
    });

    it('S28_AC1_is_brought_into_sight_while_the_other_form_has_a_wrong_field', async () => {
      const { fill, type, click, review, previewed, http, fixture, page } = open();
      type('cancellationDate', '2027-09-14');
      click('Review cancellation');
      http.expectOne(`${URL}/cancellation/preview`).flush(
        {
          code: 'VALIDATION_FAILED',
          errors: [{ field: 'reason', code: 'REQUIRED' }],
        },
        { status: 400, statusText: 'x' },
      );
      await fixture.whenStable();
      scrollIntoView.mockClear();
      fill();
      review();
      previewed().flush({ code: 'POLICY_CHANGED' }, { status: 412, statusText: 'x' });
      await fixture.whenStable();

      expect(page().querySelector('app-cancel-form [aria-invalid="true"]')).not.toBeNull();
      expect(scrolledToAlert()).toBe(1);
    });

    it('S28_AC2_leaves_the_place_to_a_wrong_field', async () => {
      const { fill, press, fail, fixture } = open();
      fill();
      press();
      fail(422, 'INSURED_VALUE_UNCHANGED', [{ field: 'insuredValue', code: 'INVALID_VALUE' }]);
      await fixture.whenStable();

      expect(scrolledToAlert()).toBe(0);
      expect(scrollIntoView).toHaveBeenCalled();
    });

    it('S28_AC2_stays_where_it_is_while_the_question_shows_the_error', async () => {
      const { fill, press, fail, fixture } = open();
      fill();
      press();
      fail(412, 'POLICY_CHANGED');
      await fixture.whenStable();
      expect(scrolledToAlert()).toBe(1);
      scrollIntoView.mockClear();

      press();
      fail(503, 'SERVICE_UNAVAILABLE');
      await fixture.whenStable();

      expect(scrolledToAlert()).toBe(0);
    });
  });

  it.each([
    ['of_the_issue', ISSUED, 'Issue, 23 Dec 2026, €630.00'],
    ['with_the_sign_of_a_return_premium', ENDORSED, 'Endorsement, 24 Jun 2027, -€376.96'],
  ])('R03_AC1_R03_AC2_latest_movement_%s', (_case, policy, movement) => {
    expect(open(policy).latest()).toBe(movement);
  });

  it('R03_AC3_shows_an_empty_form_with_the_limits', () => {
    const { values, hint, headings } = open();

    expect(headings()).toContain('Endorse policy');
    expect(values()).toEqual(['', '', '']);
    expect(hint('insuredValue')).toBe('From 10,000.00 to 2,000,000.00 euros');
    expect(hint('effectiveDate')).toBe(
      'From 23 Dec 2026 to 22 Dec 2027, today or later (Europe/Madrid)',
    );
  });

  it.each([
    ['CANCELLED', false],
    ['EXPIRED', false],
    ['ACTIVE', true],
  ])('R03_AC8_offers_no_form_but_for_an_active_policy_%s', (status, offered) => {
    const { button, headings } = open({ ...ISSUED, status });

    expect(headings()).toContain('Versions');
    expect(headings().includes('Endorse policy')).toBe(offered);
    expect(button('Review change') !== undefined).toBe(offered);
  });

  it('R03_AC1_sends_the_values_with_the_etag_and_a_key_and_shows_the_answer', async () => {
    const { fill, press, sent, latest, values, text, page, fixture, button } = open();
    fill();
    press();

    expect(button('Review change')?.disabled).toBe(true);
    const request = sent();
    expect(request.request.body).toEqual({
      insuredValue: '600000.00',
      effectiveDate: '2027-06-24',
      reason: 'New stock',
    });
    expect(request.request.headers.get('If-Match')).toBe('"0"');
    expect(request.request.headers.get('Idempotency-Key')).toMatch(/^[0-9a-f-]{36}$/);
    request.flush(ENDORSED, { headers: { ETag: '"1"' } });
    page();
    await fixture.whenStable();

    expect(latest()).toBe('Endorsement, 24 Jun 2027, -€376.96');
    expect(values()).toEqual(['', '', '']);
    expect(text('[role=status]')).toBe('Endorsement saved. Premium to give back: €376.96.');
    expect(document.activeElement).toBe(page().querySelector('[role=status]'));
    expect(button('Review change')?.disabled).toBe(false);
  });

  it('R03_AC4_sends_the_etag_of_the_last_answer_and_a_new_key_after_saving', () => {
    const { fill, press, sent, text } = open();
    fill();
    press();
    const first = sent();
    first.flush(ENDORSED, { headers: { ETag: '"1"' } });
    fill();
    press();

    expect(text('.saved')).toBeUndefined();
    const second = sent();
    expect(second.request.headers.get('If-Match')).toBe('"1"');
    expect(second.request.headers.get('Idempotency-Key')).not.toBe(
      first.request.headers.get('Idempotency-Key'),
    );
  });

  it('R03_AC8_repeats_the_key_until_an_endorsement_is_saved', () => {
    const { fill, press, sent, confirm } = open();
    fill();
    press();
    const first = sent();
    first.error(new ProgressEvent('error'));
    // The question is open again, with the same change.
    confirm();

    const second = sent();
    expect(second.request.headers.get('Idempotency-Key')).toBe(
      first.request.headers.get('Idempotency-Key'),
    );
    expect(second.request.headers.get('If-Match')).toBe(first.request.headers.get('If-Match'));
    expect(second.request.body).toEqual(first.request.body);
  });

  it('S23_AC5_asks_for_the_money_with_the_etag_and_no_key_and_saves_nothing', () => {
    const { fill, review, previewed, page, button, http } = open();
    fill();
    review();
    page();

    expect(button('Review change')?.disabled).toBe(true);
    expect(button('Review cancellation')?.disabled).toBe(true);
    expect(button('Confirm change')).toBeUndefined();
    const request = previewed();
    expect(request.request.headers.get('If-Match')).toBe('"0"');
    expect(request.request.headers.has('Idempotency-Key')).toBe(false);
    request.flush(PREVIEW);

    expect(page().querySelector('dialog h2')?.textContent?.replace(/\s+/g, ' ').trim()).toBe(
      'Change policy NC-000123 from 24 Jun 2027?',
    );
    expect(button('Go back')).toBeDefined();
    http.expectNone(ENDORSE_URL);
  });

  it.each([
    [500, 'INTERNAL_ERROR', true],
    [503, 'SERVICE_UNAVAILABLE', true],
    [422, 'INSURED_VALUE_UNCHANGED', false],
  ])('S23_AC8_after_%i_to_the_change_opens_the_question_again_or_not', (status, code, again) => {
    const { fill, press, sent, button, page } = open();
    fill();
    press();
    sent().flush({ code }, { status, statusText: 'x' });
    page();

    expect(button('Confirm change') !== undefined).toBe(again);
    expect(page().querySelectorAll('[role=alert]')).toHaveLength(1);
    expect(page().textContent?.includes('The change may already be saved.')).toBe(again);
  });

  it('R03_AC1_asks_once_for_two_presses_before_the_page_is_drawn', () => {
    const { fill, previewed, sent, button, page } = open();
    fill();
    const reviewing = button('Review change') as HTMLButtonElement;
    reviewing.click();
    reviewing.click();
    previewed().flush(PREVIEW);
    page();
    const confirming = button('Confirm change') as HTMLButtonElement;
    confirming.click();
    confirming.click();

    expect(sent()).toBeDefined();
  });

  it('R03_AC6_shows_the_message_next_to_its_field_and_keeps_the_values', () => {
    const { fill, press, fail, text, field, values } = open();
    fill();
    press();
    fail(422, 'INSURED_VALUE_UNCHANGED', [{ field: 'insuredValue', code: 'INVALID_VALUE' }]);

    const message = 'The new insured value is the same as the current one.';
    expect(text('[role=alert]')).toBe(message);
    expect(text('#insuredValue-error')).toBe(message);
    expect(field('insuredValue').getAttribute('aria-invalid')).toBe('true');
    expect(values()).toEqual(['600,000.00', '2027-06-24', 'New stock']);
  });

  it.each([
    [412, 'POLICY_CHANGED'],
    [409, 'CONCURRENT_CHANGE'],
    [422, 'IDEMPOTENCY_KEY_REUSED'],
  ])('R03_AC4_after_%i_%s_reload_policy_keeps_the_values', (status, code) => {
    const { fill, press, button, click, http, latest, values, text, sent, page } = open();
    fill();
    press();
    const rejected = http.match(ENDORSE_URL)[0];
    rejected.flush({ code }, { status, statusText: 'x' });
    // After POLICY_CHANGED the page asks once by itself.
    http.match(URL);
    click('Reload policy');
    http.expectOne(URL).flush(ENDORSED, { headers: { ETag: '"7"' } });
    page();

    expect(latest()).toBe('Endorsement, 24 Jun 2027, -€376.96');
    expect(text('[role=alert]')).toBeUndefined();
    expect(button('Reload policy')).toBeUndefined();
    expect(values()).toEqual(['600,000.00', '2027-06-24', 'New stock']);
    press();
    const next = sent();
    expect(next.request.headers.get('If-Match')).toBe('"7"');
    expect(next.request.headers.get('Idempotency-Key')).not.toBe(
      rejected.request.headers.get('Idempotency-Key'),
    );
  });

  it('R03_AC4_keeps_the_button_when_the_policy_cannot_be_loaded_again', () => {
    const { fill, press, fail, button, click, http, text } = open();
    fill();
    press();
    fail(412, 'POLICY_CHANGED');
    // The page asks once by itself.
    http.expectOne(URL);
    click('Reload policy');
    http.expectOne(URL).flush({ code: 'SERVICE_UNAVAILABLE' }, { status: 503, statusText: 'x' });

    expect(text('[role=alert]')).toBe('The service is not available. Try again in a moment.');
    expect(button('Reload policy')).toBeDefined();
  });

  it.each([
    ['POLICY_CANCELLED', 'CANCELLED', 'This policy is cancelled.'],
    ['POLICY_EXPIRED', 'EXPIRED', 'This policy has expired.'],
  ])('R03_AC8_after_%s_loads_the_policy_again_and_keeps_the_message', (code, status, message) => {
    const { fill, press, fail, button, http, text } = open();
    fill();
    press();
    fail(422, code);
    http.expectOne(URL).flush({ ...ISSUED, status }, { headers: { ETag: '"0"' } });

    expect(text('[role=alert]')).toBe(message);
    expect(button('Review change')).toBeUndefined();
    expect(button('Reload policy')).toBeUndefined();
  });

  it('R03_AC4_works_with_an_answer_without_etag', () => {
    const { fill, press, sent } = open(ISSUED, null);
    fill();
    press();

    expect(sent().request.headers.get('If-Match')).toBe('');
  });

  const CANCEL_URL = `${URL}/cancellation`;
  const CANCEL_PREVIEW_URL = `${CANCEL_URL}/preview`;
  const CANCEL_PREVIEW = {
    effectiveDate: '2027-06-06',
    daysRemaining: 200,
    daysInTerm: 365,
    lastDayWithCover: '2027-06-05',
    refund: '-345.21',
    reversals: [{ effectiveDate: '2027-06-24', amount: '-376.96' }],
    total: '-722.17',
  };

  it('R04_AC1_sends_what_the_agent_typed_to_cancel_and_says_what_was_saved', async () => {
    const { http, fixture, page, type, click, text } = open(ENDORSED, '"1"');
    const typed = { effectiveDate: '2027-06-06', reason: 'Shop closed' };
    type('cancellationDate', typed.effectiveDate);
    type('cancellationReason', typed.reason);
    click('Review cancellation');

    const preview = http.expectOne(CANCEL_PREVIEW_URL);
    expect(preview.request.body).toEqual(typed);
    expect(preview.request.headers.get('If-Match')).toBe('"1"');
    preview.flush(CANCEL_PREVIEW);
    page();
    click('Confirm cancellation');

    const request = http.expectOne(CANCEL_URL);
    expect(request.request.method).toBe('POST');
    expect(request.request.body).toEqual(typed);
    expect(request.request.headers.get('If-Match')).toBe('"1"');
    expect(request.request.headers.get('Idempotency-Key')).toMatch(/^[0-9a-f-]{36}$/);
    request.flush(
      { ...ENDORSED, status: 'CANCELLED', cancelledFrom: '2027-06-06' },
      { headers: { ETag: '"2"' } },
    );
    page();
    await fixture.whenStable();

    expect(text('[role=status]')).toBe('Policy cancelled from 6 Jun 2027. Total refund: €722.17.');
  });

  it.each([
    ['Review change', 'Go back', PREVIEW_URL, PREVIEW],
    ['Review cancellation', 'Keep policy', CANCEL_PREVIEW_URL, CANCEL_PREVIEW],
  ])('S23_AC6_gives_the_focus_back_to_%s_after_%s', async (reviewing, closing, url, preview) => {
    const { http, fixture, page, button, click } = open();
    document.body.append(page());
    click(reviewing);
    http.expectOne(url).flush(preview);
    page();

    click(closing);
    page();
    await fixture.whenStable();

    expect(button(closing)).toBeUndefined();
    expect(document.activeElement).toBe(button(reviewing));
  });

  describe('an answer that does not come', () => {
    beforeEach(() => vi.useFakeTimers());
    afterEach(() => vi.useRealTimers());

    it('S23_AC8_after_10_seconds_without_an_answer_says_that_the_change_may_be_saved', () => {
      const { fill, press, sent, button, page, text } = open();
      fill();
      press();
      const request = sent();

      vi.advanceTimersByTime(9_999);
      page();
      expect(request.cancelled).toBe(false);
      expect(text('[role=alert]')).toBeUndefined();
      vi.advanceTimersByTime(1);

      expect(text('[role=alert]')).toBe('The service is not available. Try again in a moment.');
      expect(page().textContent).toContain('The change may already be saved.');
      expect(button('Confirm change')).toBeDefined();
      expect(request.cancelled).toBe(true);
    });
  });

  it('R03_AC1_forgets_a_request_of_a_policy_that_was_left', () => {
    const { fill, press, sent, http, page } = open();
    fill();
    press();
    const pending = sent();

    paramMap.next(convertToParamMap({ id: 'p2' }));
    page();

    expect(pending.cancelled).toBe(true);
    http.expectOne('/api/v1/policies/p2');
  });

  describe('another policy that opens before the page is drawn', () => {
    const OVER_AGAIN = 'the_policy_loaded_again_because_it_is_over';
    const NEXT_URL = '/api/v1/policies/p2';
    const NEXT = { ...ISSUED, id: 'p2', number: 'NC-000456', businessName: 'Harbour Books' };
    const OVER = { ...ISSUED, status: 'CANCELLED', cancelledFrom: '2026-12-23' };
    type Page = ReturnType<typeof open>;

    /** What the agent did with the first policy. Its result answers the request that still waits, if one does. */
    const before: [string, (page: Page) => (() => void) | undefined][] = [
      ['only_typed_values', () => undefined],
      [
        'a_preview',
        ({ review, previewed }) => {
          review();
          const waiting = previewed();
          return () => waiting.flush(PREVIEW);
        },
      ],
      [
        'an_open_question',
        ({ review, previewed, button }) => {
          review();
          previewed().flush(PREVIEW);
          expect(button('Confirm change')).toBeDefined();
          return undefined;
        },
      ],
      [
        'a_save',
        ({ press, sent }) => {
          press();
          const waiting = sent();
          return () => waiting.flush(ENDORSED, { headers: { ETag: '"1"' } });
        },
      ],
      [
        'a_save_that_is_rejected',
        ({ press, sent }) => {
          press();
          const waiting = sent();
          return () => waiting.flush({ code: 'POLICY_CHANGED' }, { status: 412, statusText: 'x' });
        },
      ],
      [
        'a_message',
        ({ press, save, text, fill }) => {
          press();
          save();
          fill();
          expect(text('.saved')).toBe('Endorsement saved. Premium to give back: €376.96.');
          return undefined;
        },
      ],
      [
        'an_error_in_the_question',
        ({ press, fail, button }) => {
          press();
          fail(503, 'SERVICE_UNAVAILABLE');
          expect(button('Confirm change')).toBeDefined();
          return undefined;
        },
      ],
      [
        'reload_policy',
        ({ press, fail, click, http }) => {
          press();
          fail(412, 'POLICY_CHANGED');
          http.expectOne(URL);
          click('Reload policy');
          const waiting = http.expectOne(URL);
          return () => waiting.flush(ENDORSED, { headers: { ETag: '"1"' } });
        },
      ],
      [
        OVER_AGAIN,
        ({ press, fail, http }) => {
          press();
          fail(422, 'POLICY_CANCELLED');
          const waiting = http.expectOne(URL);
          return () => waiting.flush(OVER, { headers: { ETag: '"1"' } });
        },
      ],
    ];

    const late = ['a_preview', 'a_save', 'a_save_that_is_rejected', 'reload_policy', OVER_AGAIN];
    const cases = before.flatMap(([name, act]) =>
      late.includes(name)
        ? [
            { title: `${name}_answered_before_it`, first: true, act },
            { title: `${name}_answered_after_it`, first: false, act },
          ]
        : [{ title: name, first: true, act }],
    );

    it.each(cases)('S42_AC3_gets_nothing_of_$title', ({ act, first }) => {
      const opened = open();
      const { http, fill, type, field, values, page, text, button, latest } = opened;
      fill();
      type('cancellationDate', '2027-09-14');
      type('cancellationReason', 'Shop closed');
      const answer = act(opened);
      expect(values()).toEqual(['600,000.00', '2027-06-24', 'New stock']);
      expect(field('cancellationReason').value).toBe('Shop closed');

      // From here nothing draws the page until both answers are there. A request that was given up gets none.
      const answerLate = () => {
        try {
          answer?.();
        } catch (error) {
          expect(String(error)).toContain('Cannot flush a cancelled request');
        }
      };
      paramMap.next(convertToParamMap({ id: 'p2' }));
      if (first) {
        answerLate();
      }
      http.expectOne(NEXT_URL).flush(NEXT, { headers: { ETag: '"5"' } });
      http.expectOne('/api/v1/reference-data').flush(REFERENCE);
      if (!first) {
        answerLate();
      }

      // A rejection with POLICY_CHANGED asks once for the policy before. Its answer is of no page any more.
      http.match(URL);
      expect(text('h1')).toBe('Policy NC-000456');
      expect(text('.subtitle')).toBe('Harbour Books, retail shop');
      expect(latest()).toBe('Issue, 23 Dec 2026, €630.00');
      // The status of the notice is always there, and empty.
      expect(
        page().querySelectorAll('[role=status]:not(app-updated-notice *), [role=alert]'),
      ).toHaveLength(0);
      expect(text('app-updated-notice')).toBe('');
      expect(button('Reload policy')).toBeUndefined();
      expect(button('Confirm change')).toBeUndefined();
      expect(values()).toEqual(['', '', '']);
      expect(field('cancellationDate').value).toBe('');
      expect(field('cancellationReason').value).toBe('');
      expect(button('Review change')?.disabled).toBe(false);

      // The first change is of the next policy, with its own ETag.
      fill();
      opened.review();
      const preview = http.expectOne(`${NEXT_URL}/endorsements/preview`);
      expect(preview.request.headers.get('If-Match')).toBe('"5"');
      preview.flush(PREVIEW);
      opened.confirm();
      const change = http.expectOne(`${NEXT_URL}/endorsements`);
      expect(change.request.headers.get('If-Match')).toBe('"5"');
      http.verify();
    });

    it('S42_AC3_uses_a_new_key_for_the_next_policy', () => {
      const { http, fill, press, sent, review, confirm } = open();
      fill();
      press();
      const first = sent();
      first.error(new ProgressEvent('error'));
      // The same key until the change is saved.
      confirm();
      const again = sent();
      const key = (request: typeof first) => request.request.headers.get('Idempotency-Key');
      expect(key(again)).toBe(key(first));

      paramMap.next(convertToParamMap({ id: 'p2' }));
      http.expectOne(NEXT_URL).flush(NEXT, { headers: { ETag: '"5"' } });
      http.expectOne('/api/v1/reference-data').flush(REFERENCE);
      fill();
      review();
      http.expectOne(`${NEXT_URL}/endorsements/preview`).flush(PREVIEW);
      confirm();
      const next = http.expectOne(`${NEXT_URL}/endorsements`);

      expect(key(next)).toMatch(/^[0-9a-f-]{36}$/);
      expect(key(next)).not.toBe(key(first));
    });
  });

  const CANCELLED = {
    ...ENDORSED,
    status: 'CANCELLED',
    cancelledFrom: '2027-06-06',
    versions: [POLICY.versions[0], { ...POLICY.versions[1], state: 'REVERSED' }],
  };

  it.each([
    ['CANCELLED', CANCELLED, ['Quote', 'Cancelled from']],
    ['ISSUED', ISSUED, ['Quote']],
  ])('R04_AC1_cancelled_from_for_%s', (_case, policy, lastTerms) => {
    const { page } = open(policy);
    const terms = Array.from(page().querySelectorAll('dt'), (term) => term.textContent?.trim());

    expect(terms.slice(terms.indexOf('Quote'))).toEqual(lastTerms);
    expect(page().textContent?.includes('Cancelled from')).toBe(lastTerms.length > 1);
  });

  it('R04_AC7_shows_no_value_of_a_reversed_version_in_the_summary', () => {
    const { page } = open(CANCELLED);
    // The summary only: the table of the versions keeps the values of a reversed one.
    const terms = page().querySelector('app-policy-details')?.textContent;

    expect(terms).toContain('Term end');
    expect(terms).not.toContain('€600,000.00');
    expect(terms).not.toContain('€1,386.00');
  });

  it('R04_AC3_shows_an_empty_form_to_cancel_with_the_limits_and_ids_of_its_own', () => {
    const { page, field, hint, button } = open();
    const ids = Array.from(page().querySelectorAll('[id]'), (element) => element.id);

    expect(button('Review cancellation')).toBeDefined();
    expect(field('cancellationDate').value).toBe('');
    expect(field('cancellationReason').value).toBe('');
    expect(hint('cancellationDate')).toBe(
      'First day without cover. From 23 Dec 2026 to 22 Dec 2027, today or later (Europe/Madrid)',
    );
    expect(new Set(ids).size).toBe(ids.length);
  });

  it.each([
    ['reason', 'Review change'],
    ['cancellationReason', 'Review cancellation'],
  ])('S16_AC6_describes_the_%s_with_the_hint_also_before_an_error', (id, send) => {
    const { field, hint, text, click, http } = open();
    const describedBy = () => field(id).getAttribute('aria-describedby')?.split(' ');
    const expected = 'Do not write personal or health data.';

    expect(describedBy()).toEqual([`${id}-hint`]);
    expect(hint(id)).toBe(expected);

    click(send);
    http
      .expectOne((request) => request.method === 'POST')
      .flush(
        { code: 'VALIDATION_FAILED', errors: [{ field: 'reason', code: 'REQUIRED' }], params: {} },
        { status: 400, statusText: 'x' },
      );

    expect(text(`#${id}-error`)).toBeDefined();
    expect(describedBy()).toEqual([`${id}-hint`, `${id}-error`]);
    expect(hint(id)).toBe(expected);
  });

  it.each([
    ['CANCELLED', false],
    ['EXPIRED', false],
    ['ACTIVE', true],
  ])('R04_AC4_offers_no_cancellation_but_for_an_active_policy_%s', (status, offered) => {
    const { button, field, headings } = open({ ...ISSUED, status });

    expect(headings()).toContain('Versions');
    expect(button('Review cancellation') !== undefined).toBe(offered);
    expect(field('cancellationDate') !== null).toBe(offered);
  });
});
