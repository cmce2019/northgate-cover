import { Component, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import type { ICellRendererAngularComp } from 'ag-grid-angular';
import type { ICellRendererParams } from 'ag-grid-community';
import { StatusLabel, type Tone } from '../status-label';
import type { GridColumn } from './columns';

export type CellParams<Row> = ICellRendererParams<Row> & {
  column: GridColumn<Row>;
  below?: GridColumn<Row>;
};

/** The grid is one stop for Tab: its arrows move between cells and Enter opens the link, so the link is not a stop. */
@Component({
  selector: 'app-link-cell',
  imports: [RouterLink],
  template: '<a [routerLink]="link()" tabindex="-1">{{ text() }}</a>',
})
export class LinkCell<Row> implements ICellRendererAngularComp {
  protected readonly link = signal<string[]>([]);
  protected readonly text = signal('');

  agInit(params: CellParams<Row>): void {
    this.refresh(params);
  }

  refresh({ column, data }: CellParams<Row>): boolean {
    if (data) {
      this.link.set(column.link?.(data) ?? []);
      this.text.set(column.text(data));
    }
    return true;
  }
}

/** The link of a narrow grid, with the text of another column below it. */
@Component({
  selector: 'app-link-below-cell',
  imports: [RouterLink],
  template: `
    <a [routerLink]="link()" tabindex="-1">{{ text() }}</a>
    <span class="below">{{ below() }}</span>
  `,
  styles: `
    a,
    .below {
      display: block;
    }
    .below {
      margin-top: 0.125rem;
    }
  `,
})
export class LinkBelowCell<Row> implements ICellRendererAngularComp {
  protected readonly link = signal<string[]>([]);
  protected readonly text = signal('');
  protected readonly below = signal('');

  agInit(params: CellParams<Row>): void {
    this.refresh(params);
  }

  refresh({ column, below, data }: CellParams<Row>): boolean {
    if (data) {
      this.link.set(column.link?.(data) ?? []);
      this.text.set(column.text(data));
      this.below.set(below?.text(data) ?? '');
    }
    return true;
  }
}

@Component({
  selector: 'app-status-cell',
  imports: [StatusLabel],
  template: '<app-status-label [text]="text()" [tone]="tone()" />',
})
export class StatusCell<Row> implements ICellRendererAngularComp {
  protected readonly text = signal('');
  protected readonly tone = signal<Tone>('expired');

  agInit(params: CellParams<Row>): void {
    this.refresh(params);
  }

  refresh({ column, data }: CellParams<Row>): boolean {
    if (data) {
      this.text.set(column.text(data));
      this.tone.set(column.tone?.(data) ?? 'expired');
    }
    return true;
  }
}
