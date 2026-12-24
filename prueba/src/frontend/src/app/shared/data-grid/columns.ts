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
  /** Share of the room that is left, compared with the other columns. */
  grow?: number;
  /** At the start of a narrow grid, so that a phone shows it without scrolling. */
  first?: boolean;
}

const NARROW_BELOW_REM = 37.5;

/** A grid without a width is not measured, for example while it is hidden, and counts as wide. */
export function isNarrow(width: number, fontSize: number): boolean {
  return width > 0 && width < NARROW_BELOW_REM * fontSize;
}

export function orderColumns<Row>(columns: GridColumn<Row>[], narrow: boolean): GridColumn<Row>[] {
  return narrow
    ? [...columns.filter(({ first }) => first), ...columns.filter(({ first }) => !first)]
    : columns;
}
