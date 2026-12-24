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
import { focusInPlace } from '../../../shared/in-sight';
import type { ReviewInput } from '../quotes-api';

/** Has no rules of its own: the API checks the comment. */
@Component({
  selector: 'app-review-form',
  imports: [ReactiveFormsModule],
  template: `
    <form [formGroup]="form">
      <p>
        <label for="comment">Comment</label>
        <textarea
          id="comment"
          formControlName="comment"
          rows="4"
          [attr.aria-invalid]="message() ? true : null"
          [attr.aria-describedby]="message() ? 'comment-hint comment-error' : 'comment-hint'"
        ></textarea>
        <span class="hint" id="comment-hint">Do not write personal or health data.</span>
        @if (message(); as text) {
          <span class="field-error" id="comment-error">{{ text }}</span>
        }
      </p>
      <button type="button" [disabled]="saving()" (click)="decide('APPROVED')">Approve</button>
      <button type="button" [disabled]="saving()" (click)="decide('REJECTED')">Reject</button>
    </form>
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
      () => this.host.nativeElement.querySelector<HTMLElement>('[aria-invalid="true"]')?.focus(),
      { injector: this.injector },
    );
  }
}
