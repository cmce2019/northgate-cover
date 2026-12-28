import { provideHttpClient, withInterceptors } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { ActivatedRoute, convertToParamMap, provideRouter } from '@angular/router';
import { BehaviorSubject } from 'rxjs';
import { apiErrorInterceptor } from '../../../../../src/frontend/src/app/core/errors/api-error';
import { aboveTheWindow, restoreTheWindow } from '../../../../../src/frontend/src/app/shared/in-sight';
import { PolicyPage } from '../../../../../src/frontend/src/app/features/policies/details/policy-page';

/* A policy that another agent changes while it is open (S11). */

const NOTICE = 'This policy was updated. Reload to see the changes.';
const CHANGED = 'The policy has changed since you opened it. Reload it and try again.';
const URL = '/api/v1/policies/p1';
const PREVIEW_URL = `${URL}/endorsements/preview`;
const ENDORSE_URL = `${URL}/endorsements`;
const CANCEL_PREVIEW_URL = `${URL}/cancellation/preview`;

const version = (number: number, insuredValue: string, state: string) => ({
  number,
  insuredValue,
  annualPremium: '630.00',
  effectiveFrom: '2026-12-23',
  state,
});
const movement = (id: string) => ({
  id,
  type: 'ISSUE',
  effectiveDate: '2026-12-23',
  amount: '630.00',
  reason: 'New stock',
  recordedBy: { id: 'agent-b', name: 'Agent B' },
  recordedAt: '2026-12-23T09:15:30.123456Z',
});
const POLICY = {
  id: 'p1',
  number: 'NC-000123',
  quoteId: 'q1',
  businessName: 'Corner Shop',
  businessType: 'RETAIL_SHOP',
  status: 'ACTIVE',
  termStart: '2026-12-23',
  termEnd: '2027-12-22',
  premiumInForce: '630.00',
  versions: [version(1, '300000.00', 'IN_FORCE')],
  movements: [movement('m1')],
};
/** Its newest version is scheduled, not in force. */
const ENDORSED = {
  ...POLICY,
  versions: [...POLICY.versions, version(2, '600000.00', 'SCHEDULED')],
  movements: [movement('m1'), movement('m2')],
};
const ENDORSED_AGAIN = {
  ...ENDORSED,
  versions: [...ENDORSED.versions, version(3, '700000.00', 'SCHEDULED')],
};
const REFERENCE = {
  businessTypes: [{ code: 'RETAIL_SHOP', name: 'Retail shop' }],
  minInsuredValue: '10000.00',
  maxInsuredValue: '2000000.00',
  businessTimeZone: 'Europe/Madrid',
};
const PREVIEW = {
  effectiveDate: '2027-06-24',
  daysRemaining: 182,
  daysInTerm: 365,
  before: { insuredValue: '300000.00', annualPremium: '630.00' },
  after: { insuredValue: '400000.00', annualPremium: '840.00' },
  amount: '104.71',
};

const ID = convertToParamMap({ id: 'p1' });

function setVisibility(state: DocumentVisibilityState): void {
  Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => state });
  document.dispatchEvent(new Event('visibilitychange'));
}

describe('PolicyPage when another agent changes the policy', () => {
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
  beforeEach(() => vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'performance'] }));
  afterEach(() => {
    vi.runAllTimers();
    vi.useRealTimers();
    delete (document as { visibilityState?: unknown }).visibilityState;
    document.body.replaceChildren();
    restoreTheWindow();
  });

  function open(policy: object = POLICY) {
    const paramMap = new BehaviorSubject(ID);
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
    document.body.append(fixture.nativeElement);
    const page = () => {
      fixture.detectChanges();
      return fixture.nativeElement as HTMLElement;
    };
    page();
    http.expectOne(URL).flush(policy, { headers: { ETag: '"0"' } });
    http.expectOne('/api/v1/reference-data').flush(REFERENCE);
    page();

    const field = (id: string) => page().querySelector(`#${id}`) as HTMLInputElement;
    const type = (id: string, value: string) => {
      field(id).value = value;
      field(id).dispatchEvent(new Event('input'));
    };
    const fill = () => {
      type('insuredValue', '400000.00');
      type('effectiveDate', '2027-06-24');
      type('reason', 'Less stock');
      type('cancellationDate', '2027-09-14');
      type('cancellationReason', 'Shop closed');
    };
    const values = () =>
      ['insuredValue', 'effectiveDate', 'reason', 'cancellationDate', 'cancellationReason'].map(
        (id) => field(id).value,
      );
    const buttons = (text: string) =>
      Array.from(page().querySelectorAll('button')).filter((b) => b.textContent?.trim() === text);
    const click = (text: string) => {
      (buttons(text)[0] as HTMLButtonElement).click();
      page();
    };
    const comeBack = () => {
      setVisibility('hidden');
      setVisibility('visible');
    };
    /** The requests for the policy that wait for an answer. */
    const loads = (id = 'p1') =>
      http.match((r) => r.method === 'GET' && r.url === `/api/v1/policies/${id}`);
    const answer = (body: object, etag: string) => {
      http.expectOne(URL).flush(body, { headers: { ETag: etag } });
      page();
    };
    const fail = (url: string, status: number, code: string) => {
      const request = http.expectOne(url);
      if (status === 0) {
        request.error(new ProgressEvent('error'));
      } else {
        request.flush({ code, errors: [], params: {} }, { status, statusText: 'x' });
      }
      page();
    };
    /** Comes back when the page may ask again, to a policy that has this version. */
    const comeBackTo = (body: object, etag: string) => {
      vi.advanceTimersByTime(10_000);
      comeBack();
      answer(body, etag);
    };
    const notice = () =>
      Array.from(page().querySelectorAll('[role=status]')).filter(
        (status) => status.textContent?.trim() === NOTICE,
      ).length;
    const alert = () => page().querySelector('[role=alert]')?.textContent?.trim();
    const lines = (form: 'endorse' | 'cancel') =>
      Array.from(page().querySelectorAll(`app-${form}-form span, app-${form}-form p`))
        .map((element) => String(element.textContent).trim())
        .filter((text) => text.startsWith('Current value:'));
    const forms = () => page().querySelectorAll('app-endorse-form, app-cancel-form').length;
    const insured = () => page().querySelector('app-policy-details .insured')?.textContent?.trim();
    const review = () => click('Review change');
    /** A review that the API answers with this error. */
    const reject = (status: number, code: string) => {
      review();
      fail(PREVIEW_URL, status, code);
    };
    const toQuestion = () => {
      review();
      http.expectOne(PREVIEW_URL).flush(PREVIEW);
      page();
    };
    const save = (body: object = ENDORSED, etag = '"1"') => {
      toQuestion();
      click('Confirm change');
      http.expectOne(ENDORSE_URL).flush(body, { headers: { ETag: etag } });
      page();
    };
    return {
      http,
      fixture,
      paramMap,
      page,
      field,
      fill,
      values,
      buttons,
      click,
      comeBack,
      comeBackTo,
      loads,
      answer,
      fail,
      notice,
      alert,
      lines,
      forms,
      insured,
      review,
      reject,
      toQuestion,
      save,
    };
  }

  describe('coming back to the tab', () => {
    it('S11_AC1_shows_nothing_without_a_change_and_the_notice_with_a_button_after_one', () => {
      const { comeBackTo, notice, buttons, insured } = open();

      comeBackTo(POLICY, '"0"');
      expect(notice()).toBe(0);
      expect(buttons('Reload policy')).toHaveLength(0);
      comeBackTo(ENDORSED, '"1"');

      expect(notice()).toBe(1);
      expect(buttons('Reload policy')).toHaveLength(1);
      expect(insured()).toBe('Insured value €300,000.00');
    });

    it('S11_AC1_asks_only_when_the_tab_becomes_visible', () => {
      const { loads } = open();

      setVisibility('hidden');
      expect(loads()).toHaveLength(0);
      setVisibility('visible');

      expect(loads()).toHaveLength(1);
    });

    it('S11_AC1_asks_at_most_once_in_10_seconds', () => {
      const { comeBack, loads } = open();
      comeBack();
      expect(loads()).toHaveLength(1);

      vi.advanceTimersByTime(9_999);
      comeBack();
      expect(loads()).toHaveLength(0);
      vi.advanceTimersByTime(1);
      comeBack();

      expect(loads()).toHaveLength(1);
    });

    it('S11_AC1_does_not_ask_while_a_change_is_previewed_asked_about_or_saved', () => {
      const { fill, review, click, comeBack, loads, http, page } = open();
      fill();
      review();
      const asked = http.expectOne(PREVIEW_URL);
      comeBack();
      expect(loads()).toHaveLength(0);

      asked.flush(PREVIEW);
      page();
      comeBack();
      expect(loads()).toHaveLength(0);
      click('Confirm change');
      comeBack();
      expect(loads()).toHaveLength(0);
      http.expectOne(ENDORSE_URL).flush(ENDORSED, { headers: { ETag: '"1"' } });
      comeBack();

      expect(loads()).toHaveLength(1);
    });

    it('S11_AC1_does_not_ask_while_Reload_policy_is_offered', () => {
      const { fill, reject, click, comeBack, loads, answer } = open();
      fill();
      reject(409, 'CONCURRENT_CHANGE');
      comeBack();
      expect(loads()).toHaveLength(0);

      click('Reload policy');
      answer(ENDORSED, '"1"');
      comeBack();

      expect(loads()).toHaveLength(1);
    });

    it('S11_AC1_does_not_ask_while_the_notice_is_there', () => {
      const { comeBackTo, comeBack, loads } = open();
      comeBackTo(ENDORSED, '"1"');

      vi.advanceTimersByTime(10_000);
      comeBack();

      expect(loads()).toHaveLength(0);
    });

    it('S11_AC1_drops_an_answer_that_comes_after_the_next_press', () => {
      const { fill, comeBack, comeBackTo, loads, toQuestion, click, notice } = open();
      fill();
      comeBack();
      const [late] = loads();
      toQuestion();
      click('Go back');

      expect(late.cancelled).toBe(true);
      expect(notice()).toBe(0);
      comeBackTo(ENDORSED, '"1"');

      expect(notice()).toBe(1);
    });

    it('S11_AC1_says_nothing_about_the_policy_that_was_open_before', () => {
      const { comeBack, loads, paramMap, page, notice, http } = open();
      comeBack();
      const [late] = loads();
      paramMap.next(convertToParamMap({ id: 'p2' }));
      page();
      http.expectOne('/api/v1/policies/p2').flush({ ...POLICY, id: 'p2' });
      page();

      expect(late.cancelled).toBe(true);
      expect(notice()).toBe(0);
    });

    it('S11_AC1_stops_asking_when_the_page_is_left', () => {
      const { comeBack, loads, fixture } = open();
      comeBack();
      expect(loads()).toHaveLength(1);
      // Whatever still listens asks first whether the tab is visible.
      const read = vi.fn(() => 'visible');
      Object.defineProperty(document, 'visibilityState', { configurable: true, get: read });
      document.dispatchEvent(new Event('visibilitychange'));
      expect(read).toHaveBeenCalled();
      read.mockClear();

      fixture.destroy();
      vi.advanceTimersByTime(10_000);
      document.dispatchEvent(new Event('visibilitychange'));

      expect(read).not.toHaveBeenCalled();
      expect(loads()).toHaveLength(0);
    });
  });

  describe('the notice goes away or stays', () => {
    it('S11_AC1_stays_with_a_question_and_another_error_and_goes_with_a_saved_change', () => {
      const { fill, comeBackTo, toQuestion, click, reject, save, notice } = open();
      fill();
      comeBackTo(ENDORSED, '"1"');
      reject(503, 'SERVICE_UNAVAILABLE');
      toQuestion();
      click('Go back');
      expect(notice()).toBe(1);

      save();

      expect(notice()).toBe(0);
    });

    it('S11_AC1_goes_away_with_an_error_that_offers_the_same_button', () => {
      const { fill, comeBackTo, reject, notice, buttons } = open();
      fill();
      comeBackTo(ENDORSED, '"1"');

      reject(409, 'CONCURRENT_CHANGE');

      expect(notice()).toBe(0);
      expect(buttons('Reload policy')).toHaveLength(1);
    });

    it('S11_AC1_goes_away_with_another_policy', () => {
      const { comeBackTo, notice, paramMap, page, http } = open();
      comeBackTo(ENDORSED, '"1"');
      expect(notice()).toBe(1);

      paramMap.next(convertToParamMap({ id: 'p2' }));
      page();
      http.expectOne('/api/v1/policies/p2').flush({ ...POLICY, id: 'p2' });

      expect(notice()).toBe(0);
    });

    it('S11_AC1_goes_away_when_a_cancelled_policy_is_loaded_after_a_rejection', () => {
      const { fill, comeBackTo, reject, answer, notice } = open();
      fill();
      comeBackTo(ENDORSED, '"1"');

      reject(409, 'POLICY_CANCELLED');
      answer({ ...ENDORSED, status: 'CANCELLED' }, '"2"');

      expect(notice()).toBe(0);
    });

    it('S11_AC2_keeps_what_was_typed_and_takes_no_focus_when_it_appears', () => {
      const { fill, field, comeBackTo, values, notice } = open();
      fill();
      field('effectiveDate').focus();
      const typed = values();

      comeBackTo(ENDORSED, '"1"');

      expect(notice()).toBe(1);
      expect(values()).toEqual(typed);
      expect(document.activeElement).toBe(field('effectiveDate'));
    });

    it('S11_AC1_Reload_policy_of_the_notice_shows_the_new_policy_and_keeps_what_was_typed', () => {
      const { fill, comeBackTo, click, answer, values, notice, insured, buttons } = open();
      fill();
      const typed = values();
      comeBackTo(ENDORSED, '"1"');

      click('Reload policy');
      answer({ ...ENDORSED, versions: [version(2, '600000.00', 'IN_FORCE')] }, '"1"');

      expect(insured()).toBe('Insured value €600,000.00');
      expect(notice()).toBe(0);
      expect(buttons('Reload policy')).toHaveLength(0);
      expect(values()).toEqual(typed);
    });

    /** What a browser does with a mouse press: Chromium and Firefox give the button the focus. */
    const press = (button: HTMLElement) => {
      button.focus();
      button.click();
    };

    it('S11_AC2_after_a_mouse_press_on_Reload_policy_the_agent_is_back_in_the_field', async () => {
      const { fill, field, comeBackTo, buttons, answer, fixture } = open();
      fill();
      field('reason').focus();
      comeBackTo(ENDORSED, '"1"');

      press(buttons('Reload policy')[0]);
      answer(ENDORSED, '"1"');
      await vi.advanceTimersByTimeAsync(0);
      await fixture.whenStable();

      expect(document.activeElement).toBe(field('reason'));
    });

    it('S11_AC2_gives_no_focus_after_a_mouse_press_that_gives_the_button_none', async () => {
      const { fill, field, comeBackTo, buttons, answer, fixture } = open();
      const loaded = async (etag: string) => {
        answer(ENDORSED, etag);
        await vi.advanceTimersByTimeAsync(0);
        await fixture.whenStable();
      };
      fill();
      field('reason').focus();
      comeBackTo(ENDORSED, '"1"');
      press(buttons('Reload policy')[0]);
      await loaded('"1"');
      expect(document.activeElement).toBe(field('reason'));
      comeBackTo(ENDORSED, '"2"');

      // WebKit: the press takes the focus from the field and gives it to nothing.
      field('reason').blur();
      (buttons('Reload policy')[0] as HTMLButtonElement).click();
      await loaded('"2"');

      expect(buttons('Reload policy')).toHaveLength(0);
      expect(document.activeElement).toBe(document.body);
    });

    it('S11_AC1_stays_and_says_why_when_its_Reload_policy_fails', () => {
      const { comeBackTo, click, fail, notice, buttons, alert } = open();
      comeBackTo(ENDORSED, '"1"');

      click('Reload policy');
      fail(URL, 503, 'SERVICE_UNAVAILABLE');

      expect(alert()).toBe('The service is not available. Try again in a moment.');
      expect(notice()).toBe(1);
      expect(buttons('Reload policy')).toHaveLength(1);
    });

    it('S11_AC4_disables_its_button_while_a_change_is_saved', () => {
      const { fill, comeBackTo, toQuestion, click, buttons } = open();
      fill();
      comeBackTo(ENDORSED, '"1"');
      expect((buttons('Reload policy')[0] as HTMLButtonElement).disabled).toBe(false);

      toQuestion();
      click('Confirm change');

      expect((buttons('Reload policy')[0] as HTMLButtonElement).disabled).toBe(true);
    });

    it('S11_AC4_sends_nothing_again_and_then_uses_the_new_version_and_a_new_key', () => {
      const { fill, comeBackTo, toQuestion, click, answer, http, page } = open();
      fill();
      toQuestion();
      click('Confirm change');
      const first = http.expectOne(ENDORSE_URL);
      first.flush({ code: 'SERVICE_UNAVAILABLE' }, { status: 503, statusText: 'x' });
      page();
      click('Go back');
      comeBackTo(ENDORSED, '"7"');
      click('Reload policy');
      answer(ENDORSED, '"7"');
      http.expectNone(PREVIEW_URL);
      http.expectNone(ENDORSE_URL);

      toQuestion();
      http.expectNone(ENDORSE_URL);
      click('Confirm change');
      const second = http.expectOne(ENDORSE_URL);

      expect(second.request.headers.get('If-Match')).toBe('"7"');
      expect(second.request.body).toEqual(first.request.body);
      expect(second.request.headers.get('Idempotency-Key')).not.toBe(
        first.request.headers.get('Idempotency-Key'),
      );
    });
  });

  describe('after POLICY_CHANGED', () => {
    it.each([
      ['endorse', 'cancel', 'Review change', PREVIEW_URL],
      ['cancel', 'endorse', 'Review cancellation', CANCEL_PREVIEW_URL],
    ] as const)(
      'S11_AC3_shows_the_newest_insured_value_only_in_the_form_that_was_rejected_%s',
      (own, other, button, url) => {
        const { fill, values, click, fail, answer, lines, alert, insured, buttons } = open();
        fill();
        const typed = values();

        click(button);
        fail(url, 412, 'POLICY_CHANGED');
        expect(lines(own)).toEqual([]);
        answer(ENDORSED, '"1"');

        expect(lines(own)).toEqual(['Current value: 600,000.00']);
        expect(lines(other)).toEqual([]);
        expect(values()).toEqual(typed);
        expect(alert()).toBe(CHANGED);
        expect(buttons('Reload policy')).toHaveLength(1);
        expect(insured()).toBe('Insured value €300,000.00');
      },
    );

    it('S11_AC3_shows_it_also_after_a_confirmed_change_and_joins_it_to_the_field', () => {
      const { fill, toQuestion, click, fail, answer, lines, field, page } = open();
      fill();
      const describedBy = () => String(field('insuredValue').getAttribute('aria-describedby'));
      expect(describedBy()).toBe('insuredValue-hint');
      toQuestion();
      click('Confirm change');
      fail(ENDORSE_URL, 412, 'POLICY_CHANGED');
      answer(ENDORSED, '"1"');

      expect(lines('endorse')).toEqual(['Current value: 600,000.00']);
      const described = describedBy()
        .split(' ')
        .map((id) =>
          (page().querySelector(`#${id}`) as HTMLElement).innerHTML.replace(/\s+/g, ' ').trim(),
        );
      expect(described).toEqual([
        'From 10,000.00 to 2,000,000.00 euros',
        'Current value: 600,000.00',
      ]);
    });

    it('S11_AC3_shows_nothing_more_when_the_policy_cannot_be_loaded', () => {
      const { fill, reject, fail, loads, lines, alert } = open();
      fill();
      reject(412, 'POLICY_CHANGED');

      fail(URL, 503, 'SERVICE_UNAVAILABLE');

      expect(alert()).toBe(CHANGED);
      expect(lines('endorse')).toEqual([]);
      expect(loads()).toHaveLength(0);
    });

    it('S11_AC3_removes_the_old_line_when_a_later_rejection_cannot_load_the_value', () => {
      const { fill, reject, fail, answer, lines } = open();
      fill();
      reject(412, 'POLICY_CHANGED');
      answer(ENDORSED, '"1"');

      reject(412, 'POLICY_CHANGED');
      fail(URL, 503, 'SERVICE_UNAVAILABLE');

      expect(lines('endorse')).toEqual([]);
    });

    it('S11_AC3_keeps_the_line_with_the_value_of_Reload_policy_until_a_change_is_saved', () => {
      const { fill, reject, answer, click, toQuestion, save, lines } = open();
      fill();
      reject(412, 'POLICY_CHANGED');
      answer(ENDORSED, '"1"');

      click('Reload policy');
      answer(ENDORSED_AGAIN, '"2"');
      expect(lines('endorse')).toEqual(['Current value: 700,000.00']);
      toQuestion();
      click('Go back');
      expect(lines('endorse')).toEqual(['Current value: 700,000.00']);
      // The answer has one movement more than the page.
      save({ ...ENDORSED_AGAIN, movements: [...ENDORSED.movements, movement('m3')] }, '"3"');

      expect(lines('endorse')).toEqual([]);
    });

    it('S11_AC3_drops_a_value_that_comes_after_Reload_policy', () => {
      const { fill, reject, click, loads, lines, page } = open();
      fill();
      reject(412, 'POLICY_CHANGED');
      const [late] = loads();

      click('Reload policy');
      loads()[0].flush(ENDORSED_AGAIN, { headers: { ETag: '"2"' } });
      page();

      expect(late.cancelled).toBe(true);
      expect(lines('endorse')).toEqual([]);
    });

    it.each(['CONCURRENT_CHANGE', 'IDEMPOTENCY_KEY_REUSED'])(
      'S11_AC3_does_not_ask_for_the_value_after_%s',
      (code) => {
        const { fill, reject, loads } = open();
        fill();
        reject(412, 'POLICY_CHANGED');
        expect(loads()).toHaveLength(1);

        reject(409, code);

        expect(loads()).toHaveLength(0);
      },
    );
  });

  describe('a policy that is over', () => {
    it('S11_AC5_keeps_the_message_and_the_notice_when_the_cancelled_policy_cannot_be_loaded', () => {
      const { fill, comeBackTo, reject, fail, alert, notice, forms } = open();
      fill();
      comeBackTo(ENDORSED, '"1"');
      reject(409, 'POLICY_CANCELLED');

      fail(URL, 503, 'SERVICE_UNAVAILABLE');

      expect(alert()).toBe('This policy is cancelled.');
      expect(notice()).toBe(1);
      expect(forms()).toBe(2);
    });

    it('S11_AC5_removes_the_value_of_now_when_the_policy_is_over_and_cannot_be_loaded', () => {
      const { fill, reject, answer, fail, lines } = open();
      fill();
      reject(412, 'POLICY_CHANGED');
      answer(ENDORSED, '"1"');
      expect(lines('endorse')).toHaveLength(1);

      reject(409, 'POLICY_CANCELLED');
      fail(URL, 503, 'SERVICE_UNAVAILABLE');

      expect(lines('endorse')).toEqual([]);
    });

    const OVER = [
      ['CANCELLED', 'This policy is cancelled.'],
      ['EXPIRED', 'This policy has expired.'],
    ];

    it.each(OVER)(
      'S11_AC5_closes_the_forms_and_says_so_after_a_rejection_of_a_%s_policy',
      (status, text) => {
        const { fill, reject, answer, forms, alert, buttons } = open();
        fill();
        reject(412, 'POLICY_CHANGED');
        expect(forms()).toBe(2);

        answer({ ...ENDORSED, status }, '"2"');

        expect(forms()).toBe(0);
        expect(alert()).toBe(text);
        expect(buttons('Reload policy')).toHaveLength(0);
      },
    );

    it.each(OVER)(
      'S11_AC5_closes_the_forms_and_says_so_with_Reload_policy_of_a_%s_policy',
      async (status, text) => {
        const { comeBackTo, click, answer, forms, alert, buttons, notice, fixture } = open();
        const scrolled = aboveTheWindow();
        comeBackTo({ ...ENDORSED, status }, '"2"');
        expect(forms()).toBe(2);
        expect(alert()).toBeUndefined();

        click('Reload policy');
        answer({ ...ENDORSED, status }, '"2"');
        await vi.advanceTimersByTimeAsync(0);
        await fixture.whenStable();

        expect(forms()).toBe(0);
        expect(alert()).toBe(text);
        expect(buttons('Reload policy')).toHaveLength(0);
        expect(notice()).toBe(0);
        expect(scrolled.map((element) => element.getAttribute('role'))).toContain('alert');
      },
    );

    it('S11_AC5_gives_no_focus_back_after_Reload_policy_of_the_notice_so_the_message_stays_in_sight', async () => {
      const { comeBackTo, buttons, answer, alert, page, fixture } = open();
      const scrolled = aboveTheWindow();
      comeBackTo({ ...ENDORSED, status: 'CANCELLED' }, '"2"');
      // It stays in the page when the forms are gone.
      const link = page().querySelector('a.back') as HTMLElement;
      link.focus();
      const button = buttons('Reload policy')[0] as HTMLButtonElement;

      button.focus();
      button.click();
      answer({ ...ENDORSED, status: 'CANCELLED' }, '"2"');
      await vi.advanceTimersByTimeAsync(0);
      await fixture.whenStable();

      expect(alert()).toBe('This policy is cancelled.');
      expect(link.isConnected).toBe(true);
      expect(document.activeElement).toBe(document.body);
      expect(scrolled.at(-1)?.getAttribute('role')).toBe('alert');
    });

    it.each([
      [503, 'SERVICE_UNAVAILABLE'],
      [401, 'UNAUTHENTICATED'],
      [0, ''],
    ])('S11_AC5_shows_no_error_when_the_check_fails_with_%i', (status, code) => {
      const { fill, values, comeBack, comeBackTo, fail, alert, notice, forms } = open();
      fill();
      const typed = values();
      comeBack();

      fail(URL, status, code);

      expect(alert()).toBeUndefined();
      expect(notice()).toBe(0);
      expect(forms()).toBe(2);
      expect(values()).toEqual(typed);
      comeBackTo(ENDORSED, '"1"');
      expect(notice()).toBe(1);
    });
  });

  it('S11_AC2_brings_the_alert_out_from_behind_the_notice', async () => {
    const { comeBackTo, click, fail, fixture } = open();
    const scrolled: Element[] = [];
    // Everything is whole in the window, and the notice is above the lower edge of the alert.
    vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (
      this: HTMLElement,
    ) {
      const top = this.matches('app-updated-notice') ? 300 : 280;
      return { top, bottom: top + 40, height: 40 } as DOMRect;
    });
    HTMLElement.prototype.scrollIntoView = function () {
      scrolled.push(this);
    };
    comeBackTo(ENDORSED, '"1"');

    click('Reload policy');
    fail(URL, 503, 'SERVICE_UNAVAILABLE');
    await fixture.whenStable();

    expect(scrolled.map((element) => element.getAttribute('role'))).toContain('alert');
  });
});
