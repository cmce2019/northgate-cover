import {
  afterNextRender,
  ChangeDetectorRef,
  Component,
  effect,
  ElementRef,
  inject,
  Injector,
  input,
  output,
} from '@angular/core';
import { FormControl, FormGroup, ReactiveFormsModule } from '@angular/forms';
import type { ApiError } from '../../../core/errors/api-error';
import { applyFieldErrors } from '../../../core/errors/field-errors';
import type { ReferenceData } from '../../../core/reference-data/reference-data';
import { groupThousands } from '../../../shared/amount.pipe';
import { DayPipe } from '../../../shared/day.pipe';
import type { EndorsementInput, Policy } from '../policies-api';

type Field = keyof EndorsementInput;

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
          [attr.aria-invalid]="invalid('insuredValue')"
          [attr.aria-describedby]="describedBy('insuredValue', 'insuredValue-hint')"
        />
        <span class="hint" id="insuredValue-hint">
          From {{ group(referenceData().minInsuredValue) }} to
          {{ group(referenceData().maxInsuredValue) }} euros, without thousands separators
        </span>
        @if (errorOf('insuredValue'); as message) {
          <span class="field-error" id="insuredValue-error">{{ message }}</span>
        }
      </p>
      <p>
        <label for="effectiveDate">Effective date</label>
        <input
          id="effectiveDate"
          type="date"
          formControlName="effectiveDate"
          [attr.aria-invalid]="invalid('effectiveDate')"
          [attr.aria-describedby]="describedBy('effectiveDate', 'effectiveDate-hint')"
        />
        <span class="hint" id="effectiveDate-hint">
          From {{ policy().termStart | day }} to {{ policy().termEnd | day }}, today or later ({{
            referenceData().businessTimeZone
          }})
        </span>
        @if (errorOf('effectiveDate'); as message) {
          <span class="field-error" id="effectiveDate-error">{{ message }}</span>
        }
      </p>
      <p>
        <label for="reason">Reason</label>
        <textarea
          id="reason"
          formControlName="reason"
          [attr.aria-invalid]="invalid('reason')"
          [attr.aria-describedby]="describedBy('reason')"
        ></textarea>
        @if (errorOf('reason'); as message) {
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
  protected readonly group = groupThousands;

  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef);
  private readonly injector = inject(Injector);
  private readonly changes = inject(ChangeDetectorRef);

  constructor() {
    effect(() => {
      this.saves();
      this.form.reset();
    });
    effect(() => {
      const error = this.error();
      if (error) {
        this.show(error);
      }
    });
  }

  protected submit(): void {
    // Removes the errors of the last answer.
    Object.values(this.form.controls).forEach((control) => control.updateValueAndValidity());
    this.submitted.emit(this.form.getRawValue());
  }

  protected errorOf(field: Field): string | undefined {
    return this.form.controls[field].errors?.['api'];
  }

  protected invalid(field: Field): true | null {
    return this.errorOf(field) ? true : null;
  }

  protected describedBy(field: Field, hint?: string): string | null {
    const ids = [hint, this.errorOf(field) && `${field}-error`].filter(Boolean);
    return ids.join(' ') || null;
  }

  private show(error: ApiError): void {
    applyFieldErrors(this.form, error);
    this.changes.markForCheck();
    afterNextRender(
      () => this.host.nativeElement.querySelector<HTMLElement>('[aria-invalid="true"]')?.focus(),
      { injector: this.injector },
    );
  }
}
