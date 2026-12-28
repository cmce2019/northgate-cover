import { provideHttpClient, withInterceptors } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { ActivatedRoute, convertToParamMap, provideRouter, Router } from '@angular/router';
import { BehaviorSubject } from 'rxjs';
import { apiErrorInterceptor } from '../../../core/errors/api-error';
import { QuotePage } from './quote-page';

const QUOTE = {
  id: 'q1',
  businessName: 'Corner Shop',
  businessType: 'RETAIL_SHOP',
  insuredValue: '300000.00',
  startDate: '2026-12-23',
  annualPremium: '630.00',
  validUntil: '2027-01-22',
  status: 'READY',
  createdAt: '2026-12-23T09:15:30Z',
  createdBy: { id: 'agent-a', name: 'Agent A' },
  reviewReasons: [],
  issueBy: '2026-12-23',
  canReview: false,
};

/** Everything is above the window, so whatever has to be in sight is scrolled to. Returns what was. */
function aboveTheWindow(): Element[] {
  const scrolled: Element[] = [];
  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockReturnValue({
    top: -100,
    bottom: -60,
    height: 40,
  } as DOMRect);
  // jsdom has no scrollIntoView.
  HTMLElement.prototype.scrollIntoView = function () {
    scrolled.push(this);
  };
  return scrolled;
}

function restoreTheWindow(): void {
  vi.restoreAllMocks();
  delete (HTMLElement.prototype as Partial<HTMLElement>).scrollIntoView;
}

describe('QuotePage', () => {
  const route = new BehaviorSubject(convertToParamMap({ id: 'q1' }));

  function render(quote: object = QUOTE) {
    route.next(convertToParamMap({ id: 'q1' }));
    TestBed.configureTestingModule({
      providers: [
        provideHttpClient(withInterceptors([apiErrorInterceptor])),
        provideHttpClientTesting(),
        provideRouter([]),
        { provide: ActivatedRoute, useValue: { paramMap: route } },
      ],
    });
    const http = TestBed.inject(HttpTestingController);
    const navigate = vi.spyOn(TestBed.inject(Router), 'navigate').mockResolvedValue(true);
    const fixture = TestBed.createComponent(QuotePage);
    const page = () => {
      fixture.detectChanges();
      return fixture.nativeElement as HTMLElement;
    };
    const load = (answer: object) => {
      fixture.detectChanges();
      http.expectOne('/api/v1/quotes/q1').flush(answer);
      http
        .match('/api/v1/reference-data')
        .filter((request) => !request.cancelled)
        .forEach((request) =>
          request.flush({ businessTypes: [{ code: 'RETAIL_SHOP', name: 'Retail shop' }] }),
        );
    };
    load(quote);
    const button = () =>
      Array.from(page().querySelectorAll('button')).find(
        (candidate) => candidate.textContent?.trim() === 'Issue policy',
      );
    const press = () => {
      button()?.click();
      return http.expectOne('/api/v1/policies');
    };
    const alert = () => page().querySelector('[role=alert]')?.textContent?.trim();
    const settled = async () => {
      page();
      await fixture.whenStable();
      page();
    };
    return { http, navigate, page, button, press, alert, load, settled };
  }

  it('R02_AC1_issues_the_quote_and_opens_the_policy', () => {
    const { press, navigate } = render();

    const request = press();
    expect(request.request.method).toBe('POST');
    expect(request.request.body).toEqual({ quoteId: 'q1' });
    expect(request.request.headers.get('Idempotency-Key')).toMatch(/^[0-9a-f-]{36}$/);
    request.flush({ id: 'p1' }, { status: 201, statusText: 'Created' });

    expect(navigate).toHaveBeenCalledWith(['/policies', 'p1']);
  });

  it('S22_AC3_puts_the_status_next_to_the_title_and_the_business_below_it', () => {
    const { page } = render();

    expect(page().querySelector('.title h1 + app-status-label')?.textContent?.trim()).toBe('Ready');
    expect(page().querySelector('.subtitle')?.textContent?.trim()).toBe('Corner Shop');
    const terms = Array.from(page().querySelectorAll('dt'), (term) => term.textContent?.trim());
    expect(terms).not.toContain('Status');
    expect(terms).not.toContain('Business name');
  });

  it('R02_AC3_offers_no_button_for_an_issued_quote_and_links_its_policy', () => {
    const { button, page } = render({
      ...QUOTE,
      status: 'ISSUED',
      policy: { id: 'p1', number: 'NC-000123' },
    });

    expect(button()).toBeUndefined();
    const link = page().querySelector('a[href="/policies/p1"]');
    expect(link?.textContent?.trim()).toBe('Open policy');
    expect(page().textContent?.replace(/\s+/g, ' ')).toContain(
      'Policy NC-000123 was issued from this quote.',
    );
  });

  it('S22_AC4_shows_the_premium_first_and_what_is_issued_in_the_panel', () => {
    const { page } = render();

    expect(page().querySelector('dt')?.textContent?.trim()).toBe('Annual premium');
    expect(Array.from(page().querySelectorAll('li'), (item) => item.textContent?.trim())).toEqual([
      expect.stringMatching(/^First day with cover\s*23 Dec 2026$/),
      expect.stringMatching(/^Annual premium\s*€630\.00$/),
    ]);
    expect(page().textContent).toContain(
      'After issue, you can only change the insured value or cancel the policy.',
    );
  });

  it('R02_AC4_disables_the_button_and_repeats_with_the_same_key', () => {
    const { press, button } = render();

    const first = press();
    expect(button()?.disabled).toBe(true);
    first.error(new ProgressEvent('error'));
    expect(button()?.disabled).toBe(false);

    expect(press().request.headers.get('Idempotency-Key')).toBe(
      first.request.headers.get('Idempotency-Key'),
    );
  });

  it('R02_AC4_gives_each_opened_quote_its_own_key', () => {
    const { press, http, load } = render();
    const first = press();
    first.error(new ProgressEvent('error'));

    route.next(convertToParamMap({ id: 'q2' }));
    route.next(convertToParamMap({ id: 'q1' }));
    http.expectOne('/api/v1/quotes/q2');
    load(QUOTE);

    expect(press().request.headers.get('Idempotency-Key')).not.toBe(
      first.request.headers.get('Idempotency-Key'),
    );
  });

  it.each([
    ['QUOTE_ALREADY_ISSUED', 409, 'This quote already has a policy.'],
    ['QUOTE_EXPIRED', 422, 'This quote has expired. Create a new quote.'],
    [
      'QUOTE_START_DATE_PASSED',
      422,
      'The start date of this quote has passed. Create a new quote.',
    ],
  ])('R02_AC3_loads_the_quote_again_after_%s_and_keeps_the_alert', (code, status, message) => {
    const { press, alert, load, button } = render();

    press().flush({ code }, { status, statusText: 'x' });
    load({ ...QUOTE, status: 'EXPIRED' });

    expect(alert()).toBe(message);
    expect(button()).toBeUndefined();
  });

  it('R02_AC5_keeps_the_quote_after_another_error', () => {
    const { press, alert, http, button } = render();

    press().flush({ code: 'QUOTE_REVIEW_PENDING' }, { status: 422, statusText: 'x' });

    expect(alert()).toBe('This quote is waiting for review by another agent.');
    expect(button()?.disabled).toBe(false);
    http.expectNone('/api/v1/quotes/q1');
  });

  it('R02_AC4_sends_one_request_for_two_instant_presses', () => {
    const { button, http } = render();

    const issue = button();
    issue?.click();
    issue?.click();

    expect(http.match('/api/v1/policies')).toHaveLength(1);
  });

  it('R02_AC4_drops_a_pending_issue_when_another_quote_is_opened', () => {
    const { press, http } = render();
    const pending = press();

    route.next(convertToParamMap({ id: 'q2' }));
    http.expectOne('/api/v1/quotes/q2');

    expect(pending.cancelled).toBe(true);
  });

  const PASSED = { ...QUOTE, status: 'START_DATE_PASSED', issueBy: undefined };
  const PASSED_TEXT = 'The start date 23 Dec 2026 has passed. Create a new quote.';
  const headings = (page: HTMLElement) =>
    Array.from(page.querySelectorAll('h2'), (heading) => heading.textContent?.trim());
  const lastValue = (page: HTMLElement) =>
    Array.from(page.querySelectorAll('.summary > div'), (value) => [
      value.querySelector('dt')?.textContent?.trim(),
      value.querySelector('dd')?.textContent?.trim(),
    ]).at(-1);

  it('S31_AC3_shows_the_last_day_to_issue_of_the_api_as_the_last_value', () => {
    const { page } = render({ ...QUOTE, issueBy: '2027-01-03' });

    expect(lastValue(page())).toEqual(['Issue by', '3 Jan 2027']);
  });

  it('S31_AC3_shows_no_last_day_for_a_quote_that_the_api_gives_none', () => {
    const { page } = render(PASSED);

    expect(lastValue(page())).toEqual(['Created by', 'Agent A']);
  });

  it('S31_AC2_says_once_that_the_start_date_has_passed_and_offers_nothing', () => {
    const { page, alert } = render(PASSED);

    expect(page().querySelector('.title app-status-label')?.textContent?.trim()).toBe(
      'Start date passed',
    );
    expect(headings(page())).toEqual(['Policy']);
    expect(page().querySelector('section.card p')?.textContent?.trim()).toBe(PASSED_TEXT);
    expect(page().querySelector('button')).toBeNull();
    expect(alert()).toBeUndefined();
  });

  it('S31_AC2_says_it_only_in_the_alert_after_an_issue_that_came_too_late', () => {
    const { press, alert, load, page } = render();

    press().flush(
      { code: 'QUOTE_START_DATE_PASSED', params: { startDate: '2026-12-23' } },
      { status: 422, statusText: 'x' },
    );
    load(PASSED);

    expect(alert()).toBe(PASSED_TEXT);
    expect(headings(page())).toEqual([]);
    expect(page().textContent?.split(PASSED_TEXT)).toHaveLength(2);
  });

  const PENDING = {
    ...QUOTE,
    status: 'PENDING_REVIEW',
    canReview: true,
    reviewReasons: [
      { code: 'HIGH_VALUE', threshold: '1234567.89' },
      { code: 'HIGH_RISK_BUSINESS', threshold: '345678.90' },
    ],
  };
  const REVIEW = {
    decision: 'APPROVED',
    comment: 'Seen on site',
    reviewedBy: { id: 'agent-c', name: 'Agent C' },
    reviewedAt: '2026-12-23T09:15:30Z',
  };
  const APPROVED = { ...PENDING, status: 'READY', canReview: false, review: REVIEW };
  const OWN_QUOTE = 'You created this quote, so another agent must review it.';

  it('S31_AC4_shows_why_in_place_of_the_form_when_this_agent_cannot_review', () => {
    // The API decides: the name of the creator says nothing.
    const { page } = render({ ...PENDING, canReview: false });

    const card = page().querySelector('section.card:has(#review-heading)');
    expect(card?.textContent).toContain(OWN_QUOTE);
    expect(card?.textContent).toContain(
      'Another agent must review this quote before a policy can be issued.',
    );
    expect(page().querySelector('textarea')).toBeNull();
    expect(page().querySelector('button')).toBeNull();
  });

  it('S31_AC4_does_not_say_it_to_an_agent_who_can_review', () => {
    const { page } = render(PENDING);

    expect(page().querySelector('textarea')).not.toBeNull();
    expect(page().textContent).not.toContain(OWN_QUOTE);
  });

  it('S31_AC2_keeps_the_review_and_no_policy_card_after_a_review_that_came_too_late', () => {
    const { send, alert, load, page } = waiting();

    send('Late').flush(
      { code: 'QUOTE_START_DATE_PASSED', params: { startDate: '2026-12-23' } },
      { status: 422, statusText: 'x' },
    );
    load({ ...PENDING, status: 'START_DATE_PASSED', canReview: false, issueBy: undefined });

    expect(alert()).toBe(PASSED_TEXT);
    expect(headings(page())).toEqual(['Review']);
    expect(page().querySelector('textarea')).toBeNull();
    expect(page().textContent).not.toContain(OWN_QUOTE);
  });

  function waiting() {
    const rendered = render(PENDING);
    const find = (text: string) =>
      Array.from(rendered.page().querySelectorAll('button')).find(
        (candidate) => candidate.textContent?.trim() === text,
      );
    const comment = () => rendered.page().querySelector('textarea') as HTMLTextAreaElement;
    const send = (text: string, button = 'Approve') => {
      comment().value = text;
      comment().dispatchEvent(new Event('input'));
      find(button)?.click();
      return rendered.http.expectOne('/api/v1/quotes/q1/review');
    };
    const terms = () =>
      Array.from(rendered.page().querySelectorAll('dt'), (term) => [
        term.textContent?.trim(),
        term.nextElementSibling?.textContent?.trim(),
      ]);
    return { ...rendered, find, comment, send, terms };
  }

  it('R07_AC2_shows_the_reasons_with_the_thresholds_of_the_quote_and_that_it_waits', () => {
    const { page, button } = waiting();

    expect(page().querySelector('h2')?.textContent).toBe('Review');
    expect(Array.from(page().querySelectorAll('li'), (item) => item.textContent?.trim())).toEqual([
      'Insured value above €1,234,567.89',
      'Retail shop with an insured value above €345,678.90',
    ]);
    expect(page().textContent).toContain(
      'Another agent must review this quote before a policy can be issued.',
    );
    expect(button()).toBeUndefined();
  });

  it('S22_AC4_has_the_reasons_the_comment_and_the_decision_in_one_card', () => {
    const { page } = waiting();

    const card = page().querySelector('section.card:has(#review-heading)');
    expect(card?.querySelector('textarea')).not.toBeNull();
    expect(card?.querySelectorAll('button')).toHaveLength(2);
    expect(card?.textContent).toContain('Why it needs a review');
    expect(card?.textContent).toContain(
      'Your decision is final. If you reject, the agent must create a new quote.',
    );
  });

  it('R07_AC2_shows_nothing_about_a_review_without_reasons', () => {
    const withReasons = render(PENDING).page();
    expect(withReasons.querySelector('#review-heading')).not.toBeNull();
    expect(withReasons.querySelector('textarea')).not.toBeNull();
    TestBed.resetTestingModule();

    const { page } = render();

    expect(page().querySelector('#review-heading')).toBeNull();
    expect(page().querySelector('textarea')).toBeNull();
  });

  it('R07_AC4_sends_the_decision_once_and_shows_the_answer', () => {
    const { send, find, terms, page, button } = waiting();

    const request = send('Seen on site', 'Approve');
    expect(request.request.method).toBe('POST');
    expect(request.request.body).toEqual({ decision: 'APPROVED', comment: 'Seen on site' });
    expect(find('Approve')?.disabled).toBe(true);
    expect(find('Reject')?.disabled).toBe(true);
    request.flush(APPROVED);

    expect(terms()).toEqual(
      expect.arrayContaining([
        ['Decision', 'Approved'],
        ['Reviewed by', 'Agent C'],
        ['Reviewed on', '23 Dec 2026, 09:15 UTC'],
        ['Comment', 'Seen on site'],
      ]),
    );
    expect(page().querySelector('textarea')).toBeNull();
    expect(button()).toBeDefined();
  });

  it('R07_AC4_keeps_the_comment_after_an_error_of_the_creator', () => {
    const { send, alert, comment, find } = waiting();

    send('Mine', 'Reject').flush({ code: 'REVIEWER_IS_CREATOR' }, { status: 422, statusText: 'x' });

    expect(alert()).toBe('Another agent must review a quote that you created.');
    expect(comment().value).toBe('Mine');
    expect(find('Reject')?.disabled).toBe(false);
  });

  it('R07_AC5_shows_a_wrong_comment_next_to_it', () => {
    const { send, comment, page } = waiting();

    send('').flush(
      { code: 'VALIDATION_FAILED', errors: [{ field: 'comment', code: 'REQUIRED' }] },
      { status: 400, statusText: 'x' },
    );
    page();

    expect(comment().getAttribute('aria-invalid')).toBe('true');
    expect(page().querySelector('#comment-error')?.textContent).toBe('This field is required.');
    expect(comment().getAttribute('aria-describedby')).toContain('comment-error');
  });

  it.each([
    ['QUOTE_ALREADY_REVIEWED', 409, 'This quote has already been reviewed.'],
    ['QUOTE_ALREADY_ISSUED', 409, 'This quote already has a policy.'],
    ['QUOTE_EXPIRED', 422, 'This quote has expired. Create a new quote.'],
    [
      'QUOTE_START_DATE_PASSED',
      422,
      'The start date of this quote has passed. Create a new quote.',
    ],
  ])('R07_AC5_loads_the_quote_again_after_%s', (code, status, message) => {
    const { send, alert, load, page } = waiting();

    send('Late').flush({ code }, { status, statusText: 'x' });
    load(APPROVED);

    expect(alert()).toBe(message);
    expect(page().querySelector('textarea')).toBeNull();
  });

  it('R07_AC4_drops_a_pending_review_when_another_quote_is_opened', () => {
    const { send, http } = waiting();
    const pending = send('Seen');

    route.next(convertToParamMap({ id: 'q2' }));
    http.expectOne('/api/v1/quotes/q2');

    expect(pending.cancelled).toBe(true);
  });

  it('S26_AC2_a_quote_that_exists_has_no_link_to_a_new_one', () => {
    const { page, http, load } = render();
    // An unknown quote has the link.
    route.next(convertToParamMap({ id: 'q2' }));
    page();
    http
      .expectOne('/api/v1/quotes/q2')
      .flush({ code: 'QUOTE_NOT_FOUND' }, { status: 404, statusText: 'x' });
    expect(page().querySelector('a[href="/quotes/new"]')).not.toBeNull();

    route.next(convertToParamMap({ id: 'q1' }));
    load(QUOTE);

    expect(page().querySelector('.subtitle')?.textContent?.trim()).toBe('Corner Shop');

    expect(page().querySelector('a[href="/quotes/new"]')).toBeNull();
  });

  it('S06_AC1_an_address_that_is_not_an_id_is_an_unknown_quote', () => {
    route.next(convertToParamMap({ id: 'abc' }));
    TestBed.configureTestingModule({
      providers: [
        provideHttpClient(withInterceptors([apiErrorInterceptor])),
        provideHttpClientTesting(),
        provideRouter([]),
        { provide: ActivatedRoute, useValue: { paramMap: route } },
      ],
    });
    const fixture = TestBed.createComponent(QuotePage);
    fixture.detectChanges();

    TestBed.inject(HttpTestingController)
      .expectOne('/api/v1/quotes/abc')
      .flush({ code: 'VALIDATION_FAILED' }, { status: 400, statusText: 'x' });
    fixture.detectChanges();

    const page = fixture.nativeElement as HTMLElement;
    expect(page.querySelector('[role=alert]')?.textContent?.trim()).toBe(
      'This quote does not exist.',
    );
    expect(page.querySelector('button')).toBeNull();
    // S26_AC2: here the link is the way out.
    expect(page.querySelector('a[href="/quotes/new"]')?.textContent?.trim()).toBe('New quote');
  });

  describe('in sight', () => {
    let scrolled: Element[];
    beforeEach(() => (scrolled = aboveTheWindow()));
    afterEach(() => restoreTheWindow());

    const alertsIn = () => scrolled.filter((element) => element.matches('[role=alert]'));
    const unavailable = [
      { code: 'SERVICE_UNAVAILABLE' },
      { status: 503, statusText: 'x' },
    ] as const;

    it('S29_AC1_brings_the_alert_of_a_rejected_issue_into_sight_each_time', async () => {
      const { press, settled, page } = render();

      press().flush(...unavailable);
      await settled();
      const first = page().querySelector('[role=alert]') as Element;
      expect(scrolled).toEqual([first]);
      expect(document.activeElement).not.toBe(first);

      press().flush(...unavailable);
      await settled();
      expect(scrolled).toEqual([first, page().querySelector('[role=alert]')]);
    });

    it('S29_AC1_brings_the_alert_of_a_rejected_review_into_sight', async () => {
      const { send, settled, page } = waiting();

      send('Mine').flush({ code: 'REVIEWER_IS_CREATOR' }, { status: 422, statusText: 'x' });
      await settled();

      expect(scrolled).toEqual([page().querySelector('[role=alert]')]);
    });

    it('S29_AC1_brings_the_alert_into_sight_only_once_the_quote_is_loaded_again', async () => {
      const { press, load, settled, page } = render();

      press().flush({ code: 'QUOTE_EXPIRED' }, { status: 422, statusText: 'x' });
      await settled();
      expect(scrolled).toEqual([]);

      load({ ...QUOTE, status: 'EXPIRED' });
      await settled();
      expect(scrolled).toEqual([page().querySelector('[role=alert]')]);
    });

    it('S29_AC3_leaves_the_alert_where_it_is_with_a_wrong_comment', async () => {
      const { send, settled, comment } = waiting();

      send('').flush(
        { code: 'VALIDATION_FAILED', errors: [{ field: 'comment', code: 'REQUIRED' }] },
        { status: 400, statusText: 'x' },
      );
      await settled();

      expect(alertsIn()).toEqual([]);
      expect(scrolled).toEqual([comment().closest('.field')]);
    });

    it('S29_AC1_gives_the_review_the_focus_in_place_after_a_decision', async () => {
      const { send, settled, page } = waiting();
      const focus = vi.spyOn(HTMLElement.prototype, 'focus');

      send('Seen').flush(APPROVED);
      await settled();

      expect(focus.mock.calls).toEqual([[{ preventScroll: true }]]);
      expect(scrolled).toEqual([page().querySelector('#review-heading')]);
    });
  });
});
