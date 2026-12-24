import { provideHttpClient, withInterceptors } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { ActivatedRoute, convertToParamMap, provideRouter } from '@angular/router';
import { of } from 'rxjs';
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
    { number: 1, insuredValue: '300000.00', annualPremium: '630.00' },
    { number: 2, insuredValue: '600000.00', annualPremium: '1386.00' },
  ],
  movements: [],
};

describe('PolicyPage', () => {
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
        .forEach((request) =>
          request.flush({ businessTypes: [{ code: 'RETAIL_SHOP', name: 'Retail shop' }] }),
        );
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

  it('R02_AC1_shows_the_policy_with_the_amounts_of_its_newest_version', () => {
    const { answer, details, page } = render();

    answer(POLICY);

    expect(page().querySelector('h1')?.textContent?.trim()).toBe('Policy NC-000123');
    expect(details()).toEqual({
      'Business name': 'Corner Shop',
      'Business type': 'Retail shop',
      Status: 'Active',
      'Term start': '23 Dec 2026',
      'Term end': '22 Dec 2027',
      'Insured value': '€600,000.00',
      'Annual premium': '€1,386.00',
      Quote: 'Open quote',
    });
    expect(page().querySelector('a[href="/quotes/q1"]')).not.toBeNull();
  });

  it('R02_AC1_offers_a_new_quote_and_no_retry_for_an_unknown_policy', () => {
    const { answer, page, retry } = render();

    answer({ code: 'POLICY_NOT_FOUND' }, 404);

    expect(page().querySelector('[role=alert]')?.textContent?.trim()).toBe(
      'This policy does not exist.',
    );
    expect(retry()).toBeUndefined();
    expect(page().querySelector('a[href="/quotes/new"]')?.textContent?.trim()).toBe('New quote');
  });

  it('R02_AC1_asks_again_after_a_failure', () => {
    const { answer, retry, details } = render();
    answer({ code: 'SERVICE_UNAVAILABLE' }, 503);

    retry()?.click();
    answer(POLICY);

    expect(details()['Status']).toBe('Active');
  });
});
