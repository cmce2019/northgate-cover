import { TestBed } from '@angular/core/testing';
import { By } from '@angular/platform-browser';
import { provideRouter, Router } from '@angular/router';
import { AgGridAngular } from 'ag-grid-angular';
import type {
  GridColumn,
  SortClick,
  SortOrder,
} from '../../../../src/frontend/src/app/shared/data-grid/columns';
import { DataGrid } from '../../../../src/frontend/src/app/shared/data-grid/data-grid';

interface Row {
  id: string;
  name: string;
  state: string;
}

const COLUMNS: GridColumn<Row>[] = [
  { header: 'Name', text: (row) => row.name, link: (row) => ['/things', row.id] },
  { header: 'Status', text: (row) => row.state, tone: () => 'active' },
];

describe('DataGrid', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    document.documentElement.style.fontSize = '';
  });

  async function render() {
    TestBed.configureTestingModule({ providers: [provideRouter([])] });
    const navigate = vi.spyOn(TestBed.inject(Router), 'navigate').mockResolvedValue(true);
    const fixture = TestBed.createComponent(DataGrid<Row>);
    fixture.componentRef.setInput('columns', COLUMNS);
    fixture.componentRef.setInput('rows', [{ id: '7', name: '<b>Bar</b>', state: 'Active' }]);
    const grid = fixture.nativeElement as HTMLElement;
    const cells = () =>
      Array.from(grid.querySelectorAll<HTMLElement>('[role=gridcell]'), (cell) => cell);
    fixture.autoDetectChanges();
    await vi.waitFor(() => expect(cells().map((cell) => cell.textContent?.trim())).toHaveLength(2));
    await vi.waitFor(() => expect(cells()[1].textContent?.trim()).toBe('Active'));
    return { fixture, grid, cells, navigate };
  }

  it('S18_AC7_shows_the_link_and_the_status_label_of_a_row', async () => {
    const { grid, cells } = await render();

    const link = grid.querySelector('[role=gridcell] a');
    expect(link?.textContent?.trim()).toBe('<b>Bar</b>');
    expect(link?.getAttribute('href')).toBe('/things/7');
    expect(link?.getAttribute('tabindex')).toBe('-1');
    expect(cells()[1].querySelector('[data-tone=active]')).not.toBeNull();
    expect(grid.querySelector('[aria-sort]')).toBeNull();
  });

  it('S18_AC7_opens_the_row_with_enter_on_any_of_its_cells', async () => {
    const { cells, navigate } = await render();

    cells()[1].dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));

    await vi.waitFor(() => expect(navigate).toHaveBeenCalledWith(['/things', '7']));
  });

  it('S18_AC4_shows_that_there_is_more_to_the_side_until_the_grid_is_scrolled_to_its_end', async () => {
    const { grid } = await render();
    const viewport = grid.querySelector('.ag-grid-viewport') as HTMLElement;
    Object.defineProperties(viewport, {
      scrollWidth: { value: 844 },
      clientWidth: { value: 734 },
    });

    viewport.dispatchEvent(new Event('scroll'));
    await vi.waitFor(() => expect(grid.classList).toContain('more-after'));
    viewport.scrollLeft = 110;
    viewport.dispatchEvent(new Event('scroll'));

    await vi.waitFor(() => expect(grid.classList).not.toContain('more-after'));
  });

  // The grid tells its new size before it gives the columns their new widths.
  it('S18_AC4_looks_again_for_more_to_the_side_when_the_columns_get_their_width', async () => {
    const { fixture, grid } = await render();
    const viewport = grid.querySelector('.ag-grid-viewport') as HTMLElement;
    let columns = 844;
    Object.defineProperties(viewport, {
      scrollWidth: { get: () => columns },
      clientWidth: { value: 734 },
    });
    viewport.dispatchEvent(new Event('scroll'));
    await vi.waitFor(() => expect(grid.classList).toContain('more-after'));

    columns = 734;
    const inner = fixture.debugElement.query(By.directive(AgGridAngular));
    (inner.componentInstance as AgGridAngular).columnResized.emit();

    await vi.waitFor(() => expect(grid.classList).not.toContain('more-after'));
  });

  // A header that AG Grid measures and changes by itself writes `ResizeObserver loop` in the console at a large text.
  it.each([
    // 48 and 96 px, and the border that AG Grid adds below them.
    [16, '49px'],
    [32, '97px'],
  ])('S18_AC6_gives_the_header_room_for_two_lines_of_a_%i_px_font', async (font, height) => {
    document.documentElement.style.fontSize = `${font}px`;
    const { grid } = await render();

    const header = grid.querySelector<HTMLElement>('.ag-header') as HTMLElement;
    await vi.waitFor(() => expect(header.style.height).toBe(height));
  });

  const SORTABLE: GridColumn<Row>[] = [
    { header: 'Name', text: (row) => row.name, sort: 'NAME' },
    { header: 'Status', text: (row) => row.state },
  ];

  async function renderSortable(
    order: SortOrder,
    focusHeader: string | null = null,
    columns = SORTABLE,
  ) {
    TestBed.configureTestingModule({ providers: [provideRouter([])] });
    const fixture = TestBed.createComponent(DataGrid<Row>);
    fixture.componentRef.setInput('columns', columns);
    fixture.componentRef.setInput('rows', [
      { id: '1', name: 'gamma', state: 'Active' },
      { id: '2', name: 'alpha', state: 'Active' },
    ]);
    fixture.componentRef.setInput('order', order);
    fixture.componentRef.setInput('focusHeader', focusHeader);
    const clicks: SortClick[] = [];
    fixture.componentInstance.sorted.subscribe((click) => clicks.push(click));
    const grid = fixture.nativeElement as HTMLElement;
    const header = (name: string) =>
      Array.from(grid.querySelectorAll<HTMLElement>('[role=columnheader]')).find((candidate) =>
        candidate.textContent?.trim().startsWith(name),
      ) as HTMLElement;
    const names = () =>
      Array.from(grid.querySelectorAll('[role=gridcell][col-id=Name]'), (cell) =>
        cell.textContent?.trim(),
      );
    fixture.autoDetectChanges();
    await vi.waitFor(() => expect(names()).toHaveLength(2));
    const click = (name: string) =>
      (header(name).querySelector('.ag-header-cell-label') as HTMLElement).click();
    return { fixture, header, names, click, clicks };
  }

  it.each([
    [{ sort: null, direction: null }, 'none'],
    [{ sort: 'NAME', direction: null }, 'ascending'],
    [{ sort: 'NAME', direction: 'ASC' }, 'ascending'],
    [{ sort: 'NAME', direction: 'DESC' }, 'descending'],
    [{ sort: 'OTHER', direction: 'DESC' }, 'none'],
  ] as [SortOrder, string][])(
    'S19_AC4_the_header_says_the_order_%o_and_the_rows_stay_as_they_arrived',
    async (order, said) => {
      const { header, names } = await renderSortable(order);

      await vi.waitFor(() => expect(header('Name').getAttribute('aria-sort')).toBe(said));
      expect(header('Status').getAttribute('aria-sort')).toBeNull();
      expect(names()).toEqual(['gamma', 'alpha']);
    },
  );

  it.each([
    [
      { sort: null, direction: null },
      { sort: 'NAME', direction: 'ASC' },
    ],
    [
      { sort: 'NAME', direction: 'ASC' },
      { sort: 'NAME', direction: 'DESC' },
    ],
    [{ sort: 'NAME', direction: 'DESC' }, null],
  ] as [SortOrder, SortClick['order']][])(
    'S19_AC3_a_click_on_a_header_in_the_order_%o_asks_for_the_next_one',
    async (order, next) => {
      const { click, clicks } = await renderSortable(order);

      click('Status');
      click('Name');

      await vi.waitFor(() => expect(clicks).toEqual([{ header: 'Name', order: next }]));
    },
  );

  it('S19_AC3_gives_the_focus_to_the_header_that_it_is_told', async () => {
    const { header } = await renderSortable({ sort: 'NAME', direction: 'ASC' }, 'Name');

    await vi.waitFor(() => expect(document.activeElement).toBe(header('Name')));
  });

  it('S19_AC3_leaves_the_focus_where_the_agent_has_put_it', async () => {
    const elsewhere = document.body.appendChild(document.createElement('input'));
    elsewhere.focus();

    const { header } = await renderSortable({ sort: 'NAME', direction: 'ASC' }, 'Name');
    await vi.waitFor(() => expect(header('Name').getAttribute('aria-sort')).toBe('ascending'));
    await new Promise((done) => setTimeout(done, 100));

    expect(document.activeElement).toBe(elsewhere);
    elsewhere.remove();
  });

  it('S19_AC3_a_click_with_shift_on_a_second_header_sorts_by_that_column_only', async () => {
    const columns = [...SORTABLE.slice(0, 1), { ...SORTABLE[1], sort: 'STATE' }];
    const { header, clicks } = await renderSortable(
      { sort: 'NAME', direction: 'ASC' },
      null,
      columns,
    );
    await vi.waitFor(() => expect(header('Name').getAttribute('aria-sort')).toBe('ascending'));

    const label = header('Status').querySelector('.ag-header-cell-label') as HTMLElement;
    label.dispatchEvent(new MouseEvent('click', { shiftKey: true, bubbles: true }));

    await vi.waitFor(() => expect(header('Status').getAttribute('aria-sort')).toBe('ascending'));
    expect(header('Name').getAttribute('aria-sort')).toBe('none');
    // The grid tells of a click a little later.
    await vi.waitFor(() =>
      expect(clicks).toEqual([{ header: 'Status', order: { sort: 'STATE', direction: 'ASC' } }]),
    );
  });

  it('S19_AC3_a_new_width_after_a_sort_asks_for_nothing_and_takes_no_focus', async () => {
    const measures: (() => void)[] = [];
    vi.stubGlobal(
      'ResizeObserver',
      class {
        constructor(measure: () => void) {
          measures.push(measure);
        }
        observe(): void {}
        unobserve(): void {}
        disconnect(): void {}
      },
    );
    const width = vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockReturnValue(900);
    const { header, names, clicks } = await renderSortable(
      { sort: 'NAME', direction: 'ASC' },
      'Name',
    );
    await vi.waitFor(() => expect(document.activeElement).toBe(header('Name')));
    const wide = header('Name');
    wide.blur();

    width.mockReturnValue(360);
    measures.forEach((measure) => measure());
    // A phone has a new grid, with the same order.
    await vi.waitFor(() => expect(header('Name')).not.toBe(wide));
    await vi.waitFor(() => expect(names()).toHaveLength(2));
    await new Promise((done) => setTimeout(done, 100));

    expect(header('Name').getAttribute('aria-sort')).toBe('ascending');
    expect(document.activeElement).toBe(document.body);
    expect(clicks).toEqual([]);
    width.mockRestore();
  });

  it('S19_AC3_another_order_from_the_page_shows_it_and_asks_for_nothing', async () => {
    const { fixture, header, clicks } = await renderSortable({ sort: 'NAME', direction: 'ASC' });
    await vi.waitFor(() => expect(header('Name').getAttribute('aria-sort')).toBe('ascending'));

    fixture.componentRef.setInput('order', { sort: 'NAME', direction: 'DESC' });
    await vi.waitFor(() => expect(header('Name').getAttribute('aria-sort')).toBe('descending'));
    await new Promise((done) => setTimeout(done, 100));

    expect(clicks).toEqual([]);
  });
});
