import { provideHttpClient, withInterceptors } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { provideRouter, Router } from '@angular/router';
import { apiErrorInterceptor } from '../../../../../src/frontend/src/app/core/errors/api-error';
import { NewQuotePage } from '../../../../../src/frontend/src/app/features/quotes/new/new-quote-page';
import { alerts, fill, noteOf, press } from '../../../testing/page';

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
  const LABELS = {
    businessName: 'Business name',
    businessType: 'Business type',
    insuredValue: 'Insured value',
    startDate: 'Start date',
  };
  type Field = keyof typeof TYPED;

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
    fixture.autoDetectChanges();
    http.expectOne('/api/v1/reference-data').flush(REFERENCE);
    await fixture.whenStable();
    const page = fixture.nativeElement as HTMLElement;
    for (const [id, label] of Object.entries(LABELS)) {
      fill(page, label, TYPED[id as Field]);
    }
    const create = () => press(page, 'Create quote');
    return { http, fixture, page, create };
  }

  async function rejected(fields: string[]) {
    const { http, fixture, page, create } = await filled();
    create();
    const errors = fields.map((field) => ({ field, code: 'REQUIRED' }));
    http
      .expectOne('/api/v1/quotes')
      .flush({ code: 'VALIDATION_FAILED', errors, params: {} }, { status: 400, statusText: 'x' });
    await fixture.whenStable();
    return page;
  }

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

  it.each<[Field[], string]>([
    [['businessType'], 'Correct 1 field to create the quote. Business type'],
    [
      ['startDate', 'insuredValue'],
      'Correct 2 fields to create the quote. Insured value Start date',
    ],
    [
      ['startDate', 'businessType', 'insuredValue', 'businessName'],
      'Correct 4 fields to create the quote. Business name Business type Insured value Start date',
    ],
  ])(
    'S22_AC7_names_the_wrong_fields_%j_next_to_each_and_in_the_only_alert',
    async (wrong, summing) => {
      const page = await rejected(wrong);

      expect(alerts(page)).toEqual([summing]);
      const marked = Object.values(LABELS).filter((label) =>
        noteOf(page, label).includes('This field is required.'),
      );
      expect(new Set(marked)).toEqual(new Set(wrong.map((id) => LABELS[id])));
    },
  );
});
