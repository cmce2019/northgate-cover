import { Component, computed, input } from '@angular/core';
import { RouterLink } from '@angular/router';
import type { ReferenceData } from '../../../core/reference-data/reference-data';
import { AmountPipe } from '../../../shared/amount.pipe';
import { DayPipe } from '../../../shared/day.pipe';
import type { Policy } from '../policies-api';
import { versionStates } from '../change/policy-state';

const MOVEMENT_TEXTS: Record<Policy['movements'][number]['type'], string> = {
  ISSUE: 'Issue',
  ENDORSEMENT: 'Endorsement',
  CANCELLATION: 'Cancellation',
};

const STATUS_TEXTS: Record<Policy['status'], string> = {
  ACTIVE: 'Active',
  CANCELLED: 'Cancelled',
  EXPIRED: 'Expired',
};

@Component({
  selector: 'app-policy-details',
  imports: [AmountPipe, DayPipe, RouterLink],
  template: `
    <dl>
      <dt>Business name</dt>
      <dd>{{ policy().businessName }}</dd>
      <dt>Business type</dt>
      <dd>{{ typeName() }}</dd>
      <dt>Status</dt>
      <dd>{{ statusText() }}</dd>
      @if (policy().cancelledFrom; as date) {
        <dt>Cancelled from</dt>
        <dd>{{ date | day }}</dd>
      }
      <dt>Term start</dt>
      <dd>{{ policy().termStart | day }}</dd>
      <dt>Term end</dt>
      <dd>{{ policy().termEnd | day }}</dd>
      @if (newest(); as version) {
        <dt>Insured value</dt>
        <dd>{{ version.insuredValue | amount }}</dd>
        <dt>Annual premium</dt>
        <dd>{{ version.annualPremium | amount }}</dd>
      }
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
      @if (scheduled().length) {
        <dt>Scheduled premium</dt>
        @for (version of scheduled(); track version.number) {
          <dd>{{ version.annualPremium | amount }} from {{ version.effectiveFrom | day }}</dd>
        }
      }
      @if (latestMovement(); as movement) {
        <dt>Latest movement</dt>
        <dd>
          {{ movementText() }}, {{ movement.effectiveDate | day }}, {{ movement.amount | amount }}
        </dd>
      }
      <dt>Quote</dt>
      <dd><a [routerLink]="['/quotes', policy().quoteId]">Open quote</a></dd>
    </dl>
  `,
})
export class PolicyDetails {
  readonly policy = input.required<Policy>();
  readonly businessTypes = input.required<ReferenceData['businessTypes']>();

  protected readonly typeName = computed(
    () =>
      this.businessTypes().find((type) => type.code === this.policy().businessType)?.name ??
      this.policy().businessType,
  );
  protected readonly statusText = computed(() => STATUS_TEXTS[this.policy().status]);
  /** The API sends the versions oldest first. A reversed one no longer says what is insured. */
  protected readonly newest = computed(() =>
    this.policy()
      .versions.filter((version) => !version.reversed)
      .at(-1),
  );
  /** Oldest first, like the versions. */
  protected readonly scheduled = computed(() => {
    const states = versionStates(this.policy());
    return this.policy().versions.filter((_, index) => states[index] === 'Scheduled');
  });
  /** The API sends the movements in the order they were recorded. */
  protected readonly latestMovement = computed(() => this.policy().movements.at(-1));
  protected readonly movementText = computed(() => {
    const movement = this.latestMovement();
    return movement && MOVEMENT_TEXTS[movement.type];
  });
}
