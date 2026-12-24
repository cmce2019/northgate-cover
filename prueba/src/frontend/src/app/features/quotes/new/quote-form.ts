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
import { AmountField } from '../../../shared/amount-field';
import { groupThousands } from '../../../shared/amount.pipe';
import type { QuoteInput } from '../quotes-api';

type Field = keyof QuoteInput;

const text = () => new FormControl('', { nonNullable: true });

/** Has no rules of its own: it sends what the agent typed and shows what the API says about it. */
@Component({
  selector: 'app-quote-form',
  imports: [ReactiveFormsModule],
  template: `
    <form [formGroup]="form" (ngSubmit)="submit()">
      <p>
        <label for="businessName">Business name</label>
        <input
          id="businessName"
          formControlName="businessName"
          [attr.aria-invalid]="invalid('businessName')"
          [attr.aria-describedby]="describedBy('businessName')"
        />
        @if (errorOf('businessName'); as message) {
          <span class="field-error" id="businessName-error">{{ message }}</span>
        }
      </p>
      <p>
        <label for="businessType">Business type</label>
        <select
          id="businessType"
          formControlName="businessType"
          [attr.aria-invalid]="invalid('businessType')"
          [attr.aria-describedby]="describedBy('businessType')"
        >
          <option value="">Choose a type</option>
          @for (type of referenceData().businessTypes; track type.code) {
            <option [value]="type.code">{{ type.name }}</option>
          }
        </select>
        @if (errorOf('businessType'); as message) {
          <span class="field-error" id="businessType-error">{{ message }}</span>
        }
      </p>
      <p>
        <label for="insuredValue">Insured value</label>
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
        <label for="startDate">Start date</label>
        <input
          id="startDate"
          type="date"
          formControlName="startDate"
          [attr.aria-invalid]="invalid('startDate')"
          [attr.aria-describedby]="describedBy('startDate', 'startDate-hint')"
        />
        <span class="hint" id="startDate-hint">
          Today or up to {{ referenceData().maxStartDaysAhead }} days ahead ({{
            referenceData().businessTimeZone
          }})
        </span>
        @if (errorOf('startDate'); as message) {
          <span class="field-error" id="startDate-error">{{ message }}</span>
        }
      </p>
      <button type="submit" [disabled]="saving()">Create quote</button>
    </form>
  `,
})
export class QuoteForm {
  readonly referenceData = input.required<ReferenceData>();
  readonly saving = input(false);
  readonly error = input<ApiError>();
  readonly submitted = output<QuoteInput>();

  protected readonly form = new FormGroup({
    businessName: text(),
    businessType: text(),
    insuredValue: text(),
    startDate: text(),
  });
  protected readonly group = groupThousands;

  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef);
  private readonly injector = inject(Injector);
  private readonly changes = inject(ChangeDetectorRef);

  constructor() {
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
