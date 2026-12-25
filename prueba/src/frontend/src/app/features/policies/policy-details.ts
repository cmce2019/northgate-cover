import { Component, computed, input } from '@angular/core';
import { RouterLink } from '@angular/router';
import { AmountPipe } from '../../shared/amount.pipe';
import { DayPipe } from '../../shared/day.pipe';
import type { Policy } from './policies-api';

@Component({
  selector: 'app-policy-details',
  imports: [AmountPipe, DayPipe, RouterLink],
  template: `
    <dl>
      <div class="figure">
        @if (policy().premiumInForce; as premium) {
          <dt>Annual premium in force today</dt>
          <dd class="premium now">{{ premium | amount }}</dd>
          @if (inForce(); as version) {
            <dd class="insured">Insured value {{ version.insuredValue | amount }}</dd>
          }
        } @else {
          <dt>Premium in force</dt>
          <dd class="insured">
            @switch (policy().noPremiumReason) {
              @case ('NOT_STARTED') {
                None. The term starts on {{ policy().termStart | day }}.
              }
              @case ('CANCELLED') {
                None. The policy is cancelled from {{ policy().cancelledFrom! | day }}.
              }
              @case ('ENDED') {
                None. The term ended on {{ policy().termEnd | day }}.
              }
              @default {
                None.
              }
            }
          </dd>
        }
      </div>
      @for (version of scheduled(); track version.number) {
        <div class="figure">
          <dt>Scheduled from {{ version.effectiveFrom | day }}</dt>
          <dd class="premium">{{ version.annualPremium | amount }}</dd>
          <dd class="insured">Insured value {{ version.insuredValue | amount }}</dd>
        </div>
      }
      <div class="first">
        <dt>Term start</dt>
        <dd>{{ policy().termStart | day }}</dd>
      </div>
      <div class="second">
        <dt>Term end</dt>
        <dd>{{ policy().termEnd | day }}</dd>
      </div>
      <div class="first">
        <dt>Quote</dt>
        <dd><a class="quote" [routerLink]="['/quotes', policy().quoteId]">Open quote</a></dd>
      </div>
      @if (policy().cancelledFrom; as date) {
        <div class="second">
          <dt>Cancelled from</dt>
          <dd>{{ date | day }}</dd>
        </div>
      }
    </dl>
  `,
  styles: `
    :host {
      display: block;
      container-type: inline-size;
    }
    dl {
      display: grid;
      grid-template-columns: repeat(auto-fill, minmax(min(100%, 8rem), 1fr));
      gap: 0.75rem 1rem;
      align-items: start;
      margin: 0;
    }
    dl > div {
      min-width: 0;
    }
    .figure {
      grid-column: 1 / -1;
    }
    /* One height of line, so that the premiums are level. */
    .premium {
      font-size: min(1.75rem, 11vw);
      line-height: min(3rem, 16vw);
    }
    .premium.now {
      font-size: min(2.5rem, 13vw);
    }
    .insured {
      font-weight: 400;
    }
    .quote {
      display: inline-block;
      padding-block: 0.5rem 0.25rem;
      font-weight: 400;
    }
    @container (min-width: 34rem) {
      dl {
        grid-template-columns: repeat(4, minmax(0, 1fr));
      }
      .figure {
        grid-column: span 2;
      }
    }
    @container (min-width: 60rem) {
      dl {
        grid-template-columns: repeat(6, minmax(0, 1fr));
        column-gap: 2rem;
      }
      .figure {
        grid-row: span 2;
      }
      .first {
        grid-column: 5;
      }
      .second {
        grid-column: 6;
      }
    }
    @media (min-width: 600px) {
      :host.card {
        padding: 1.5rem;
      }
    }
  `,
})
export class PolicyDetails {
  readonly policy = input.required<Policy>();
  /** The API says which version is in force: the page compares no dates. */
  protected readonly inForce = computed(() =>
    this.policy().versions.find((version) => version.state === 'IN_FORCE'),
  );
  /** Oldest first, like the versions. */
  protected readonly scheduled = computed(() =>
    this.policy().versions.filter((version) => version.state === 'SCHEDULED'),
  );
}
