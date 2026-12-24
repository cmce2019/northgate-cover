import { Component, input } from '@angular/core';
import { RouterLink } from '@angular/router';
import type { ReferenceData } from '../../../core/reference-data/reference-data';
import { AmountPipe } from '../../../shared/amount.pipe';
import { DayPipe } from '../../../shared/day.pipe';
import type { QuotePage } from '../quotes-api';
import { STATUS_TEXTS } from '../status-texts';

@Component({
  selector: 'app-quote-table',
  imports: [AmountPipe, DayPipe, RouterLink],
  template: `
    <table>
      <thead>
        <tr>
          <th scope="col">Business name</th>
          <th scope="col">Business type</th>
          <th scope="col">Insured value</th>
          <th scope="col">Annual premium</th>
          <th scope="col">Start date</th>
          <th scope="col">Valid until</th>
          <th scope="col">Status</th>
          <th scope="col">Created by</th>
        </tr>
      </thead>
      <tbody>
        @for (quote of quotes(); track quote.id) {
          <tr>
            <td>
              <a [routerLink]="['/quotes', quote.id]">{{ quote.businessName }}</a>
            </td>
            <td>{{ typeName(quote.businessType) }}</td>
            <td>{{ quote.insuredValue | amount }}</td>
            <td>{{ quote.annualPremium | amount }}</td>
            <td>{{ quote.startDate | day }}</td>
            <td>{{ quote.validUntil | day }}</td>
            <td>{{ statusTexts[quote.status] }}</td>
            <td>{{ quote.createdBy.name }}</td>
          </tr>
        }
      </tbody>
    </table>
  `,
  styles: 'th, td { padding: 0.25rem 0.75rem; text-align: left; }',
})
export class QuoteTable {
  readonly quotes = input.required<QuotePage['items']>();
  readonly businessTypes = input.required<ReferenceData['businessTypes']>();

  protected readonly statusTexts = STATUS_TEXTS;

  protected typeName(code: string): string {
    return this.businessTypes().find((type) => type.code === code)?.name ?? code;
  }
}
