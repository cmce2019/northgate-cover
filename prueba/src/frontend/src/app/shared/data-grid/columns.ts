import type { Tone } from '../status-label';

export interface GridColumn<Row> {
  header: string;
  text: (row: Row) => string;
  /** The router commands of the page of the row. One column of a grid has it. */
  link?: (row: Row) => string[];
  /** Shows the text as a status label. */
  tone?: (row: Row) => Tone;
  /** Aligned to the right. */
  amount?: boolean;
  /** Narrowest width, in the font size of the page. */
  minRem?: number;
  /** The same in a wide grid, when it is more than the usual. */
  wideMinRem?: number;
  /** Share of the room that is left, compared with the other columns. */
  grow?: number;
  /** At the start of a narrow grid, so that a phone shows it without scrolling. */
  first?: boolean;
  /** In a narrow grid it is no column: its text is below the link, in the same cell. */
  below?: boolean;
}

export function orderColumns<Row>(columns: GridColumn<Row>[], narrow: boolean): GridColumn<Row>[] {
  if (!narrow) {
    return columns;
  }
  const own = columns.filter(({ below }) => !below);
  return [...own.filter(({ first }) => first), ...own.filter(({ first }) => !first)];
}
