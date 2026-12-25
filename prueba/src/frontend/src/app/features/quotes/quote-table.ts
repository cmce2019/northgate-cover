import { Component, computed, input } from '@angular/core';
import type { ReferenceData } from '../../core/reference-data/reference-data';
import { formatAmount } from '../../shared/amount.pipe';
import type { GridColumn } from '../../shared/data-grid/columns';
import { DataGrid } from '../../shared/data-grid/data-grid';
import { formatDay } from '../../shared/day.pipe';
import type { QuotePage } from './quotes-api';
import { STATUS_TEXTS, STATUS_TONES } from './status-texts';

type Row = QuotePage['items'][number];

@Component({
  selector: 'app-quote-table',
  imports: [DataGrid],
  template: `
    @if (grid.swipeable()) {
      <p class="swipe">Swipe the table for insured value, dates and author.</p>
    }
    <app-data-grid #grid [rows]="quotes()" [columns]="columns()" />
  `,
})
export class QuoteTable {
  readonly quotes = input.required<QuotePage['items']>();
  readonly businessTypes = input.required<ReferenceData['businessTypes']>();

  protected readonly columns = computed((): GridColumn<Row>[] => {
    const typeNames = new Map<string, string>(
      this.businessTypes().map((type) => [type.code, type.name]),
    );
    return [
      {
        header: 'Business name',
        text: (quote) => quote.businessName,
        link: (quote) => ['/quotes', quote.id],
        first: true,
        minRem: 7.25,
        wideMinRem: 10,
        grow: 1.6,
      },
      {
        header: 'Business type',
        text: (quote) => typeNames.get(quote.businessType) ?? quote.businessType,
      },
      {
        header: 'Insured value',
        text: (quote) => formatAmount(quote.insuredValue),
        amount: true,
        minRem: 8.75,
      },
      {
        header: 'Annual premium',
        text: (quote) => formatAmount(quote.annualPremium),
        amount: true,
        minRem: 6.5,
        first: true,
      },
      { header: 'Start date', text: (quote) => formatDay(quote.startDate), wideMinRem: 8 },
      { header: 'Valid until', text: (quote) => formatDay(quote.validUntil), wideMinRem: 8 },
      {
        header: 'Status',
        text: (quote) => STATUS_TEXTS[quote.status],
        tone: (quote) => STATUS_TONES[quote.status],
        first: true,
        minRem: 6.5,
        wideMinRem: 8.75,
        grow: 1.6,
      },
      { header: 'Created by', text: (quote) => quote.createdBy.name },
    ];
  });
}
