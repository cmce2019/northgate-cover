import { TestBed } from '@angular/core/testing';
import { provideRouter, Router } from '@angular/router';
import type { GridColumn } from '../../../../src/frontend/src/app/shared/data-grid/columns';
import { DataGrid } from '../../../../src/frontend/src/app/shared/data-grid/data-grid';
import { cells, link, pressEnterOn } from '../../testing/page';

interface Row {
  id: string;
  name: string;
  state: string;
}

const NAME: GridColumn<Row> = {
  header: 'Name',
  text: (row) => row.name,
  link: (row) => ['/things', row.id],
  sort: 'NAME',
};
const STATUS: GridColumn<Row> = { header: 'Status', text: (row) => row.state };

describe('DataGrid', () => {
  async function render() {
    TestBed.configureTestingModule({ providers: [provideRouter([])] });
    const navigate = vi.spyOn(TestBed.inject(Router), 'navigate').mockResolvedValue(true);
    const fixture = TestBed.createComponent(DataGrid<Row>);
    fixture.componentRef.setInput('columns', [NAME, STATUS]);
    fixture.componentRef.setInput('rows', [
      { id: '7', name: '<b>gamma</b>', state: 'Active' },
      { id: '2', name: 'alpha', state: 'Expired' },
    ]);
    fixture.componentRef.setInput('order', { sort: null, direction: null });
    const grid = fixture.nativeElement as HTMLElement;
    fixture.autoDetectChanges();
    await vi.waitFor(() =>
      expect(cells(grid)).toEqual(['<b>gamma</b>', 'Active', 'alpha', 'Expired']),
    );
    return { grid, navigate };
  }

  it('S18_AC7_leads_to_the_page_of_a_row_with_its_link_and_with_enter_on_any_cell', async () => {
    const { grid, navigate } = await render();

    expect(link(grid, '<b>gamma</b>')?.pathname).toBe('/things/7');
    pressEnterOn(grid, 'Expired');

    await vi.waitFor(() => expect(navigate).toHaveBeenCalledExactlyOnceWith(['/things', '2']));
  });
});
