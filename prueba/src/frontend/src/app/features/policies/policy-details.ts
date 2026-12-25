import { Component, computed, input } from '@angular/core';
import { RouterLink } from '@angular/router';
import { AmountPipe } from '../../shared/amount.pipe';
import { DayPipe } from '../../shared/day.pipe';
import type { Policy } from './policies-api';
import { MOVEMENT_TEXTS } from './policy-texts';

@Component({
  selector: 'app-policy-details',
  imports: [AmountPipe, DayPipe, RouterLink],
  template: `
    <dl class="summary">
      <div>
        <dt>Term start</dt>
        <dd>{{ policy().termStart | day }}</dd>
      </div>
      <div>
        <dt>Term end</dt>
        <dd>{{ policy().termEnd | day }}</dd>
      </div>
      @if (newest(); as version) {
        <div>
          <dt>Insured value</dt>
          <dd>{{ version.insuredValue | amount }}</dd>
        </div>
        <div>
          <dt>Annual premium</dt>
          <dd>{{ version.annualPremium | amount }}</dd>
        </div>
      }
      <div class="wide" [class.premium]="policy().premiumInForce">
        <dt>Premium in force</dt>
        <dd>
          @if (policy().premiumInForce; as premium) {
            {{ premium | amount }}
          } @else {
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
          }
        </dd>
      </div>
      @if (scheduled().length) {
        <div class="wide">
          <dt>Scheduled premium</dt>
          @for (version of scheduled(); track version.number) {
            <dd>{{ version.annualPremium | amount }} from {{ version.effectiveFrom | day }}</dd>
          }
        </div>
      }
      @if (latestMovement(); as movement) {
        <div class="wide">
          <dt>Latest movement</dt>
          <dd>
            {{ movementText() }}, {{ movement.effectiveDate | day }}, {{ movement.amount | amount }}
          </dd>
        </div>
      }
      <div>
        <dt>Quote</dt>
        <dd><a [routerLink]="['/quotes', policy().quoteId]">Open quote</a></dd>
      </div>
      @if (policy().cancelledFrom; as date) {
        <div>
          <dt>Cancelled from</dt>
          <dd>{{ date | day }}</dd>
        </div>
      }
    </dl>
  `,
})
export class PolicyDetails {
  readonly policy = input.required<Policy>();
  /** The API sends the versions oldest first. A reversed one no longer says what is insured. */
  protected readonly newest = computed(() =>
    this.policy()
      .versions.filter((version) => version.state !== 'REVERSED')
      .at(-1),
  );
  /** Oldest first, like the versions. */
  protected readonly scheduled = computed(() =>
    this.policy().versions.filter((version) => version.state === 'SCHEDULED'),
  );
  /** The API sends the movements in the order they were recorded. */
  protected readonly latestMovement = computed(() => this.policy().movements.at(-1));
  protected readonly movementText = computed(() => {
    const movement = this.latestMovement();
    return movement && MOVEMENT_TEXTS[movement.type];
  });
}
