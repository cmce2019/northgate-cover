import { Component, computed, input, output } from '@angular/core';
import type { ReferenceData } from '../../../core/reference-data/reference-data';
import type { GridColumn, SortClick, SortOrder } from '../../../shared/data-grid/columns';
import { DataGrid } from '../../../shared/data-grid/data-grid';
import { formatDay } from '../../../shared/day.pipe';
import type { PolicySearchResult } from '../policies-api';
import { STATUS_TEXTS, STATUS_TONES } from '../policy-texts';

type Row = PolicySearchResult['items'][number];

@Component({
  selector: 'app-policy-table',
  imports: [DataGrid],
  template: `
    @if (grid.swipeable()) {
      <p class="swipe">Swipe the table for the business type and term start.</p>
    }
    <app-data-grid
      #grid
      [rows]="policies()"
      [columns]="columns()"
      [order]="order()"
      [focusHeader]="focusHeader()"
      (sorted)="sorted.emit($event)"
    />
  `,
})
export class PolicyTable {
  readonly policies = input.required<PolicySearchResult['items']>();
  readonly businessTypes = input.required<ReferenceData['businessTypes']>();
  readonly order = input.required<SortOrder>();
  readonly focusHeader = input.required<string | null>();
  readonly sorted = output<SortClick>();

  /** `grow` is the width of each column in the picture, so a wide list shares its room as there. */
  protected readonly columns = computed((): GridColumn<Row>[] => {
    const typeNames = new Map<string, string>(
      this.businessTypes().map((type) => [type.code, type.name]),
    );
    return [
      {
        header: 'Policy number',
        sort: 'NUMBER',
        text: (policy) => policy.number,
        link: (policy) => ['/policies', policy.id],
        first: true,
        minRem: 7.5,
        grow: 162,
      },
      {
        header: 'Business name',
        sort: 'BUSINESS_NAME',
        text: (policy) => policy.businessName,
        grow: 345,
        below: true,
      },
      {
        header: 'Business type',
        text: (policy) => typeNames.get(policy.businessType) ?? policy.businessType,
        grow: 172,
      },
      {
        header: 'Status',
        text: (policy) => STATUS_TEXTS[policy.status],
        tone: (policy) => STATUS_TONES[policy.status],
        first: true,
        minRem: 6.375,
        grow: 149,
      },
      {
        header: 'Term start',
        sort: 'TERM_START',
        text: (policy) => formatDay(policy.termStart),
        grow: 162,
      },
      {
        header: 'Term end',
        sort: 'TERM_END',
        text: (policy) => formatDay(policy.termEnd),
        grow: 160,
        first: true,
      },
    ];
  });
}
