import { Component, computed, input } from '@angular/core';
import { RouterLink } from '@angular/router';
import type { ReferenceData } from '../../core/reference-data/reference-data';
import { AmountPipe } from '../../shared/amount.pipe';
import { DayPipe } from '../../shared/day.pipe';
import type { Quote } from './quotes-api';

@Component({
  selector: 'app-quote-details',
  imports: [AmountPipe, DayPipe, RouterLink],
  template: `
    <dl class="summary">
      <div>
        <dt>Business type</dt>
        <dd>{{ typeName() }}</dd>
      </div>
      <div>
        <dt>Insured value</dt>
        <dd>{{ quote().insuredValue | amount }}</dd>
      </div>
      <div>
        <dt>Start date</dt>
        <dd>{{ quote().startDate | day }}</dd>
      </div>
      <div class="premium wide">
        <dt>Annual premium</dt>
        <dd>{{ quote().annualPremium | amount }}</dd>
      </div>
      <div>
        <dt>Valid until</dt>
        <dd>{{ quote().validUntil | day }}</dd>
      </div>
      <div>
        <dt>Created by</dt>
        <dd>{{ quote().createdBy.name }}</dd>
      </div>
      @if (quote().policy; as policy) {
        <div>
          <dt>Policy</dt>
          <dd>
            <a [routerLink]="['/policies', policy.id]">{{ policy.number }}</a>
          </dd>
        </div>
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
}
