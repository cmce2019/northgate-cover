import { provideHttpClient, withInterceptors } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { provideRouter, Router } from '@angular/router';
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

describe('NewQuotePage', () => {
  const TYPED = {
    businessName: 'Corner Shop',
    businessType: 'RETAIL_SHOP',
    insuredValue: '300000.00',
    startDate: '2026-12-23',
  };

  /** The page with its form filled. */
  async function filled() {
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
    for (const [id, value] of Object.entries(TYPED)) {
      const field = page.querySelector(`#${id}`) as HTMLInputElement;
      field.value = value;
      field.dispatchEvent(new Event(field.tagName === 'SELECT' ? 'change' : 'input'));
    }
    const create = () => page.querySelector<HTMLButtonElement>('button[type=submit]')?.click();
    return { http, fixture, page, create };
  }

  async function rejected(status: number, code: string, fields: string[]) {
    const { http, fixture, page, create } = await filled();
    create();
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

  it('R01_AC1_sends_what_the_agent_typed_and_opens_the_new_quote', async () => {
    const { http, create } = await filled();
    const navigate = vi.spyOn(TestBed.inject(Router), 'navigate').mockResolvedValue(true);

    create();
    const request = http.expectOne('/api/v1/quotes');
    expect(request.request.method).toBe('POST');
    expect(request.request.body).toEqual(TYPED);
    request.flush({ id: 'q9' }, { status: 201, statusText: 'Created' });

    expect(navigate).toHaveBeenCalledExactlyOnceWith(['/quotes', 'q9']);
  });

  it('R01_AC1_creates_one_quote_for_two_instant_presses', async () => {
    const { http, create } = await filled();

    create();
    create();

    expect(http.match('/api/v1/quotes')).toHaveLength(1);
  });

  it.each([
    ['all_four', ['businessName', 'businessType', 'insuredValue', 'startDate']],
    ['all_but_the_start_date', ['businessName', 'businessType', 'insuredValue']],
  ])('R01_AC5_shows_the_message_of_each_wrong_field_next_to_it_%s', async (_case, wrong) => {
    const { page } = await rejected(400, 'VALIDATION_FAILED', wrong);

    const shown = Object.keys(TYPED).flatMap((id) => {
      const message = page.querySelector(`#${id}-error`);
      const invalid = page.querySelector(`#${id}`)?.getAttribute('aria-invalid');
      return message ? [[id, message.textContent, invalid]] : [];
    });
    expect(shown).toEqual(wrong.map((id) => [id, 'This field is required.', 'true']));
  });

  it.each([
    [
      'two_fields',
      ['startDate', 'insuredValue'],
      'Correct 2 fields to create the quote.',
      ['Insured value', 'Start date'],
    ],
    [
      'all_four',
      ['startDate', 'businessType', 'insuredValue', 'businessName'],
      'Correct 4 fields to create the quote.',
      ['Business name', 'Business type', 'Insured value', 'Start date'],
    ],
  ])(
    'S22_AC7_names_the_wrong_fields_in_the_order_of_the_form_in_the_only_alert_%s',
    async (_case, wrong, summing, names) => {
      const { alerts, links } = await rejected(400, 'VALIDATION_FAILED', wrong);

      expect(alerts()).toHaveLength(1);
      expect(alerts()[0].textContent).toContain(summing);
      expect(links().map((link) => link.textContent?.trim())).toEqual(names);
      expect(document.activeElement).toBe(alerts()[0]);
    },
  );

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
