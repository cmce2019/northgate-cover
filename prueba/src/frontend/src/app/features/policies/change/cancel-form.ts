import { Component, effect, ElementRef, inject, input, output } from '@angular/core';
import { FormControl, FormGroup, ReactiveFormsModule } from '@angular/forms';
import { MatButton } from '@angular/material/button';
import { MatFormField } from '@angular/material/form-field';
import { MatInput } from '@angular/material/input';
import type { ApiError } from '../../../core/errors/api-error';
import type { ReferenceData } from '../../../core/reference-data/reference-data';
import { groupThousands } from '../../../shared/amount.pipe';
import { DayPipe } from '../../../shared/day.pipe';
import { focusInPlace } from '../../../shared/in-sight';
import { formErrors } from './form-errors';
import type { CancellationInput, Policy } from '../policies-api';

const text = () => new FormControl('', { nonNullable: true });

/** Like the form to endorse, it has no rules of its own. The page asks before anything is saved. */
@Component({
  selector: 'app-cancel-form',
  imports: [DayPipe, MatButton, MatFormField, MatInput, ReactiveFormsModule],
  template: `
    <h2 id="cancel-heading" tabindex="-1">Cancel policy</h2>
    <form [formGroup]="form" (ngSubmit)="submit()">
      <div class="field">
        <label for="cancellationDate">Cancellation date</label>
        <mat-form-field>
          <input
            matInput
            id="cancellationDate"
            type="date"
            formControlName="effectiveDate"
            [attr.aria-describedby]="errors.describedBy('effectiveDate', 'cancellationDate', true)"
          />
        </mat-form-field>
        <span class="hint" id="cancellationDate-hint">
          First day without cover. From {{ policy().termStart | day }} to
          {{ policy().termEnd | day }}, today or later ({{ referenceData().businessTimeZone }})
        </span>
        @if (errors.errorOf('effectiveDate'); as message) {
          <span class="field-error" id="cancellationDate-error">{{ message }}</span>
        }
      </div>
      <div class="field">
        <label for="cancellationReason">Cancellation reason</label>
        <mat-form-field>
          <textarea
            matInput
            id="cancellationReason"
            formControlName="reason"
            [attr.aria-describedby]="errors.describedBy('reason', 'cancellationReason', true)"
          ></textarea>
        </mat-form-field>
        <span class="hint" id="cancellationReason-hint">Do not write personal or health data.</span>
        @if (errors.errorOf('reason'); as message) {
          <span class="field-error" id="cancellationReason-error">{{ message }}</span>
        }
      </div>
      @if (currentValue(); as value) {
        <p class="hint">Current value: {{ group(value) }}</p>
      }
      <button matButton="outlined" class="danger block" type="submit" [disabled]="saving()">
        Review cancellation
      </button>
    </form>
  `,
})
export class CancelForm {
  readonly policy = input.required<Policy>();
  readonly referenceData = input.required<ReferenceData>();
  /** While a change is calculated or saved. */
  readonly saving = input(false);
  readonly error = input<ApiError>();
  /** The insured value of now, after a change was rejected because the policy had changed. */
  readonly currentValue = input<string>();
  readonly submitted = output<CancellationInput>();

  protected readonly form = new FormGroup({ effectiveDate: text(), reason: text() });
  protected readonly errors = formErrors(this.form);
  protected readonly group = groupThousands;
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef);

  constructor() {
    effect(() => {
      const error = this.error();
      if (error) {
        this.errors.show(error);
      }
    });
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
