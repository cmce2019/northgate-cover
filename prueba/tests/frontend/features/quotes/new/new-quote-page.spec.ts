import { provideHttpClient, withInterceptors } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { apiErrorInterceptor } from '../../../../../src/frontend/src/app/core/errors/api-error';
import { NewQuotePage } from '../../../../../src/frontend/src/app/features/quotes/new/new-quote-page';
import { aboveTheWindow, restoreTheWindow } from '../../../../../src/frontend/src/app/shared/in-sight';

const REFERENCE = {
  businessTypes: [{ code: 'RETAIL_SHOP', name: 'Retail shop' }],
  minInsuredValue: '10000.00',
  maxInsuredValue: '2000000.00',
  maxStartDaysAhead: 60,
  businessTimeZone: 'Europe/Madrid',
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

describe('NewQuotePage', () => {
  async function rejected(status: number, code: string, fields: string[]) {
    TestBed.configureTestingModule({
      providers: [
        provideHttpClient(withInterceptors([apiErrorInterceptor])),
        provideHttpClientTesting(),
        provideRouter([]),
      ],
    });
    const http = TestBed.inject(HttpTestingController);
    const fixture = TestBed.createComponent(NewQuotePage);
    document.body.append(fixture.nativeElement as HTMLElement);
    fixture.autoDetectChanges();
    http.expectOne('/api/v1/reference-data').flush(REFERENCE);
    await fixture.whenStable();
    const page = fixture.nativeElement as HTMLElement;
    page.querySelector<HTMLButtonElement>('button[type=submit]')?.click();
    const errors = fields.map((field) => ({ field, code: 'REQUIRED' }));
    http
      .expectOne('/api/v1/quotes')
      .flush({ code, errors, params: {} }, { status, statusText: 'x' });
    await fixture.whenStable();
    const alerts = () => Array.from(page.querySelectorAll('[role=alert]'));
    const links = () => Array.from(page.querySelectorAll<HTMLAnchorElement>('[role=alert] a'));
    return { page, alerts, links };
  }

  afterEach(() => document.body.replaceChildren());

  it('S22_AC7_names_the_wrong_fields_in_the_order_of_the_form_in_the_only_alert', async () => {
    const { alerts, links } = await rejected(400, 'VALIDATION_FAILED', [
      'startDate',
      'insuredValue',
    ]);

    expect(alerts()).toHaveLength(1);
    expect(alerts()[0].textContent).toContain('Correct 2 fields to create the quote.');
    expect(links().map((link) => link.textContent?.trim())).toEqual([
      'Insured value',
      'Start date',
    ]);
    expect(document.activeElement).toBe(alerts()[0]);
  });

  it('S22_AC7_a_link_of_the_box_puts_the_focus_in_its_field', async () => {
    const { page, alerts, links } = await rejected(400, 'VALIDATION_FAILED', ['businessType']);

    expect(alerts()[0].textContent).toContain('Correct 1 field to create the quote.');
    links()[0].click();

    expect(document.activeElement).toBe(page.querySelector('#businessType'));
  });

  it('S26_AC3_the_link_next_to_the_button_leads_back_to_the_quotes', async () => {
    const { page } = await rejected(503, 'SERVICE_UNAVAILABLE', []);

    const link = page.querySelector('.actions a');
    expect(link?.textContent?.trim()).toBe('Back to quotes');
    expect(link?.getAttribute('href')).toBe('/quotes');
  });

  it('S22_AC7_keeps_the_alert_of_an_error_without_a_field', async () => {
    const { alerts } = await rejected(503, 'SERVICE_UNAVAILABLE', []);

    expect(alerts().map((alert) => alert.textContent?.trim())).toEqual([
      'The service is not available. Try again in a moment.',
    ]);
  });

  describe('in sight', () => {
    let scrolled: Element[];
    beforeEach(() => (scrolled = aboveTheWindow()));
    afterEach(() => restoreTheWindow());

    it('S29_AC1_brings_the_alert_of_an_error_without_a_field_into_sight', async () => {
      const { alerts } = await rejected(503, 'SERVICE_UNAVAILABLE', []);

      expect(scrolled).toEqual(alerts());
      expect(document.activeElement).not.toBe(alerts()[0]);
    });

    it('S29_AC2_gives_the_box_the_focus_and_brings_it_into_sight', async () => {
      const focus = vi.spyOn(HTMLElement.prototype, 'focus');

      const { alerts } = await rejected(400, 'VALIDATION_FAILED', ['startDate']);

      expect(focus.mock.calls).toEqual([[{ preventScroll: true }]]);
      expect(document.activeElement).toBe(alerts()[0]);
      expect(scrolled).toEqual(alerts());
    });
  });
});
