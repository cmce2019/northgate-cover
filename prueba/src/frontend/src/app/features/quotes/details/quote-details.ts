import { Component, computed, input } from '@angular/core';
import { RouterLink } from '@angular/router';
import type { ReferenceData } from '../../../core/reference-data/reference-data';
import { AmountPipe } from '../../../shared/amount.pipe';
import { DayPipe } from '../../../shared/day.pipe';
import type { Quote } from '../quotes-api';

const STATUS_TEXTS: Record<Quote['status'], string> = {
  READY: 'Ready',
  PENDING_REVIEW: 'Waiting for review',
  REJECTED: 'Rejected',
  EXPIRED: 'Expired',
  ISSUED: 'Issued',
};

@Component({
  selector: 'app-quote-details',
  imports: [AmountPipe, DayPipe, RouterLink],
  template: `
    <dl>
      <dt>Business name</dt>
      <dd>{{ quote().businessName }}</dd>
      <dt>Business type</dt>
      <dd>{{ typeName() }}</dd>
      <dt>Insured value</dt>
      <dd>{{ quote().insuredValue | amount }}</dd>
      <dt>Start date</dt>
      <dd>{{ quote().startDate | day }}</dd>
      <dt>Annual premium</dt>
      <dd>{{ quote().annualPremium | amount }}</dd>
      <dt>Valid until</dt>
      <dd>{{ quote().validUntil | day }}</dd>
      <dt>Status</dt>
      <dd>{{ statusText() }}</dd>
      <dt>Created by</dt>
      <dd>{{ quote().createdBy.name }}</dd>
      @if (quote().policy; as policy) {
        <dt>Policy</dt>
        <dd>
          <a [routerLink]="['/policies', policy.id]">{{ policy.number }}</a>
        </dd>
      }
    </dl>
  `,
})
export class QuoteDetails {
  readonly quote = input.required<Quote>();
  readonly businessTypes = input.required<ReferenceData['businessTypes']>();

  protected readonly typeName = computed(
    () =>
      this.businessTypes().find((type) => type.code === this.quote().businessType)?.name ??
      this.quote().businessType,
  );
  protected readonly statusText = computed(() => STATUS_TEXTS[this.quote().status]);
}
