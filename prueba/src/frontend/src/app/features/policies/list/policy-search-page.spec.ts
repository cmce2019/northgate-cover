import { Location } from '@angular/common';
import { provideHttpClient, withInterceptors } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { Component } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideRouter, Router } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';
import { apiErrorInterceptor } from '../../../core/errors/api-error';
import { PolicySearchPage } from './policy-search-page';

@Component({ template: 'Elsewhere' })
class Elsewhere {}

describe('PolicySearchPage', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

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
});
