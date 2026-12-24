import { Component, input } from '@angular/core';
import { AmountPipe } from '../../shared/amount.pipe';
import { DateTimePipe } from '../../shared/date-time.pipe';
import { DayPipe } from '../../shared/day.pipe';
import type { Policy } from './policies-api';
import { MOVEMENT_TEXTS, VERSION_STATE_TEXTS } from './policy-texts';

@Component({
  selector: 'app-policy-history',
  imports: [AmountPipe, DateTimePipe, DayPipe],
  template: `
    <div class="card">
      <h2 id="versions-heading">Versions</h2>
      <div class="scroll" tabindex="0" role="region" aria-labelledby="versions-heading">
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
                <td class="date">{{ version.effectiveFrom | day }}</td>
                <td class="amount">{{ version.insuredValue | amount }}</td>
                <td class="amount">{{ version.annualPremium | amount }}</td>
                <td>{{ versionStateTexts[version.state] }}</td>
              </tr>
            }
          </tbody>
        </table>
      </div>
    </div>
    <div class="card">
      <h2 id="movements-heading">Premium movements</h2>
      <div class="scroll" tabindex="0" role="region" aria-labelledby="movements-heading">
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
                <td class="date">{{ movement.effectiveDate | day }}</td>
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
    </div>
  `,
  styles: `
    :host {
      display: block;
    }
    /*
     * A shadow at each edge that has more to see. The two covers move with the content and hide the shadow of an edge
     * that has nothing behind it.
     */
    .scroll {
      --cover: var(--mat-sys-surface-container-lowest);
      --shadow: color-mix(in srgb, var(--mat-sys-scrim) 35%, transparent);
      container-type: inline-size;
      overflow-x: auto;
      background:
        linear-gradient(to right, var(--cover) 50%, transparent) left / 2rem 100% no-repeat local,
        linear-gradient(to left, var(--cover) 50%, transparent) right / 2rem 100% no-repeat local,
        linear-gradient(to right, var(--shadow), transparent) left / 1rem 100% no-repeat,
        linear-gradient(to left, var(--shadow), transparent) right / 1rem 100% no-repeat;
    }
    table {
      width: 100%;
      border-collapse: collapse;
    }
    th,
    td {
      padding: 0.5rem 0.375rem;
      border-bottom: 1px solid var(--mat-sys-outline-variant);
      text-align: left;
      vertical-align: top;
    }
    th {
      background: var(--mat-sys-surface-container);
    }
    .amount {
      text-align: right;
    }
    /* Not after the minus of an amount. */
    td.amount {
      white-space: nowrap;
    }
    /* In a box this narrow the table scrolls anyway: a date stays in one line. */
    @container (max-width: 30rem) {
      td.date {
        white-space: nowrap;
      }
    }
    .reason {
      min-width: 9rem;
      white-space: pre-wrap;
    }
  `,
})
export class PolicyHistory {
  readonly policy = input.required<Policy>();

  protected readonly versionStateTexts = VERSION_STATE_TEXTS;
  protected readonly movementTexts = MOVEMENT_TEXTS;
}
