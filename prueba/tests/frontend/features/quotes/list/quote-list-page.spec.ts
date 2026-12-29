import { provideHttpClient, withInterceptors } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { ActivatedRoute, convertToParamMap, provideRouter, Router } from '@angular/router';
import { BehaviorSubject } from 'rxjs';
import { apiErrorInterceptor } from '../../../../../src/frontend/src/app/core/errors/api-error';
import { QuoteListPage } from '../../../../../src/frontend/src/app/features/quotes/list/quote-list-page';

const ITEM = {
  id: 'q1',
  businessName: 'Corner Shop',
  businessType: 'RETAIL_SHOP',
  insuredValue: '9007199254740993.01',
  annualPremium: '1050.00',
  startDate: '2027-01-05',
  validUntil: '2027-01-22',
  status: 'PENDING_REVIEW',
  createdBy: { id: 'agent-a', name: 'Agent A' },
};

describe('QuoteListPage', () => {
  function render(params: Record<string, string> = {}) {
    const route = new BehaviorSubject(convertToParamMap(params));
    TestBed.configureTestingModule({
      providers: [
        provideHttpClient(withInterceptors([apiErrorInterceptor])),
        provideHttpClientTesting(),
        provideRouter([]),
        { provide: ActivatedRoute, useValue: { queryParamMap: route } },
      ],
    });
    const http = TestBed.inject(HttpTestingController);
    const navigate = vi.spyOn(TestBed.inject(Router), 'navigate').mockResolvedValue(true);
    const fixture = TestBed.createComponent(QuoteListPage);
    const page = () => {
      fixture.detectChanges();
      return fixture.nativeElement as HTMLElement;
    };
    page();
    const asked = () => http.expectOne((request) => request.url === '/api/v1/quotes');
    const answer = (body: object) => {
      const request = asked();
      request.flush(body);
      http
        .match('/api/v1/reference-data')
        .filter((reference) => !reference.cancelled)
        .forEach((reference) =>
          reference.flush({ businessTypes: [{ code: 'RETAIL_SHOP', name: 'Retail shop' }] }),
        );
      return request;
    };
    const button = (text: string) =>
      Array.from(page().querySelectorAll('button')).find(
        (candidate) => candidate.textContent?.trim() === text,
      ) as HTMLButtonElement;
    return { http, route, navigate, page, asked, answer, button };
  }

  const pageOf = (items: object[], number = 0, totalPages = 1) => ({
    items,
    page: number,
    size: 20,
    totalItems: items.length,
    totalPages,
  });

  it('R07_AC8_asks_for_the_status_and_page_of_the_address_and_shows_the_rows', async () => {
    const { answer, page } = render({ status: 'PENDING_REVIEW', page: '1' });

    const request = answer(pageOf([ITEM], 1, 3));

    expect(request.request.params.get('status')).toBe('PENDING_REVIEW');
    expect(request.request.params.get('page')).toBe('1');
    const cells = () =>
      Array.from(page().querySelectorAll('[role=gridcell]'), (cell) => cell.textContent?.trim());
    // The grid draws its cells later.
    await vi.waitFor(() =>
      expect(cells()).toEqual([
        'Corner Shop',
        'Retail shop',
        '€9,007,199,254,740,993.01',
        '€1,050.00',
        '5 Jan 2027',
        '22 Jan 2027',
        'Waiting for review',
        'Agent A',
      ]),
    );
    expect(page().textContent).toContain('Page 2 of 3');
    expect(page().querySelector<HTMLSelectElement>('select')?.value).toBe('PENDING_REVIEW');
  });

  it('R07_AC8_sends_no_parameter_for_all_quotes_of_the_first_page', () => {
    const { answer, button } = render();

    const request = answer(pageOf([ITEM]));

    expect(request.request.params.keys()).toEqual([]);
    expect(button('Previous').disabled).toBe(true);
    expect(button('Next').disabled).toBe(true);
  });

  it('R07_AC8_changes_the_address_for_a_filter_and_a_page', () => {
    const { answer, button, page, navigate } = render({ page: '1' });
    answer(pageOf([ITEM], 1, 3));

    button('Next').click();
    expect(navigate).toHaveBeenLastCalledWith(
      [],
      expect.objectContaining({ queryParams: { page: 2 }, queryParamsHandling: 'merge' }),
    );
    button('Previous').click();
    expect(navigate).toHaveBeenLastCalledWith(
      [],
      expect.objectContaining({ queryParams: { page: null }, queryParamsHandling: 'merge' }),
    );

    const select = page().querySelector('select') as HTMLSelectElement;
    select.value = 'ISSUED';
    select.dispatchEvent(new Event('change'));
    expect(navigate).toHaveBeenLastCalledWith(
      [],
      expect.objectContaining({
        queryParams: { status: 'ISSUED', page: null },
        queryParamsHandling: 'merge',
      }),
    );
  });

  it('R07_AC8_cancels_an_older_answer_when_the_address_changes', () => {
    const { asked, route } = render();
    const older = asked();

    route.next(convertToParamMap({ status: 'ISSUED' }));

    expect(older.cancelled).toBe(true);
  });

  it.each([
    [{}, false],
    [{ page: '7' }, true],
  ] as [Record<string, string>, boolean][])(
    'R07_AC8_says_that_no_quotes_were_found_for_%o',
    (params, linksToFirst) => {
      const { answer, page } = render(params);

      answer(pageOf([], Number(params['page'] ?? 0), 0));

      expect(page().textContent).toContain('No quotes found.');
      const link = Array.from(page().querySelectorAll('a')).find(
        (candidate) => candidate.textContent?.trim() === 'First page',
      );
      expect(link !== undefined).toBe(linksToFirst);
    },
  );

  it('R07_AC8_can_ask_again_after_a_failure', () => {
    const { asked, answer, button, page } = render();
    expect(page().querySelector('[role=status]')).not.toBeNull();

    asked().error(new ProgressEvent('error'));
    expect(page().querySelector('[role=alert]')?.textContent?.trim()).toBe(
      'The service is not available. Try again in a moment.',
    );
    button('Try again').click();
    answer(pageOf([ITEM]));

    expect(page().querySelector('[role=alert]')).toBeNull();
  });

  it('S19_AC3_asks_for_the_order_of_the_address_and_shows_it_on_its_header', async () => {
    const { answer, page } = render({ sort: 'INSURED_VALUE', direction: 'DESC' });

    const request = answer(pageOf([ITEM]));

    expect(request.request.params.get('sort')).toBe('INSURED_VALUE');
    expect(request.request.params.get('direction')).toBe('DESC');
    await vi.waitFor(() =>
      expect(
        page().querySelector('[aria-sort=descending] .ag-header-cell-text')?.textContent?.trim(),
      ).toBe('Insured value'),
    );
  });

  it('S19_AC3_a_click_on_a_header_puts_the_order_in_the_address_from_the_first_page', async () => {
    const { answer, page, navigate } = render({ status: 'READY', page: '1' });
    answer(pageOf([ITEM], 1, 3));
    const label = () =>
      Array.from(page().querySelectorAll<HTMLElement>('.ag-header-cell-label')).find(
        (candidate) => candidate.textContent?.trim() === 'Start date',
      );
    await vi.waitFor(() => expect(label()).toBeDefined());

    label()?.click();

    await vi.waitFor(() =>
      expect(navigate).toHaveBeenCalledWith(
        [],
        expect.objectContaining({
          queryParams: { sort: 'START_DATE', direction: 'ASC', page: null },
          queryParamsHandling: 'merge',
        }),
      ),
    );
  });

  it('S19_AC3_a_new_status_keeps_the_order_and_starts_at_the_first_page', () => {
    const { answer, page, navigate } = render({ sort: 'START_DATE', page: '1' });
    answer(pageOf([ITEM], 1, 3));

    const select = page().querySelector('select') as HTMLSelectElement;
    select.value = 'ISSUED';
    select.dispatchEvent(new Event('change'));

    expect(navigate).toHaveBeenLastCalledWith(
      [],
      expect.objectContaining({
        queryParams: { status: 'ISSUED', page: null },
        queryParamsHandling: 'merge',
      }),
    );
  });
});
