import { provideHttpClient, withInterceptors } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { ActivatedRoute, convertToParamMap, provideRouter } from '@angular/router';
import { of } from 'rxjs';
import { apiErrorInterceptor } from '../../../../../src/frontend/src/app/core/errors/api-error';
import { QuotePage } from '../../../../../src/frontend/src/app/features/quotes/details/quote-page';
import {
  alert as alertOf,
  button as buttonOf,
  buttons,
  press as pressOn,
  text,
} from '../../../testing/page';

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

describe('QuotePage', () => {
  function render(quote: object = QUOTE) {
    TestBed.configureTestingModule({
      providers: [
        provideHttpClient(withInterceptors([apiErrorInterceptor])),
        provideHttpClientTesting(),
        provideRouter([]),
        { provide: ActivatedRoute, useValue: { paramMap: of(convertToParamMap({ id: 'q1' })) } },
      ],
    });
    const http = TestBed.inject(HttpTestingController);
    const fixture = TestBed.createComponent(QuotePage);
    const page = () => {
      fixture.detectChanges();
      return fixture.nativeElement as HTMLElement;
    };
    page();
    http.expectOne('/api/v1/quotes/q1').flush(quote);
    http
      .expectOne('/api/v1/reference-data')
      .flush({ businessTypes: [{ code: 'RETAIL_SHOP', name: 'Retail shop' }] });
    const button = () => buttonOf(page(), 'Issue policy');
    const press = () => {
      pressOn(page(), 'Issue policy');
      return http.expectOne('/api/v1/policies');
    };
    const alert = () => alertOf(page());
    return { http, page, button, press, alert };
  }

  const PASSED = { ...QUOTE, status: 'START_DATE_PASSED', issueBy: undefined };
  const PASSED_TEXT = 'The start date 23 Dec 2026 has passed. Create a new quote.';
  /** How often the page says it. */
  const times = (page: HTMLElement, words: string) => text(page).split(words).length - 1;

  it('S31_AC2_S31_AC3_says_once_that_the_start_date_has_passed_and_offers_nothing', () => {
    const { page, alert } = render(PASSED);

    expect(text(page())).toContain('Quote Start date passed Corner Shop');
    expect(times(page(), PASSED_TEXT)).toBe(1);
    expect(text(page())).not.toContain('Issue by');
    expect(buttons(page())).toEqual([]);
    expect(alert()).toBeUndefined();
  });

  it('S29_AC1_says_why_the_policy_was_not_issued_and_shows_the_quote_of_now', async () => {
    const { http, press, alert, button } = render();

    press().flush(
      { code: 'QUOTE_EXPIRED', params: { validUntil: '2027-01-22' } },
      { status: 422, statusText: 'x' },
    );
    http.expectOne('/api/v1/quotes/q1').flush({ ...QUOTE, status: 'EXPIRED', issueBy: undefined });

    expect(alert()).toContain('22 Jan 2027');
    expect(button()).toBeUndefined();
  });
});
