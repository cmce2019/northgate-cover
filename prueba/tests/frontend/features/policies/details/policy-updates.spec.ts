import { provideHttpClient, withInterceptors } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { ActivatedRoute, convertToParamMap, provideRouter } from '@angular/router';
import { of } from 'rxjs';
import { apiErrorInterceptor } from '../../../../../src/frontend/src/app/core/errors/api-error';
import { PolicyPage } from '../../../../../src/frontend/src/app/features/policies/details/policy-page';
import {
  alert as alertOf,
  button as buttonOf,
  buttons as buttonsOf,
  field,
  fill as fillIn,
  messages,
  press,
  text,
} from '../../../testing/page';

/* A policy that another agent changes while it is open (S11). */

const NOTICE = 'This policy was updated. Reload to see the changes.';
const CHANGED = 'The policy has changed since you opened it. Reload it and try again.';
const URL = '/api/v1/policies/p1';
const PREVIEW_URL = `${URL}/endorsements/preview`;
const CANCEL_PREVIEW_URL = `${URL}/cancellation/preview`;

const version = (number: number, insuredValue: string, state: string, from = '2026-12-23') => ({
  number,
  insuredValue,
  annualPremium: '630.00',
  effectiveFrom: from,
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
  versions: [...POLICY.versions, version(2, '600000.00', 'SCHEDULED', '2027-06-24')],
  movements: [movement('m1'), movement('m2')],
};
const REFERENCE = {
  businessTypes: [{ code: 'RETAIL_SHOP', name: 'Retail shop' }],
  minInsuredValue: '10000.00',
  maxInsuredValue: '2000000.00',
  businessTimeZone: 'Europe/Madrid',
};

const TYPED = {
  'New insured value': '400,000.00',
  'Effective date': '2027-06-24',
  Reason: 'Less stock',
  'Cancellation date': '2027-09-14',
  'Cancellation reason': 'Shop closed',
};
const BOTH_FORMS = ['Review change', 'Review cancellation'];

function setVisibility(state: DocumentVisibilityState): void {
  Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => state });
  document.dispatchEvent(new Event('visibilitychange'));
}

describe('PolicyPage when another agent changes the policy', () => {
  beforeEach(() => vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'performance'] }));
  afterEach(() => {
    vi.runAllTimers();
    vi.useRealTimers();
    delete (document as { visibilityState?: unknown }).visibilityState;
  });

  function open() {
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
    page();
    http.expectOne(URL).flush(POLICY, { headers: { ETag: '"0"' } });
    http.expectOne('/api/v1/reference-data').flush(REFERENCE);
    page();

    const fill = () => {
      for (const [label, value] of Object.entries(TYPED)) {
        fillIn(page(), label, value);
      }
    };
    const values = () =>
      Object.fromEntries(Object.keys(TYPED).map((label) => [label, field(page(), label)?.value]));
    const button = (name: string) => buttonOf(page(), name);
    /** The buttons that load the policy again: of the notice or of an error. */
    const reloads = () => buttonsOf(page()).filter((name) => name === 'Reload policy').length;
    const click = (name: string) => {
      press(page(), name);
      page();
    };
    const answer = (body: object, etag: string) => {
      http.expectOne(URL).flush(body, { headers: { ETag: etag } });
      page();
    };
    const fail = (url: string, status: number, code: string) => {
      http.expectOne(url).flush({ code, errors: [], params: {} }, { status, statusText: 'x' });
      page();
    };
    /** Comes back when the page may ask again, to a policy that has this version. */
    const comeBackTo = (body: object, etag: string) => {
      vi.advanceTimersByTime(10_000);
      setVisibility('hidden');
      setVisibility('visible');
      answer(body, etag);
    };
    const notice = () => messages(page()).filter((message) => message === NOTICE).length;
    const alert = () => alertOf(page());
    /** The insured value of now, as the form with this button says it. */
    const valueOfNow = (reviewing: string) =>
      /Latest insured value: \S+ from \d+ \w+ \d+/.exec(text(button(reviewing)?.form))?.[0];
    const forms = () => BOTH_FORMS.filter((name) => button(name));
    /** The insured value in force. The ones of scheduled versions come after it. */
    const insured = () => /Insured value €\S+/.exec(text(page()))?.[0];
    /** A review that the API answers with this error. */
    const reject = (status: number, code: string) => {
      click('Review change');
      fail(PREVIEW_URL, status, code);
    };
    return {
      fill,
      values,
      reloads,
      click,
      comeBackTo,
      answer,
      fail,
      notice,
      alert,
      valueOfNow,
      forms,
      insured,
      reject,
    };
  }

  describe('coming back to the tab', () => {
    it('S11_AC1_shows_nothing_without_a_change_and_the_notice_with_a_button_after_one', () => {
      const { comeBackTo, notice, reloads, insured } = open();

      comeBackTo(POLICY, '"0"');
      expect(notice()).toBe(0);
      expect(reloads()).toBe(0);
      comeBackTo(ENDORSED, '"1"');

      expect(notice()).toBe(1);
      expect(reloads()).toBe(1);
      expect(insured()).toBe('Insured value €300,000.00');
    });
  });

  describe('the notice goes away or stays', () => {
    it('S11_AC1_Reload_policy_of_the_notice_shows_the_new_policy_and_keeps_what_was_typed', () => {
      const { fill, comeBackTo, click, answer, values, notice, insured, reloads } = open();
      fill();
      comeBackTo(ENDORSED, '"1"');

      click('Reload policy');
      answer({ ...ENDORSED, versions: [version(2, '600000.00', 'IN_FORCE')] }, '"1"');

      expect(insured()).toBe('Insured value €600,000.00');
      expect(notice()).toBe(0);
      expect(reloads()).toBe(0);
      expect(values()).toEqual(TYPED);
    });
  });

  describe('after POLICY_CHANGED', () => {
    it.each([
      ['Review change', 'Review cancellation', PREVIEW_URL],
      ['Review cancellation', 'Review change', CANCEL_PREVIEW_URL],
    ] as const)(
      'S11_AC3_shows_the_newest_insured_value_only_in_the_form_that_was_rejected_%s',
      (own, other, url) => {
        const { fill, values, click, fail, answer, valueOfNow, alert, insured, reloads } = open();
        fill();

        click(own);
        fail(url, 412, 'POLICY_CHANGED');
        expect(valueOfNow(own)).toBeUndefined();
        answer(ENDORSED, '"1"');

        expect(valueOfNow(own)).toBe('Latest insured value: 600,000.00, from 24 Jun 2027');
        expect(valueOfNow(other)).toBeUndefined();
        expect(values()).toEqual(TYPED);
        expect(alert()).toBe(CHANGED);
        expect(reloads()).toBe(1);
        expect(insured()).toBe('Insured value €300,000.00');
      },
    );
  });

  describe('a policy that is over', () => {
    const OVER = [
      ['CANCELLED', 'This policy is cancelled.'],
      ['EXPIRED', 'This policy has expired.'],
    ];

    it.each(OVER)(
      'S11_AC5_closes_the_forms_and_says_so_after_a_rejection_of_a_%s_policy',
      (status, message) => {
        const { fill, reject, answer, forms, alert, reloads } = open();
        fill();
        reject(412, 'POLICY_CHANGED');
        expect(forms()).toEqual(BOTH_FORMS);

        answer({ ...ENDORSED, status }, '"2"');

        expect(forms()).toEqual([]);
        expect(alert()).toBe(message);
        expect(reloads()).toBe(0);
      },
    );
  });
});
