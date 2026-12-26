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
import { MatButton } from '@angular/material/button';
import { MatFormField } from '@angular/material/form-field';
import { MatInput } from '@angular/material/input';
import type { ApiError } from '../../../core/errors/api-error';
import { applyFieldErrors } from '../../../core/errors/field-errors';
import { focusInPlace } from '../../../shared/in-sight';
import type { ReviewInput } from '../quotes-api';

/** Has no rules of its own: the API checks the comment. */
@Component({
  selector: 'app-review-form',
  imports: [MatButton, MatFormField, MatInput, ReactiveFormsModule],
  template: `
    <form [formGroup]="form">
      <div class="field">
        <label for="comment">Comment</label>
        <mat-form-field>
          <textarea
            matInput
            id="comment"
            formControlName="comment"
            rows="4"
            [attr.aria-describedby]="message() ? 'comment-hint comment-error' : 'comment-hint'"
          ></textarea>
        </mat-form-field>
        <span class="hint" id="comment-hint">Do not write personal or health data.</span>
        @if (message(); as text) {
          <span class="field-error" id="comment-error">{{ text }}</span>
        }
      </div>
      <p class="note">Your decision is final. If you reject, the agent must create a new quote.</p>
      <div class="actions stack">
        <button matButton="filled" type="button" [disabled]="saving()" (click)="decide('APPROVED')">
          Approve
        </button>
        <button
          matButton="outlined"
          class="danger"
          type="button"
          [disabled]="saving()"
          (click)="decide('REJECTED')"
        >
          Reject
        </button>
      </div>
    </form>
  `,
  styles: `
    .field {
      margin-bottom: 1rem;
    }
  `,
})
export class ReviewForm {
  readonly saving = input(false);
  readonly error = input<ApiError>();
  readonly decided = output<ReviewInput>();

  protected readonly form = new FormGroup({
    comment: new FormControl('', { nonNullable: true }),
  });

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

  protected message(): string | undefined {
    return this.form.controls.comment.errors?.['api'];
  }

  protected decide(decision: ReviewInput['decision']): void {
    // Removes the error of the last answer.
    this.form.controls.comment.updateValueAndValidity();
    this.decided.emit({ decision, comment: this.form.controls.comment.value });
  }

  private show(error: ApiError): void {
    applyFieldErrors(this.form, error);
    this.changes.markForCheck();
    afterNextRender(
      () => {
        const field = this.host.nativeElement.querySelector<HTMLElement>('[aria-invalid="true"]');
        if (field) {
          // With its label, its hint and its error.
          focusInPlace(field, field.closest<HTMLElement>('.field') ?? field);
        }
      },
      { injector: this.injector },
    );
  }
}
