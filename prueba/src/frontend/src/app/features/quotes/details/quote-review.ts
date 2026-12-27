import { Component, computed, ElementRef, input, viewChild } from '@angular/core';
import type { ReferenceData } from '../../../core/reference-data/reference-data';
import { AmountPipe } from '../../../shared/amount.pipe';
import { DateTimePipe } from '../../../shared/date-time.pipe';
import { focusInPlace } from '../../../shared/in-sight';
import type { Quote } from '../quotes-api';

const DECISION_TEXTS: Record<NonNullable<Quote['review']>['decision'], string> = {
  APPROVED: 'Approved',
  REJECTED: 'Rejected',
};

/** Why a quote needs a review, and what was decided. */
@Component({
  selector: 'app-quote-review',
  imports: [AmountPipe, DateTimePipe],
  template: `
    <section class="card roomy" aria-labelledby="review-heading">
      <h2 #heading id="review-heading" tabindex="-1">Review</h2>
      <div class="reasons">
        <strong>Why it needs a review</strong>
        <ul>
          @for (reason of quote().reviewReasons; track reason.code) {
            <li>
              @if (reason.code === 'HIGH_VALUE') {
                Insured value above {{ reason.threshold | amount }}
              } @else {
                {{ typeName() }} with an insured value above {{ reason.threshold | amount }}
              }
            </li>
          }
        </ul>
      </div>
      @if (quote().status === 'PENDING_REVIEW') {
        <p>Another agent must review this quote before a policy can be issued.</p>
      }
      @if (quote().review; as review) {
        <dl class="summary">
          <div>
            <dt>Decision</dt>
            <dd>{{ decisionTexts[review.decision] }}</dd>
          </div>
          <div>
            <dt>Reviewed by</dt>
            <dd>{{ review.reviewedBy.name }}</dd>
          </div>
          <div>
            <dt>Reviewed on</dt>
            <dd>{{ review.reviewedAt | dateTime }}</dd>
          </div>
          <div class="wide">
            <dt>Comment</dt>
            <dd class="comment" [textContent]="review.comment"></dd>
          </div>
        </dl>
      }
      <ng-content />
    </section>
  `,
  styles: `
    :host {
      display: block;
    }
    .reasons {
      margin-bottom: 1rem;
      padding: 0.75rem min(0.875rem, 4vw);
      background: var(--app-reasons-container);
      border: 1px solid var(--app-waiting-border);
      border-radius: 0.5rem;
    }
    ul {
      margin: 0;
      padding: 0;
      list-style: none;
    }
    .summary {
      margin-bottom: 1rem;
    }
    .comment {
      white-space: pre-wrap;
    }
  `,
})
export class QuoteReview {
  readonly quote = input.required<Quote>();
  readonly businessTypes = input.required<ReferenceData['businessTypes']>();

  private readonly heading = viewChild.required<ElementRef<HTMLElement>>('heading');

  protected readonly decisionTexts = DECISION_TEXTS;
  protected readonly typeName = computed(
    () =>
      this.businessTypes().find((type) => type.code === this.quote().businessType)?.name ??
      this.quote().businessType,
  );

  focus(): void {
    focusInPlace(this.heading().nativeElement);
  }
}
