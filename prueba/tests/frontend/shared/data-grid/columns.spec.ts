import { isNarrow } from '../../../../src/frontend/src/app/shared/narrow';
import {
  orderColumns,
  type GridColumn,
} from '../../../../src/frontend/src/app/shared/data-grid/columns';

const column = (header: string, first?: boolean): GridColumn<object> => ({
  header,
  text: () => header,
  first,
});
const COLUMNS = [column('Name', true), column('Type'), column('Status', true)];

describe('columns of the grid', () => {
  it.each([
    ['narrow', true, [COLUMNS[0], COLUMNS[2], COLUMNS[1]]],
    ['wide', false, COLUMNS],
  ])('S18_AC4_S18_AC7_orders_the_columns_of_a_%s_grid', (_width, narrow, ordered) => {
    expect(orderColumns(COLUMNS, narrow)).toEqual(ordered);
  });

  it('S22_AC8_has_no_column_of_its_own_for_the_text_below_the_link_of_a_narrow_grid', () => {
    const columns = [COLUMNS[0], { ...column('Business'), below: true }];

    expect(orderColumns(columns, true).map(({ header }) => header)).toEqual(['Name']);
    expect(orderColumns(columns, false)).toEqual(columns);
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
