import { Component, input, output } from '@angular/core';
import { MatButton } from '@angular/material/button';
import { AmountPipe } from '../../shared/amount.pipe';
import { DayPipe } from '../../shared/day.pipe';

/** What an agent confirms to turn a quote into a policy. */
@Component({
  selector: 'app-issue-panel',
  imports: [AmountPipe, DayPipe, MatButton],
  template: `
    <section class="card roomy" aria-labelledby="issue-heading">
      <h2 id="issue-heading">Issue policy</h2>
      <ul class="lines">
        <li>
          <span>First day with cover</span> <strong>{{ startDate() | day }}</strong>
        </li>
        <li>
          <span>Annual premium</span> <strong>{{ premium() | amount }}</strong>
        </li>
      </ul>
      <p class="note">After issue, you can only change the insured value or cancel the policy.</p>
      <div class="actions stack">
        <button matButton="filled" type="button" [disabled]="saving()" (click)="issued.emit()">
          Issue policy
        </button>
      </div>
    </section>
  `,
  styles: `
    :host {
      display: block;
    }
    .lines {
      margin: 0 0 1rem;
      padding: 0;
      list-style: none;
    }
    li {
      display: flex;
      flex-wrap: wrap;
      justify-content: space-between;
      column-gap: 1rem;
      padding: 0.625rem 0;
      border-top: 1px solid var(--mat-sys-outline-variant);
    }
    li:last-child {
      border-bottom: 1px solid var(--mat-sys-outline-variant);
    }
  `,
})
export class IssuePanel {
  readonly startDate = input.required<string>();
  readonly premium = input.required<string>();
  readonly saving = input(false);
  readonly issued = output();
}
