import {
  Component,
  computed,
  DestroyRef,
  ElementRef,
  inject,
  input,
  signal,
  viewChild,
} from '@angular/core';
import { Router } from '@angular/router';
import { AgGridAngular } from 'ag-grid-angular';
import type { CellKeyDownEvent, ColDef, FullWidthCellKeyDownEvent } from 'ag-grid-community';
import { NarrowRuler, type BoxSize } from '../narrow';
import { LinkBelowCell, LinkCell, StatusCell } from './cells';
import { orderColumns, type GridColumn } from './columns';
import { MODULES, OPTIONS, THEME } from './grid-setup';

/**
 * The only place that knows AG Grid. It shows the rows of one page: the grid neither sorts, filters nor edits them.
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
          (firstDataRendered)="markMore()"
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

  protected readonly modules = MODULES;
  protected readonly theme = THEME;
  protected readonly options = OPTIONS;

  private readonly ruler = viewChild(NarrowRuler);
  protected readonly narrow = computed(() => this.ruler()?.size()?.narrow ?? false);

  protected readonly columnDefs = computed(() => {
    const { narrow, fontSize } = this.ruler()?.size() ?? { narrow: false, fontSize: 16 };
    const below = narrow ? this.columns().find((column) => column.below) : undefined;
    return orderColumns(this.columns(), narrow).map((column) =>
      definition(column, { narrow, fontSize }, below),
    );
  });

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

/** The minimum width follows the font size, so that an amount does not break in the middle of a large text. */
function definition<Row>(
  column: GridColumn<Row>,
  { narrow, fontSize }: BoxSize,
  below: GridColumn<Row> | undefined,
): ColDef<Row> {
  return {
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
