import { provideHttpClient, withInterceptors } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { provideRouter, Router } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';
import { apiErrorInterceptor } from '../../../../../src/frontend/src/app/core/errors/api-error';
import { PolicySearchPage } from '../../../../../src/frontend/src/app/features/policies/list/policy-search-page';
import {
  field,
  fill,
  link,
  messages,
  orderOf,
  press,
  pressHeader,
  text,
} from '../../../testing/page';

const SEARCH = 'Policy number or business name';

describe('PolicySearchPage', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => {
    // The grid leaves timers behind, which must not run with the real clock in a later test.
    vi.runAllTimers();
    vi.useRealTimers();
  });

  /** Waits this long, with the clock of the test. */
  const wait = (milliseconds = 0) => vi.advanceTimersByTimeAsync(milliseconds);

  async function open(url: string) {
    TestBed.configureTestingModule({
      providers: [
        provideHttpClient(withInterceptors([apiErrorInterceptor])),
        provideHttpClientTesting(),
        provideRouter([{ path: 'policies', component: PolicySearchPage }]),
      ],
    });
    const harness = await RouterTestingHarness.create(url);
    const router = TestBed.inject(Router);
    const page = () => {
      harness.detectChanges();
      return harness.routeNativeElement as HTMLElement;
    };
    const type = (words: string) => fill(page(), SEARCH, words);
    const typed = () => field(page(), SEARCH)?.value;
    const go = async (next: string) => {
      await router.navigateByUrl(next);
      await wait();
    };
    page();
    return { router, typed, type, go, page };
  }

  it('R06_AC5_the_text_goes_to_the_address_300_ms_after_the_last_key_without_outer_spaces', async () => {
    const { router, type, typed, page } = await open('/policies');

    type('cor');
    await wait(299);
    type(' corner ');
    await wait(299);
    expect(router.url).toBe('/policies');
    await wait(1);
    page();

    expect(router.url).toBe('/policies?q=corner');
    expect(typed()).toBe(' corner ');
  });

  const RESULT = {
    items: [
      {
        id: 'p1',
        number: 'NC-000123',
        businessName: 'Corner Shop',
        businessType: 'RETAIL_SHOP',
        status: 'ACTIVE',
        termStart: '2026-12-23',
        termEnd: '2027-12-22',
      },
      {
        id: 'p2',
        number: 'NC-000456',
        businessName: 'Harbour Books',
        businessType: 'RETAIL_SHOP',
        status: 'EXPIRED',
        termStart: '2025-03-01',
        termEnd: '2026-02-28',
      },
    ],
    page: 1,
    totalItems: 45,
    totalPages: 3,
  };

  const answerReferences = (http: HttpTestingController) =>
    http
      .match('/api/v1/reference-data')
      .filter((request) => !request.cancelled)
      .forEach((request) =>
        request.flush({ businessTypes: [{ code: 'RETAIL_SHOP', name: 'Retail shop' }] }),
      );

  it('R06_AC5_a_slow_older_answer_never_replaces_a_newer_one', async () => {
    const { go, page } = await open('/policies?q=corner');
    const http = TestBed.inject(HttpTestingController);
    const search = (q: string) =>
      http.expectOne(({ url, params }) => url === '/api/v1/policies' && params.get('q') === q);
    const older = search('corner');
    await go('/policies?q=harbour');
    expect(messages(page())).toEqual(['Loading…']);

    search('harbour').flush({ ...RESULT, page: 0, totalItems: 2, totalPages: 1 });
    answerReferences(http);
    expect(text(page())).toContain('Page 1 of 1');
    // It arrives only if nobody has cancelled it.
    if (!older.cancelled) {
      older.flush(RESULT);
    }

    expect(text(page())).toContain('Page 1 of 1');
    expect(messages(page())).toEqual([]);
    expect(older.cancelled).toBe(true);
  });

  /** Opens the page and answers its requests. */
  async function found(url: string, result: object = RESULT) {
    const opened = await open(url);
    const http = TestBed.inject(HttpTestingController);
    const answer = async () => {
      http
        .match((request) => request.url === '/api/v1/policies')
        .filter((request) => !request.cancelled)
        .forEach((request) => request.flush(result));
      answerReferences(http);
      await wait();
    };
    await answer();
    return { ...opened, answer };
  }

  it('R06_AC6_says_that_no_policies_were_found_with_a_way_to_the_first_page', async () => {
    const none = { items: [], page: 2, totalItems: 3, totalPages: 1 };

    const { page } = await found('/policies?page=2', none);

    expect(text(page())).toContain('No policies found.');
    const first = link(page(), 'First page');
    expect(`${first?.pathname}${first?.search}`).toBe('/policies');
  });

  it('S19_AC3_a_click_on_a_header_sorts_from_the_first_page_and_the_next_page_keeps_the_order', async () => {
    const { router, page, answer } = await found('/policies?status=ACTIVE&page=1');

    pressHeader(page(), 'Term end');
    await wait(100);
    expect(router.url).toBe('/policies?status=ACTIVE&sort=TERM_END&direction=ASC');
    await answer();
    await wait(100);
    expect(orderOf(page(), 'Term end')).toBe('ascending');

    press(page(), 'Next');
    await wait();
    await answer();
    await wait(100);

    expect(router.url).toBe('/policies?status=ACTIVE&sort=TERM_END&direction=ASC&page=2');
    expect(orderOf(page(), 'Term end')).toBe('ascending');
  });
});
