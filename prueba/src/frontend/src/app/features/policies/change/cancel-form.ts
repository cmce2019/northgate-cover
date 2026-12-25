import {
  ChangeDetectorRef,
  Component,
  effect,
  ElementRef,
  inject,
  input,
  output,
  signal,
  viewChild,
} from '@angular/core';
import { FormControl, FormGroup, ReactiveFormsModule } from '@angular/forms';
import { MatButton } from '@angular/material/button';
import { MatFormField } from '@angular/material/form-field';
import { MatInput } from '@angular/material/input';
import type { ApiError } from '../../../core/errors/api-error';
import type { ReferenceData } from '../../../core/reference-data/reference-data';
import { DayPipe } from '../../../shared/day.pipe';
import { formErrors } from './form-errors';
import type { CancellationInput, Policy } from '../policies-api';

const text = () => new FormControl('', { nonNullable: true });

/**
 * Asks before it sends, because a cancellation cannot be undone. Like the form to endorse, it has no rules of its own.
 */
@Component({
  selector: 'app-cancel-form',
  imports: [DayPipe, MatButton, MatFormField, MatInput, ReactiveFormsModule],
  template: `
    <h2 id="cancel-heading" tabindex="-1">Cancel policy</h2>
    <form [formGroup]="form" (ngSubmit)="ask()">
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
      <button matButton="outlined" class="danger block" type="submit" [disabled]="saving()">
        Cancel policy
      </button>
    </form>
    <!-- Modal: the page behind cannot change while it asks, and Escape closes it. -->
    <dialog #question aria-labelledby="cancellation-question">
      <h2 id="cancellation-question">
        Cancel policy {{ policy().number }}{{ askedDate() ? ' from ' + (askedDate() | day) : '' }}?
      </h2>
      <p>This cannot be undone.</p>
      <p>Endorsements that take effect after this date will be reversed.</p>
      <div class="actions stack">
        <button matButton="outlined" type="button" (click)="question.close()">Keep policy</button>
        <button matButton="filled" class="danger" type="button" (click)="confirm()">
          Confirm cancellation
        </button>
      </div>
    </dialog>
  `,
})
export class CancelForm {
  readonly policy = input.required<Policy>();
  readonly referenceData = input.required<ReferenceData>();
  readonly saving = input(false);
  readonly error = input<ApiError>();
  readonly confirmed = output<CancellationInput>();

  protected readonly form = new FormGroup({ effectiveDate: text(), reason: text() });
  protected readonly errors = formErrors(this.form);
  /** The date that the question names. Empty when none was typed. */
  protected readonly askedDate = signal('');

  private readonly question = viewChild.required<ElementRef<HTMLDialogElement>>('question');
  private readonly changes = inject(ChangeDetectorRef);

  constructor() {
    effect(() => {
      const error = this.error();
      if (error) {
        this.errors.show(error);
      }
    });
  }

  protected ask(): void {
    this.askedDate.set(this.form.controls.effectiveDate.value);
    // The question has its name before it opens, so that it is announced with it.
    this.changes.detectChanges();
    this.question().nativeElement.showModal();
  }

  protected confirm(): void {
    this.question().nativeElement.close();
    this.errors.clear();
    this.confirmed.emit(this.form.getRawValue());
  }
}
