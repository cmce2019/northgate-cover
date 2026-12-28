import {
  Component,
  computed,
  DestroyRef,
  ElementRef,
  inject,
  input,
  output,
  signal,
  viewChild,
} from '@angular/core';
import { Router } from '@angular/router';
import { AgGridAngular } from 'ag-grid-angular';
import type {
  CellKeyDownEvent,
  ColDef,
  FirstDataRenderedEvent,
  FullWidthCellKeyDownEvent,
  SortChangedEvent,
} from 'ag-grid-community';
import { NarrowRuler, type BoxSize } from '../narrow';
import { LinkBelowCell, LinkCell, StatusCell } from './cells';
import { orderColumns, type GridColumn, type SortClick, type SortOrder } from './columns';
import { MODULES, OPTIONS, THEME } from './grid-setup';

/**
 * The only place that knows AG Grid. It shows the rows of one page: the grid neither sorts, filters nor edits them. A
 * header only says which order the agent wants, and shows the one that the rows have.
 */
@Component({
  selector: 'app-data-grid',
  imports: [AgGridAngular, NarrowRuler],
  template: `
    <div appNarrowRuler #ruler="appNarrowRuler"></div>
    @if (ruler.size(); as size) {
      <!-- Drawn again when it becomes narrow or wide: a moved column keeps its old place for a screen reader. -->
      @for (narrow of [size.narrow]; track narrow) {
        <ag-grid-angular
          [modules]="modules"
          [theme]="theme"
          [gridOptions]="options"
          [columnDefs]="columnDefs()"
          [rowData]="rows()"
          [headerHeight]="3 * size.fontSize"
          (cellKeyDown)="open($event)"
          (firstDataRendered)="rendered($event)"
          (sortChanged)="sort($event)"
          (gridSizeChanged)="markMore()"
          (columnResized)="markMore()"
        />
      }
    }
  `,
  host: { '[class.more-after]': 'more()', '[class.narrow]': 'narrow()' },
  styles: `
    :host,
    ag-grid-angular {
      display: block;
    }

    :host {
      position: relative;
    }
  `,
})
export class DataGrid<Row> {
  readonly columns = input.required<GridColumn<Row>[]>();
  readonly rows = input.required<Row[]>();
  readonly order = input<SortOrder>({ sort: null, direction: null });
  /** The header that gets the focus back when the grid is drawn, or `null`. */
  readonly focusHeader = input<string | null>(null);
  readonly sorted = output<SortClick>();

  protected readonly modules = MODULES;
  protected readonly theme = THEME;
  protected readonly options = OPTIONS;

  private readonly ruler = viewChild(NarrowRuler);
  protected readonly narrow = computed(() => this.ruler()?.size()?.narrow ?? false);

  protected readonly columnDefs = computed(() => {
    const { narrow, fontSize } = this.ruler()?.size() ?? { narrow: false, fontSize: 16 };
    const below = narrow ? this.columns().find((column) => column.below) : undefined;
    return orderColumns(this.columns(), narrow).map((column) =>
      definition(column, { narrow, fontSize }, below, this.order()),
    );
  });
  /** Only the first grid: a new width must not take the focus from where the agent has put it since. */
  private focused = false;

  /** Columns that are out of sight to the right. */
  protected readonly more = signal(false);
  /** Whether the grid has more columns than it shows, wherever it is scrolled to. */
  private readonly overflows = signal(false);
  /** Whether a grid with the layout of a phone can be swiped, which the page around it says. */
  readonly swipeable = computed(() => this.narrow() && this.overflows());

  private readonly router = inject(Router);
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef).nativeElement;

  constructor() {
    const host = this.host;
    // The grid scrolls inside itself, and a scroll event does not come up to the host by itself.
    const scrolled = () => this.markMore();
    host.addEventListener('scroll', scrolled, { capture: true });
    inject(DestroyRef).onDestroy(() => {
      host.removeEventListener('scroll', scrolled, { capture: true });
    });
  }

  protected rendered({ api }: FirstDataRenderedEvent<Row>): void {
    const header = this.focusHeader();
    // Only a focus that was lost with the old grid: not one that the agent has put somewhere else.
    if (header && !this.focused && document.activeElement === document.body) {
      api.setFocusedHeader(header);
    }
    this.focused = true;
    this.markMore();
  }

  protected sort({ source, columns }: SortChangedEvent<Row>): void {
    if (source !== 'uiColumnSorted' || !columns) {
      return;
    }
    // A new column comes together with the one that loses its order. Back to newest first, it comes alone.
    const used = columns.find((column) => column.getSort()) ?? columns[0];
    const header = used.getColId();
    const sort = this.columns().find((column) => column.header === header)?.sort;
    const direction = used.getSort() === 'desc' ? 'DESC' : 'ASC';
    if (sort) {
      this.sorted.emit({ header, order: used.getSort() ? { sort, direction } : null });
    }
  }

  protected markMore(): void {
    const viewport = this.host.querySelector('.ag-grid-viewport');
    if (viewport) {
      // A part of a pixel is left over at the end with some sizes of the text.
      this.more.set(viewport.scrollWidth - viewport.clientWidth - viewport.scrollLeft > 1);
      this.overflows.set(viewport.scrollWidth - viewport.clientWidth > 1);
    }
  }

  protected open({ event, data }: CellKeyDownEvent<Row> | FullWidthCellKeyDownEvent<Row>): void {
    const link = this.columns().find((column) => column.link)?.link;
    if ((event as KeyboardEvent | undefined)?.key === 'Enter' && data && link) {
      void this.router.navigate(link(data));
    }
  }
}

/** A wide grid keeps its words whole, and scrolls sooner. A phone has less room. */
function minRem<Row>(column: GridColumn<Row>, narrow: boolean): number {
  const own = column.minRem ?? 6.5;
  return narrow ? own : Math.max(own, column.wideMinRem ?? 7.5);
}

/** Without one of these, the grid writes the text itself. */
function rendererOf<Row>(column: GridColumn<Row>, below: GridColumn<Row> | undefined) {
  if (column.link && below) {
    return LinkBelowCell;
  }
  if (column.link) {
    return LinkCell;
  }
  if (column.tone) {
    return StatusCell;
  }
  return undefined;
}

/** What the header shows: nothing when the order is of another column, and ascending without a direction. */
function sortOf<Row>(column: GridColumn<Row>, { sort, direction }: SortOrder) {
  if (column.sort === undefined || column.sort !== sort) {
    return null;
  }
  return direction === 'DESC' ? 'desc' : 'asc';
}

/** The minimum width follows the font size, so that an amount does not break in the middle of a large text. */
function definition<Row>(
  column: GridColumn<Row>,
  { narrow, fontSize }: BoxSize,
  below: GridColumn<Row> | undefined,
  order: SortOrder,
): ColDef<Row> {
  return {
    sortable: column.sort !== undefined,
    sort: sortOf(column, order),
    sortingOrder: ['asc', 'desc', null],
    // The rows arrive sorted, and stay as they are.
    comparator: () => 0,
    colId: column.header,
    headerName: column.header,
    valueGetter: ({ data }) => (data ? column.text(data) : ''),
    cellRenderer: rendererOf(column, below),
    cellRendererParams: { column, below },
    minWidth: minRem(column, narrow) * fontSize,
    flex: column.grow ?? 1,
    cellClass: column.amount ? 'amount-cell' : undefined,
    headerClass: column.amount ? 'amount-header' : undefined,
  };
}
