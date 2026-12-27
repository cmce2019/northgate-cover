import { afterNextRender, ChangeDetectorRef, ElementRef, inject, Injector } from '@angular/core';
import type { AbstractControl, FormControl, FormGroup } from '@angular/forms';
import type { ApiError } from '../../../core/errors/api-error';
import { applyFieldErrors } from '../../../core/errors/field-errors';
import { focusInPlace } from '../../../shared/in-sight';

/**
 * The errors of the API next to the fields of a form, for both forms of a policy. To be called while the component is
 * created.
 */
export function formErrors<Field extends string>(
  form: FormGroup<Record<Field, FormControl<string>>>,
) {
  const host = inject<ElementRef<HTMLElement>>(ElementRef);
  const injector = inject(Injector);
  const changes = inject(ChangeDetectorRef);
  const errorOf = (field: Field): string | undefined => form.controls[field].errors?.['api'];
  return {
    errorOf,
    invalid: (field: Field): true | null => (errorOf(field) ? true : null),
    /** The hint and the error of the field, whose ids start with the id of its input. */
    describedBy: (field: Field, id: string, hint = false): string | null => {
      const ids = [hint && `${id}-hint`, errorOf(field) && `${id}-error`].filter(Boolean);
      return ids.join(' ') || null;
    },
    /** Removes the errors of the last answer. */
    clear: () =>
      Object.values<AbstractControl>(form.controls).forEach((control) =>
        control.updateValueAndValidity(),
      ),
    /** Shows them and puts the focus on the first wrong field. */
    show: (error: ApiError) => {
      applyFieldErrors(form, error);
      changes.markForCheck();
      afterNextRender(
        () => {
          const wrong = host.nativeElement.querySelector<HTMLElement>('[aria-invalid="true"]');
          if (wrong) {
            // In sight with its label, its hint and its error.
            focusInPlace(wrong, wrong.closest<HTMLElement>('.field') ?? wrong);
          }
        },
        { injector },
      );
    },
  };
}
