import {
  ChangeDetectorRef,
  Component,
  effect,
  ElementRef,
  inject,
  input,
  output,
} from '@angular/core';
import { FormControl, FormGroup, ReactiveFormsModule } from '@angular/forms';
import { MatButton } from '@angular/material/button';
import { MatFormField, MatPrefix } from '@angular/material/form-field';
import { MatInput } from '@angular/material/input';
import { RouterLink } from '@angular/router';
import type { ApiError } from '../../../core/errors/api-error';
import { applyFieldErrors } from '../../../core/errors/field-errors';
import type { ReferenceData } from '../../../core/reference-data/reference-data';
import { AmountField } from '../../../shared/amount-field';
import { groupThousands } from '../../../shared/amount.pipe';
import type { QuoteInput } from '../quotes-api';

export type Field = keyof QuoteInput;

/** The fields with their labels, in the order of the form. */
export const FIELDS: { id: Field; label: string }[] = [
  { id: 'businessName', label: 'Business name' },
  { id: 'businessType', label: 'Business type' },
  { id: 'insuredValue', label: 'Insured value' },
  { id: 'startDate', label: 'Start date' },
];

const text = () => new FormControl('', { nonNullable: true });

/** Has no rules of its own: it sends what the agent typed and shows what the API says about it. */
@Component({
  selector: 'app-quote-form',
  imports: [MatButton, MatFormField, MatInput, MatPrefix, ReactiveFormsModule, RouterLink],
  template: `
    <form class="card roomy" [formGroup]="form" (ngSubmit)="submit()">
      <div class="split">
        <div class="pairs">
          <div class="field">
            <label for="businessName">Business name</label>
            <mat-form-field>
              <input
                matInput
                id="businessName"
                formControlName="businessName"
                [attr.aria-describedby]="describedBy('businessName')"
              />
            </mat-form-field>
            @if (errorOf('businessName'); as message) {
              <span class="field-error" id="businessName-error">{{ message }}</span>
            }
          </div>
          <div class="field">
            <label for="businessType">Business type</label>
            <mat-form-field>
              <select
                matNativeControl
                id="businessType"
                formControlName="businessType"
                [attr.aria-describedby]="describedBy('businessType')"
              >
                <option value="">Choose a type</option>
                @for (type of referenceData().businessTypes; track type.code) {
                  <option [value]="type.code">{{ type.name }}</option>
                }
              </select>
            </mat-form-field>
            @if (errorOf('businessType'); as message) {
              <span class="field-error" id="businessType-error">{{ message }}</span>
            }
          </div>
          <div class="field">
            <label for="insuredValue">Insured value</label>
            <mat-form-field>
              <span class="euro" matTextPrefix aria-hidden="true">€</span>
              <input
                matInput
                id="insuredValue"
                formControlName="insuredValue"
                inputmode="decimal"
                [attr.aria-describedby]="describedBy('insuredValue', 'insuredValue-hint')"
              />
            </mat-form-field>
            @if (errorOf('insuredValue'); as message) {
              <span class="field-error" id="insuredValue-error">{{ message }}</span>
            }
            <span class="hint" id="insuredValue-hint">
              From {{ group(referenceData().minInsuredValue) }} to
              {{ group(referenceData().maxInsuredValue) }} euros, without thousands separators
            </span>
          </div>
          <div class="field">
            <label for="startDate">Start date</label>
            <mat-form-field>
              <input
                matInput
                id="startDate"
                type="date"
                formControlName="startDate"
                [attr.aria-describedby]="describedBy('startDate', 'startDate-hint')"
              />
            </mat-form-field>
            @if (errorOf('startDate'); as message) {
              <span class="field-error" id="startDate-error">{{ message }}</span>
            }
            <span class="hint" id="startDate-hint">
              Today or up to {{ referenceData().maxStartDaysAhead }} days ahead ({{
                referenceData().businessTimeZone
              }})
            </span>
          </div>
        </div>
      </div>
      <div class="actions stack">
        <button matButton="filled" type="submit" [disabled]="saving()">Create quote</button>
        <a matButton routerLink="/quotes">Back to quotes</a>
      </div>
    </form>
  `,
  styles: `
    :host {
      display: block;
    }
    .pairs {
      display: grid;
      grid-template-columns: minmax(0, 1fr);
      column-gap: 1.5rem;
      align-items: start;
    }
    .field {
      margin-bottom: 1.75rem;
    }
    .pairs > * {
      min-width: 0;
    }
    /* Two columns of large text would be too narrow, so the width of the card counts too. */
    @media (min-width: 768px) {
      @container (min-width: 30rem) {
        .pairs {
          grid-template-columns: repeat(2, minmax(0, 1fr));
        }
      }
    }
    .euro {
      margin-right: 0.5rem;
      color: var(--mat-sys-on-surface-variant);
    }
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

  protected describedBy(field: Field, hint?: string): string | null {
    const ids = [hint, this.errorOf(field) && `${field}-error`].filter(Boolean);
    return ids.join(' ') || null;
  }

  focus(field: Field): void {
    this.host.nativeElement.querySelector<HTMLElement>(`#${field}`)?.focus();
  }

  private show(error: ApiError): void {
    applyFieldErrors(this.form, error);
    this.changes.markForCheck();
  }
}
