import { Component, effect, input, output } from '@angular/core';
import { FormControl, FormGroup, ReactiveFormsModule } from '@angular/forms';
import type { ApiError } from '../../../core/errors/api-error';
import type { ReferenceData } from '../../../core/reference-data/reference-data';
import { AmountField } from '../../../shared/amount-field';
import { groupThousands } from '../../../shared/amount.pipe';
import { DayPipe } from '../../../shared/day.pipe';
import { focusInPlace } from '../../../shared/in-sight';
import { formErrors } from './form-errors';
import type { EndorsementInput, Policy } from '../policies-api';

const text = () => new FormControl('', { nonNullable: true });

/** Has no rules of its own: it sends what the agent typed and shows what the API says about it. */
@Component({
  selector: 'app-endorse-form',
  imports: [DayPipe, ReactiveFormsModule],
  template: `
    <h2>Endorse policy</h2>
    <form [formGroup]="form" (ngSubmit)="submit()">
      <p>
        <label for="insuredValue">New insured value</label>
        <input
          id="insuredValue"
          formControlName="insuredValue"
          inputmode="decimal"
          [attr.aria-invalid]="errors.invalid('insuredValue')"
          [attr.aria-describedby]="errors.describedBy('insuredValue', 'insuredValue', true)"
        />
        <span class="hint" id="insuredValue-hint">
          From {{ group(referenceData().minInsuredValue) }} to
          {{ group(referenceData().maxInsuredValue) }} euros, without thousands separators
        </span>
        @if (errors.errorOf('insuredValue'); as message) {
          <span class="field-error" id="insuredValue-error">{{ message }}</span>
        }
      </p>
      <p>
        <label for="effectiveDate">Effective date</label>
        <input
          id="effectiveDate"
          type="date"
          formControlName="effectiveDate"
          [attr.aria-invalid]="errors.invalid('effectiveDate')"
          [attr.aria-describedby]="errors.describedBy('effectiveDate', 'effectiveDate', true)"
        />
        <span class="hint" id="effectiveDate-hint">
          From {{ policy().termStart | day }} to {{ policy().termEnd | day }}, today or later ({{
            referenceData().businessTimeZone
          }})
        </span>
        @if (errors.errorOf('effectiveDate'); as message) {
          <span class="field-error" id="effectiveDate-error">{{ message }}</span>
        }
      </p>
      <p>
        <label for="reason">Reason</label>
        <textarea
          id="reason"
          formControlName="reason"
          [attr.aria-invalid]="errors.invalid('reason')"
          [attr.aria-describedby]="errors.describedBy('reason', 'reason', true)"
        ></textarea>
        <span class="hint" id="reason-hint">Do not write personal or health data.</span>
        @if (errors.errorOf('reason'); as message) {
          <span class="field-error" id="reason-error">{{ message }}</span>
        }
      </p>
      <button type="submit" [disabled]="saving()">Endorse</button>
    </form>
  `,
})
export class EndorseForm {
  readonly policy = input.required<Policy>();
  readonly referenceData = input.required<ReferenceData>();
  readonly saving = input(false);
  /** How many changes were saved. Each one empties the fields. */
  readonly saves = input(0);
  readonly error = input<ApiError>();
  readonly submitted = output<EndorsementInput>();

  protected readonly form = new FormGroup({
    insuredValue: text(),
    effectiveDate: text(),
    reason: text(),
  });
  protected readonly errors = formErrors(this.form);
  protected readonly group = groupThousands;

  constructor() {
    effect(() => {
      this.saves();
      this.form.reset();
    });
    effect(() => {
      const error = this.error();
      if (error) {
        this.errors.show(error);
      }
    });
  }

  protected submit(): void {
    this.errors.clear();
    this.submitted.emit(this.form.getRawValue());
  }
}
