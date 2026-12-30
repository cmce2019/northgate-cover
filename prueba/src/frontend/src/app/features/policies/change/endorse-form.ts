import { Component, effect, ElementRef, inject, input, output } from '@angular/core';
import { FormControl, FormGroup, ReactiveFormsModule } from '@angular/forms';
import { MatButton } from '@angular/material/button';
import { MatFormField, MatPrefix } from '@angular/material/form-field';
import { MatInput } from '@angular/material/input';
import type { ApiError } from '../../../core/errors/api-error';
import { formErrors } from '../../../core/errors/form-errors';
import type { ReferenceData } from '../../../core/reference-data/reference-data';
import { AmountField } from '../../../shared/amount-field';
import { groupThousands } from '../../../shared/amount.pipe';
import { DayPipe } from '../../../shared/day.pipe';
import { focusInPlace } from '../../../shared/in-sight';
import type { EndorsementInput, Policy } from '../policies-api';

const text = () => new FormControl('', { nonNullable: true });

/** Has no rules of its own: it sends what the agent typed and shows what the API says about it. */
@Component({
  selector: 'app-endorse-form',
  imports: [
    AmountField,
    DayPipe,
    MatButton,
    MatFormField,
    MatInput,
    MatPrefix,
    ReactiveFormsModule,
  ],
  template: `
    <h2 id="endorse-heading" tabindex="-1">Endorse policy</h2>
    <form [formGroup]="form" (ngSubmit)="submit()">
      <div class="field">
        <label for="insuredValue">New insured value</label>
        <mat-form-field>
          <span class="euro" matTextPrefix aria-hidden="true">€</span>
          <input
            matInput
            appAmountField
            id="insuredValue"
            formControlName="insuredValue"
            inputmode="decimal"
            [attr.aria-describedby]="describedValue()"
          />
        </mat-form-field>
        <span class="hint" id="insuredValue-hint">
          From {{ group(referenceData().minInsuredValue) }} to
          {{ group(referenceData().maxInsuredValue) }} euros
        </span>
        @if (latestValue(); as value) {
          <span class="hint" id="insuredValue-latest">{{ value }}</span>
        }
        @if (errors.errorOf('insuredValue'); as message) {
          <span class="field-error" id="insuredValue-error">{{ message }}</span>
        }
      </div>
      <div class="field">
        <label for="effectiveDate">Effective date</label>
        <mat-form-field>
          <input
            matInput
            id="effectiveDate"
            type="date"
            formControlName="effectiveDate"
            [attr.aria-describedby]="errors.describedBy('effectiveDate', 'effectiveDate', true)"
          />
        </mat-form-field>
        <span class="hint" id="effectiveDate-hint">
          From {{ policy().termStart | day }} to {{ policy().termEnd | day }}, today or later ({{
            referenceData().businessTimeZone
          }})
        </span>
        @if (errors.errorOf('effectiveDate'); as message) {
          <span class="field-error" id="effectiveDate-error">{{ message }}</span>
        }
      </div>
      <div class="field">
        <label for="reason">Reason</label>
        <mat-form-field>
          <textarea
            matInput
            id="reason"
            formControlName="reason"
            [attr.aria-describedby]="errors.describedBy('reason', 'reason', true)"
          ></textarea>
        </mat-form-field>
        <span class="hint" id="reason-hint">Do not write personal or health data.</span>
        @if (errors.errorOf('reason'); as message) {
          <span class="field-error" id="reason-error">{{ message }}</span>
        }
      </div>
      <button matButton="filled" class="block" type="submit" [disabled]="saving()">
        Review change
      </button>
    </form>
  `,
})
export class EndorseForm {
  readonly policy = input.required<Policy>();
  readonly referenceData = input.required<ReferenceData>();
  /** While a change is calculated or saved. */
  readonly saving = input(false);
  readonly error = input<ApiError>();
  /** The newest insured value, after a change was rejected because the policy had changed. */
  readonly latestValue = input<string>();
  readonly submitted = output<EndorsementInput>();

  protected readonly form = new FormGroup({
    insuredValue: text(),
    effectiveDate: text(),
    reason: text(),
  });
  protected readonly errors = formErrors(this.form);
  protected readonly group = groupThousands;
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef);

  constructor() {
    effect(() => {
      const error = this.error();
      if (error) {
        this.errors.show(error);
        this.errors.focusFirst();
      }
    });
  }

  /** The hint, the newest insured value and the error. */
  protected describedValue(): string {
    const ids = String(this.errors.describedBy('insuredValue', 'insuredValue', true)).split(' ');
    if (this.latestValue()) {
      ids.splice(1, 0, 'insuredValue-latest');
    }
    return ids.join(' ');
  }

  /** After its change is saved. */
  empty(): void {
    this.form.reset();
  }

  /** For the focus, when the question that the button opened is closed. */
  focusReview(): void {
    const button = this.host.nativeElement.querySelector<HTMLElement>('button[type=submit]');
    if (button) {
      focusInPlace(button);
    }
  }

  protected submit(): void {
    this.errors.clear();
    this.submitted.emit(this.form.getRawValue());
  }
}
