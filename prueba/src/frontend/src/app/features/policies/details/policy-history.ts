import { Component, computed, input } from '@angular/core';
import { AmountPipe } from '../../../shared/amount.pipe';
import { DateTimePipe } from '../../../shared/date-time.pipe';
import { DayPipe } from '../../../shared/day.pipe';
import type { Policy } from '../policies-api';
import { versionStates } from '../change/policy-state';
import { MOVEMENT_TEXTS } from '../policy-texts';

@Component({
  selector: 'app-policy-history',
  imports: [AmountPipe, DateTimePipe, DayPipe],
  template: `
    <h2 id="versions-heading">Versions</h2>
    <div class="scroll">
      <table aria-labelledby="versions-heading">
        <thead>
          <tr>
            <th scope="col">Version</th>
            <th scope="col">From</th>
            <th scope="col" class="amount">Insured value</th>
            <th scope="col" class="amount">Annual premium</th>
            <th scope="col">State</th>
          </tr>
        </thead>
        <tbody>
          @for (version of policy().versions; track version.number) {
            <tr>
              <td>{{ version.number }}</td>
              <td>{{ version.effectiveFrom | day }}</td>
              <td class="amount">{{ version.insuredValue | amount }}</td>
              <td class="amount">{{ version.annualPremium | amount }}</td>
              <td>{{ states()[$index] }}</td>
            </tr>
          }
        </tbody>
      </table>
    </div>
    <h2 id="movements-heading">Premium movements</h2>
    <div class="scroll">
      <table aria-labelledby="movements-heading">
        <thead>
          <tr>
            <th scope="col">Type</th>
            <th scope="col">Effective date</th>
            <th scope="col" class="amount">Amount</th>
            <th scope="col">Reason</th>
            <th scope="col">Recorded by</th>
            <th scope="col">Recorded on</th>
          </tr>
        </thead>
        <tbody>
          @for (movement of policy().movements; track movement.id) {
            <tr>
              <td>{{ movementTexts[movement.type] }}</td>
              <td>{{ movement.effectiveDate | day }}</td>
              <td class="amount">{{ movement.amount | amount }}</td>
              <!-- Bound, so that no space of the template shows next to the line breaks of the reason. -->
              <td class="reason" [textContent]="movement.reason"></td>
              <td>{{ movement.recordedBy.name }}</td>
              <td>{{ movement.recordedAt | dateTime }}</td>
            </tr>
          }
        </tbody>
      </table>
    </div>
  `,
  styles: `
    .scroll {
      overflow-x: auto;
    }
    th,
    td {
      padding: 0.25rem 0.75rem;
      text-align: left;
      vertical-align: top;
    }
    .amount {
      text-align: right;
      white-space: nowrap;
    }
    .reason {
      min-width: 16rem;
      white-space: pre-wrap;
    }
  `,
})
export class PolicyHistory {
  readonly policy = input.required<Policy>();

  protected readonly states = computed(() => versionStates(this.policy()));
  protected readonly movementTexts = MOVEMENT_TEXTS;
}
