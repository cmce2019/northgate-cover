import { provideHttpClient, withInterceptors } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { ActivatedRoute, convertToParamMap, provideRouter } from '@angular/router';
import { BehaviorSubject } from 'rxjs';
import { apiErrorInterceptor } from '../../../../../src/frontend/src/app/core/errors/api-error';
import { PolicyPage } from '../../../../../src/frontend/src/app/features/policies/details/policy-page';
import {
  alert as alertOf,
  alerts,
  button as buttonOf,
  field,
  fill as fillIn,
  messages,
  press as pressOn,
  rows,
  text,
} from '../../../testing/page';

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
  reversals: [],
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
const SAVED = 'Endorsement saved. Premium to give back: €376.96.';
const UNSURE = 'The change may already be saved.';

describe('PolicyPage', () => {
  const paramMap = new BehaviorSubject(convertToParamMap({ id: 'p1' }));

  function open(policy: object = ISSUED, etag = '"0"') {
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
    page();
    http.expectOne(URL).flush(policy, { headers: { ETag: etag } });
    http.expectOne('/api/v1/reference-data').flush(REFERENCE);
    const type = (label: string, value: string) => fillIn(page(), label, value);
    const typed = (label: string) => field(page(), label)?.value;
    const button = (name: string) => buttonOf(page(), name);
    const click = (name: string) => pressOn(page(), name);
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
      type('New insured value', '600000.00');
      type('Effective date', '2027-06-24');
      type('Reason', 'New stock');
    };
    const sent = () => http.expectOne(ENDORSE_URL);
    const save = () => sent().flush(ENDORSED, { headers: { ETag: '"1"' } });
    const fail = (status: number, code: string) =>
      sent().flush({ code, errors: [], params: {} }, { status, statusText: 'x' });
    const alert = () => alertOf(page());
    const latest = () => rows(page(), 'Premium movements').at(-1);
    const values = () => ['New insured value', 'Effective date', 'Reason'].map(typed);
    return {
      http,
      page,
      type,
      typed,
      button,
      press,
      review,
      previewed,
      confirm,
      fill,
      sent,
      save,
      fail,
      alert,
      latest,
      values,
      click,
    };
  }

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
    expect(alerts(page())).toHaveLength(1);
    expect(text(page()).includes(UNSURE)).toBe(again);
  });

  it.each([
    [412, 'POLICY_CHANGED'],
    [409, 'CONCURRENT_CHANGE'],
    [422, 'IDEMPOTENCY_KEY_REUSED'],
  ])('R03_AC4_after_%i_%s_reload_policy_keeps_the_values', (status, code) => {
    const { fill, press, button, click, http, latest, values, alert, sent } = open();
    fill();
    press();
    const rejected = http.match(ENDORSE_URL)[0];
    rejected.flush({ code }, { status, statusText: 'x' });
    // After POLICY_CHANGED the page asks once by itself.
    http.match(URL);
    click('Reload policy');
    http.expectOne(URL).flush(ENDORSED, { headers: { ETag: '"7"' } });

    expect(latest()).toContain('Endorsement 24 Jun 2027 -€376.96');
    expect(alert()).toBeUndefined();
    expect(button('Reload policy')).toBeUndefined();
    expect(values()).toEqual(['600,000.00', '2027-06-24', 'New stock']);
    press();
    const next = sent();
    expect(next.request.headers.get('If-Match')).toBe('"7"');
    expect(next.request.headers.get('Idempotency-Key')).not.toBe(
      rejected.request.headers.get('Idempotency-Key'),
    );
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
        ({ press, save, page, fill }) => {
          press();
          save();
          fill();
          expect(messages(page())).toEqual([SAVED]);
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
      const { http, fill, type, typed, values, page, button, latest } = opened;
      fill();
      type('Cancellation date', '2027-09-14');
      type('Cancellation reason', 'Shop closed');
      const answer = act(opened);
      expect(values()).toEqual(['600,000.00', '2027-06-24', 'New stock']);
      expect(typed('Cancellation reason')).toBe('Shop closed');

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
      expect(text(page())).toContain('Policy NC-000456 Active Harbour Books, retail shop');
      expect(latest()).toContain('Issue 23 Dec 2026 €630.00');
      expect([messages(page()), alerts(page())]).toEqual([[], []]);
      expect(button('Reload policy')).toBeUndefined();
      expect(button('Confirm change')).toBeUndefined();
      expect(values()).toEqual(['', '', '']);
      expect(typed('Cancellation date')).toBe('');
      expect(typed('Cancellation reason')).toBe('');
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
  });
});
