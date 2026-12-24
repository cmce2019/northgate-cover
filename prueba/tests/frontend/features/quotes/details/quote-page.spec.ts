import { provideHttpClient, withInterceptors } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { ActivatedRoute, convertToParamMap, provideRouter, Router } from '@angular/router';
import { BehaviorSubject } from 'rxjs';
import { apiErrorInterceptor } from '../../../../../src/frontend/src/app/core/errors/api-error';
import { QuotePage } from '../../../../../src/frontend/src/app/features/quotes/details/quote-page';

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
};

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
        .forEach((request) => request.flush({ businessTypes: [] }));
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
    return { http, navigate, page, button, press, alert, load };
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

  it('R02_AC3_offers_no_button_for_an_issued_quote_and_links_its_policy', () => {
    const { button, page } = render({
      ...QUOTE,
      status: 'ISSUED',
      policy: { id: 'p1', number: 'NC-000123' },
    });

    expect(button()).toBeUndefined();
    const link = page().querySelector('a[href="/policies/p1"]');
    expect(link?.textContent?.trim()).toBe('NC-000123');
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
  ])('R02_AC3_loads_the_quote_again_after_%s_and_keeps_the_alert', (code, status, message) => {
    const { press, alert, load, button } = render();

    press().flush({ code }, { status, statusText: 'x' });
    load({ ...QUOTE, status: 'EXPIRED' });

    expect(alert()).toBe(message);
    expect(button()).toBeUndefined();
  });

  it('R02_AC5_keeps_the_quote_after_another_error', () => {
    const { press, alert, http, button } = render();

    press().flush({ code: 'QUOTE_START_DATE_PASSED' }, { status: 422, statusText: 'x' });

    expect(alert()).toBe('The start date of this quote has passed. Create a new quote.');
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
});
