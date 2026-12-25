import { Component, computed, input } from '@angular/core';
import type { ReferenceData } from '../../../core/reference-data/reference-data';
import type { GridColumn } from '../../../shared/data-grid/columns';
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
    <app-data-grid #grid [rows]="policies()" [columns]="columns()" />
  `,
})
export class PolicyTable {
  readonly policies = input.required<PolicySearchResult['items']>();
  readonly businessTypes = input.required<ReferenceData['businessTypes']>();

  protected readonly columns = computed((): GridColumn<Row>[] => {
    const typeNames = new Map<string, string>(
      this.businessTypes().map((type) => [type.code, type.name]),
    );
    return [
      {
        header: 'Policy number',
        text: (policy) => policy.number,
        link: (policy) => ['/policies', policy.id],
        first: true,
        minRem: 7.5,
      },
      { header: 'Business name', text: (policy) => policy.businessName, grow: 2, below: true },
      {
        header: 'Business type',
        text: (policy) => typeNames.get(policy.businessType) ?? policy.businessType,
      },
      {
        header: 'Status',
        text: (policy) => STATUS_TEXTS[policy.status],
        tone: (policy) => STATUS_TONES[policy.status],
        first: true,
        minRem: 6.375,
      },
      { header: 'Term start', text: (policy) => formatDay(policy.termStart) },
      { header: 'Term end', text: (policy) => formatDay(policy.termEnd), first: true },
    ];
  });
}
