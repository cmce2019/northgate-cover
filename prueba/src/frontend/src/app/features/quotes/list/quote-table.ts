import { Component, computed, input } from '@angular/core';
import type { ReferenceData } from '../../../core/reference-data/reference-data';
import { formatAmount } from '../../../shared/amount.pipe';
import type { GridColumn } from '../../../shared/data-grid/columns';
import { DataGrid } from '../../../shared/data-grid/data-grid';
import { formatDay } from '../../../shared/day.pipe';
import type { QuotePage } from '../quotes-api';
import { STATUS_TEXTS, STATUS_TONES } from '../status-texts';

type Row = QuotePage['items'][number];

/** The length of `€9,999.99`, the longest premium that leaves the columns of a phone as they are. */
const USUAL_PREMIUM = 9;

@Component({
  selector: 'app-quote-table',
  imports: [DataGrid],
  host: { '[class.long-premium]': 'longPremium()' },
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

  /** A longer one takes room from the columns next to it on a phone. */
  protected readonly longPremium = computed(() =>
    this.quotes().some(({ annualPremium }) => formatAmount(annualPremium).length > USUAL_PREMIUM),
  );

  /** `grow` is the width of each column in the picture, so a wide list shares its room as there. */
  protected readonly columns = computed((): GridColumn<Row>[] => {
    const long = this.longPremium();
    const typeNames = new Map<string, string>(
      this.businessTypes().map((type) => [type.code, type.name]),
    );
    return [
      {
        header: 'Business name',
        text: (quote) => quote.businessName,
        link: (quote) => ['/quotes', quote.id],
        first: true,
        minRem: long ? 6.5 : 7.25,
        wideMinRem: 10,
        grow: 207,
      },
      {
        header: 'Business type',
        text: (quote) => typeNames.get(quote.businessType) ?? quote.businessType,
        grow: 120,
      },
      {
        header: 'Insured value',
        text: (quote) => formatAmount(quote.insuredValue),
        amount: true,
        minRem: 8.75,
        grow: 156,
      },
      {
        header: 'Annual premium',
        text: (quote) => formatAmount(quote.annualPremium),
        amount: true,
        minRem: long ? 7.375 : 5.625,
        wideMinRem: 7.5,
        grow: 138,
        first: true,
      },
      {
        header: 'Start date',
        text: (quote) => formatDay(quote.startDate),
        wideMinRem: 7.75,
        grow: 126,
      },
      {
        header: 'Valid until',
        text: (quote) => formatDay(quote.validUntil),
        wideMinRem: 7.75,
        grow: 126,
      },
      {
        header: 'Status',
        text: (quote) => STATUS_TEXTS[quote.status],
        tone: (quote) => STATUS_TONES[quote.status],
        first: true,
        minRem: long ? 6.5 : 7.5,
        wideMinRem: 8.75,
        grow: 173,
      },
      { header: 'Created by', text: (quote) => quote.createdBy.name, wideMinRem: 6.5, grow: 104 },
    ];
  });
}
