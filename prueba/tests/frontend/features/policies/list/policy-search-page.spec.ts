import { Location } from '@angular/common';
import { provideHttpClient, withInterceptors } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { Component } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideRouter, Router } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';
import { apiErrorInterceptor } from '../../../../../src/frontend/src/app/core/errors/api-error';
import { PolicySearchPage } from '../../../../../src/frontend/src/app/features/policies/list/policy-search-page';

@Component({ template: 'Elsewhere' })
class Elsewhere {}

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
        provideRouter([
          { path: 'policies', component: PolicySearchPage },
          {
            path: 'quotes',
            component: Elsewhere,
            // It loads for longer than the pause of the typing, and the search page lives on until then.
            resolve: { slow: () => new Promise((done) => setTimeout(done, 500)) },
          },
        ]),
      ],
    });
    const harness = await RouterTestingHarness.create(url);
    const router = TestBed.inject(Router);
    // The harness starts no navigation of its own, so nobody listens to the back button yet.
    router.setUpLocationChangeListener();
    const location = TestBed.inject(Location);
    const http = TestBed.inject(HttpTestingController);
    const page = () => {
      harness.detectChanges();
      return harness.routeNativeElement as HTMLElement;
    };
    const field = () => page().querySelector('input') as HTMLInputElement;
    const type = (text: string) => {
      field().value = text;
      field().dispatchEvent(new Event('input'));
    };
    const choose = (status: string) => {
      const list = page().querySelector('select') as HTMLSelectElement;
      list.value = status;
      list.dispatchEvent(new Event('change'));
    };
    const go = async (next: string) => {
      await router.navigateByUrl(next);
      await wait();
    };
    const back = async () => {
      location.back();
      await wait();
    };
    /** The newest request of the search, among those nobody has seen. */
    const asked = () => {
      const requests = http.match((request) => request.url === '/api/v1/policies');
      return requests.at(-1)?.request.params.toString();
    };
    page();
    return { router, field, type, choose, go, back, asked, page };
  }

  // How the button looks is in the browser test `interface/new-quote-link.spec.ts`.
  it('S26_AC1_new_quote_leads_to_the_form_of_a_new_quote', async () => {
    const { page } = await open('/policies');

    const link = page().querySelector('.page-head a');
    expect(link?.textContent?.trim()).toBe('New quote');
    expect(link?.getAttribute('href')).toBe('/quotes/new');
  });

  it('R06_AC5_the_text_goes_to_the_address_300_ms_after_the_last_key_without_outer_spaces', async () => {
    const { router, type, field, page } = await open('/policies');

    type('cor');
    await wait(299);
    type(' corner ');
    await wait(299);
    expect(router.url).toBe('/policies');
    await wait(1);
    page();

    expect(router.url).toBe('/policies?q=corner');
    expect(field().value).toBe(' corner ');
  });

  it('R06_AC5_going_back_to_the_same_text_keeps_what_was_typed', async () => {
    const { router, type, field, go, back } = await open('/policies?q=corner');
    await go('/policies?q=corner&status=ACTIVE');

    type('corner shop');
    await back();
    expect(router.url).toBe('/policies?q=corner');
    expect(field().value).toBe('corner shop');
    await wait(300);

    expect(router.url).toBe('/policies?q=corner%20shop');
    expect(field().value).toBe('corner shop');
  });

  it('R06_AC5_another_text_in_the_address_replaces_the_field_and_drops_the_late_one', async () => {
    const { router, type, field, go, back, page } = await open('/policies?q=corner');
    await go('/policies?q=harbour');

    type('harbour office');
    await back();
    await wait(1000);
    page();

    expect(router.url).toBe('/policies?q=corner');
    expect(field().value).toBe('corner');
  });

  it('R06_AC5_a_text_typed_before_leaving_does_not_bring_the_agent_back', async () => {
    const { router, type } = await open('/policies');

    type('corner');
    const leaving = router.navigateByUrl('/quotes');
    await wait(1000);
    await leaving;

    expect(router.url).toBe('/quotes');
  });

  it('R06_AC5_a_status_chosen_while_typing_keeps_the_text_and_starts_at_the_first_page', async () => {
    const { router, type, choose, field, asked } = await open('/policies?q=corner&page=2');
    expect(asked()).toBe('q=corner&page=2');

    type('corner shop');
    choose('EXPIRED');
    await wait();
    expect(router.url).toBe('/policies?q=corner&status=EXPIRED');
    await wait(300);

    expect(router.url).toBe('/policies?q=corner%20shop&status=EXPIRED');
    expect(field().value).toBe('corner shop');
    expect(asked()).toBe('q=corner%20shop&status=EXPIRED');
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

  /** Opens the page and answers its requests. */
  async function found(url: string, result: object = RESULT, status = 200) {
    const opened = await open(url);
    const http = TestBed.inject(HttpTestingController);
    const answer = async (body: object = result, code = 200) => {
      http
        .match((request) => request.url === '/api/v1/policies')
        .filter((request) => !request.cancelled)
        .forEach((request) => request.flush(body, { status: code, statusText: 'x' }));
      http
        .match('/api/v1/reference-data')
        .filter((request) => !request.cancelled)
        .forEach((request) =>
          request.flush({ businessTypes: [{ code: 'RETAIL_SHOP', name: 'Retail shop' }] }),
        );
      await wait();
    };
    await answer(result, status);
    const button = (text: string) =>
      Array.from(opened.page().querySelectorAll('button')).find(
        (candidate) => candidate.textContent?.trim() === text,
      );
    return { ...opened, http, answer, button };
  }

  it('R06_AC1_shows_each_policy_with_its_term_and_a_link_to_its_page', async () => {
    const { page } = await found('/policies');
    const cells = () =>
      Array.from(page().querySelectorAll('[role=gridcell]'), (cell) => cell.textContent?.trim());

    await vi.waitFor(() => expect(cells()).toContain('22 Dec 2027'));

    expect(cells()).toEqual([
      'NC-000123',
      'Corner Shop',
      'Retail shop',
      'Active',
      '23 Dec 2026',
      '22 Dec 2027',
      'NC-000456',
      'Harbour Books',
      'Retail shop',
      'Expired',
      '1 Mar 2025',
      '28 Feb 2026',
    ]);
    const links = Array.from(page().querySelectorAll('[role=gridcell] a'), (link) =>
      link.getAttribute('href'),
    );
    expect(links).toEqual(['/policies/p1', '/policies/p2']);
  });

  it.each([
    ['Next', '/policies?page=2', 'page=2'],
    ['Previous', '/policies', ''],
  ])('R06_AC3_%s_leads_to_%s', async (name, address, params) => {
    const { router, button, asked } = await found('/policies?page=1');

    button(name)?.click();
    await wait();

    expect(router.url).toBe(address);
    expect(asked()).toBe(params);
  });

  it('R06_AC6_try_again_asks_again_and_shows_the_answer', async () => {
    const { button, answer, page } = await found('/policies', { code: 'SERVICE_UNAVAILABLE' }, 503);

    button('Try again')?.click();
    await answer(RESULT);

    expect(page().textContent).toContain('Page 2 of 3');
    expect(button('Try again')).toBeUndefined();
  });

  it('R06_AC6_says_that_no_policies_were_found_with_a_way_to_the_first_page', async () => {
    const none = { items: [], page: 2, totalItems: 3, totalPages: 1 };

    const { page } = await found('/policies?page=2', none);

    expect(page().textContent).toContain('No policies found.');
    const first = Array.from(page().querySelectorAll('a')).find(
      (link) => link.textContent?.trim() === 'First page',
    );
    expect(first?.getAttribute('href')).toBe('/policies');
  });

  const header = (page: HTMLElement, name: string) =>
    Array.from(page.querySelectorAll<HTMLElement>('[role=columnheader]')).find(
      (candidate) => candidate.querySelector('.ag-header-cell-text')?.textContent?.trim() === name,
    ) as HTMLElement;
  const clickHeader = async (page: HTMLElement, name: string) => {
    (header(page, name).querySelector('.ag-header-cell-label') as HTMLElement).click();
    await wait(100);
  };

  it('S19_AC3_a_click_on_a_header_sorts_from_the_first_page_and_the_new_grid_has_its_focus', async () => {
    const { router, page, answer, button } = await found('/policies?status=ACTIVE&page=1');

    await clickHeader(page(), 'Term end');
    expect(router.url).toBe('/policies?status=ACTIVE&sort=TERM_END&direction=ASC');
    await answer();
    await wait(100);

    expect(header(page(), 'Term end').getAttribute('aria-sort')).toBe('ascending');
    expect(document.activeElement).toBe(header(page(), 'Term end'));

    button('Next')?.click();
    await wait();
    await answer();
    await wait(100);

    expect(router.url).toBe('/policies?status=ACTIVE&sort=TERM_END&direction=ASC&page=2');
    expect(header(page(), 'Term end').getAttribute('aria-sort')).toBe('ascending');
    expect(document.activeElement).toBe(document.body);
  });

  it('S19_AC3_a_new_text_and_a_new_status_ask_with_the_same_order', async () => {
    const { router, type, choose, asked } = await open('/policies?sort=NUMBER&direction=DESC');
    expect(asked()).toBe('sort=NUMBER&direction=DESC');

    type('corner');
    await wait(300);
    expect(asked()).toBe('q=corner&sort=NUMBER&direction=DESC');
    choose('EXPIRED');
    await wait();

    expect(asked()).toBe('q=corner&status=EXPIRED&sort=NUMBER&direction=DESC');
    expect(router.url).toBe('/policies?sort=NUMBER&direction=DESC&q=corner&status=EXPIRED');
  });
});
