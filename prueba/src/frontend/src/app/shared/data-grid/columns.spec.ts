import { isNarrow } from '../narrow';
import { orderColumns, type GridColumn } from './columns';

const column = (header: string, first?: boolean): GridColumn<object> => ({
  header,
  text: () => header,
  first,
});
const COLUMNS = [column('Name', true), column('Type'), column('Status', true)];

describe('columns of the grid', () => {
  it('S18_AC4_puts_the_first_columns_at_the_start_when_the_grid_is_narrow', () => {
    expect(orderColumns(COLUMNS, true).map(({ header }) => header)).toEqual([
      'Name',
      'Status',
      'Type',
    ]);
  });

  it('S22_AC8_has_no_column_of_its_own_for_the_text_below_the_link_of_a_narrow_grid', () => {
    const columns = [COLUMNS[0], { ...column('Business'), below: true }];

    expect(orderColumns(columns, true).map(({ header }) => header)).toEqual(['Name']);
    expect(orderColumns(columns, false)).toEqual(columns);
  });

  it('S18_AC7_keeps_the_order_when_the_grid_is_wide', () => {
    expect(orderColumns(COLUMNS, false)).toEqual(COLUMNS);
  });

  it.each([
    [599, 16, true],
    [600, 16, false],
    [736, 32, true],
    // Not measured, as when it is hidden: the order of the earlier stories.
    [0, 16, false],
  ])('S18_AC7_a_grid_of_%i_px_with_a_font_of_%i_px_is_narrow_%s', (width, font, narrow) => {
    expect(isNarrow(width, font)).toBe(narrow);
  });
});
