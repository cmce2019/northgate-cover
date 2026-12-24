import { TestBed } from '@angular/core/testing';
import { By } from '@angular/platform-browser';
import { provideRouter, Router } from '@angular/router';
import { AgGridAngular } from 'ag-grid-angular';
import type { GridColumn } from '../../../../src/frontend/src/app/shared/data-grid/columns';
import { DataGrid } from '../../../../src/frontend/src/app/shared/data-grid/data-grid';

interface Row {
  id: string;
  name: string;
  state: string;
}

const COLUMNS: GridColumn<Row>[] = [
  { header: 'Name', text: (row) => row.name, link: (row) => ['/things', row.id] },
  { header: 'Status', text: (row) => row.state, tone: () => 'positive' },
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
    expect(cells()[1].querySelector('[data-tone=positive]')).not.toBeNull();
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

  // The grid makes the host higher, and a size that changes inside a ResizeObserver is the loop again.
  it('S18_AC6_watches_an_element_of_its_own_and_not_the_host_that_grows_with_the_rows', async () => {
    const watched: Element[] = [];
    vi.stubGlobal(
      'ResizeObserver',
      class {
        observe(element: Element): void {
          watched.push(element);
        }
        unobserve(): void {}
        disconnect(): void {}
      },
    );

    const { grid } = await render();

    // The ones inside the grid are its own.
    const ours = watched.filter((element) => !element.closest('ag-grid-angular'));
    expect(ours).toHaveLength(1);
    expect(ours[0].parentElement).toBe(grid);
    expect(ours[0].childNodes).toHaveLength(0);
    expect(ours[0].getAttribute('aria-hidden')).toBe('true');
  });
});
