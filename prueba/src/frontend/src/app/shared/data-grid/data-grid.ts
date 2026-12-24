import {
  afterNextRender,
  Component,
  computed,
  DestroyRef,
  ElementRef,
  inject,
  input,
  signal,
} from '@angular/core';
import { Router } from '@angular/router';
import { AgGridAngular } from 'ag-grid-angular';
import type { CellKeyDownEvent, ColDef, FullWidthCellKeyDownEvent } from 'ag-grid-community';
import { LinkCell, StatusCell } from './cells';
import { isNarrow, orderColumns, type GridColumn } from './columns';
import { MODULES, OPTIONS, THEME } from './grid-setup';

/**
 * The only place that knows AG Grid. It shows the rows of one page: the grid neither sorts, filters nor edits them.
 */
@Component({
  selector: 'app-data-grid',
  imports: [AgGridAngular],
  template: `
    @if (size(); as size) {
      <!-- Drawn again when it becomes narrow or wide: a moved column keeps its old place for a screen reader. -->
      @for (narrow of [size.narrow]; track narrow) {
        <ag-grid-angular
          [modules]="modules"
          [theme]="theme"
          [gridOptions]="options"
          [columnDefs]="columnDefs()"
          [rowData]="rows()"
          (cellKeyDown)="open($event)"
          (firstDataRendered)="markMore()"
          (gridSizeChanged)="markMore()"
        />
      }
    }
  `,
  host: { '[class.more]': 'more()' },
  styles: `
    :host {
      display: block;
      position: relative;
    }
    ag-grid-angular {
      display: block;
    }
    /* A scrollbar is often hidden until somebody scrolls: the shadow says that there are more columns. */
    :host(.more)::after {
      content: '';
      position: absolute;
      inset: 1px 1px 1px auto;
      width: 1rem;
      background: linear-gradient(
        to left,
        color-mix(in srgb, var(--mat-sys-scrim) 35%, transparent),
        transparent
      );
      pointer-events: none;
    }
  `,
})
export class DataGrid<Row> {
  readonly columns = input.required<GridColumn<Row>[]>();
  readonly rows = input.required<Row[]>();

  protected readonly modules = MODULES;
  protected readonly theme = THEME;
  protected readonly options = OPTIONS;

  /** Of the grid itself, never of the window or the device. Unknown until it is drawn. */
  protected readonly size = signal<{ narrow: boolean; fontSize: number } | undefined>(undefined, {
    equal: (one, other) => one?.narrow === other?.narrow && one?.fontSize === other?.fontSize,
  });

  protected readonly columnDefs = computed(() => {
    const { narrow, fontSize } = this.size() ?? { narrow: false, fontSize: 16 };
    return orderColumns(this.columns(), narrow).map((column) => definition(column, fontSize));
  });

  /** Columns that are out of sight to the right. */
  protected readonly more = signal(false);

  private readonly router = inject(Router);
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef).nativeElement;

  constructor() {
    const host = this.host;
    // The grid scrolls inside itself, and a scroll event does not come up to the host by itself.
    const scrolled = () => this.markMore();
    host.addEventListener('scroll', scrolled, { capture: true });
    const measure = () => {
      const fontSize = parseFloat(getComputedStyle(document.documentElement).fontSize) || 16;
      this.size.set({ narrow: isNarrow(host.clientWidth, fontSize), fontSize });
    };
    const observer = new ResizeObserver(measure);
    afterNextRender(() => {
      measure();
      observer.observe(host);
    });
    inject(DestroyRef).onDestroy(() => {
      observer.disconnect();
      host.removeEventListener('scroll', scrolled, { capture: true });
    });
  }

  protected markMore(): void {
    const viewport = this.host.querySelector('.ag-grid-viewport');
    if (viewport) {
      // A part of a pixel is left over at the end with some sizes of the text.
      this.more.set(viewport.scrollWidth - viewport.clientWidth - viewport.scrollLeft > 1);
    }
  }

  protected open({ event, data }: CellKeyDownEvent<Row> | FullWidthCellKeyDownEvent<Row>): void {
    const link = this.columns().find((column) => column.link)?.link;
    if ((event as KeyboardEvent | undefined)?.key === 'Enter' && data && link) {
      void this.router.navigate(link(data));
    }
  }
}

/** The minimum width follows the font size, so that an amount does not break in the middle of a large text. */
function definition<Row>(column: GridColumn<Row>, fontSize: number): ColDef<Row> {
  return {
    colId: column.header,
    headerName: column.header,
    valueGetter: ({ data }) => (data ? column.text(data) : ''),
    cellRenderer: column.link ? LinkCell : column.tone ? StatusCell : undefined,
    cellRendererParams: { column },
    minWidth: (column.minRem ?? 6.5) * fontSize,
    flex: column.grow ?? 1,
    cellClass: column.amount ? 'amount-cell' : undefined,
    headerClass: column.amount ? 'amount-header' : undefined,
  };
}
