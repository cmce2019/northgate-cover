import { Component, computed, input } from '@angular/core';
import type { ApiError } from './api-error';
import { messageFor } from './error-messages';

@Component({
  selector: 'app-error-alert',
  template: '<p role="alert">{{ message() }}</p>',
})
export class ErrorAlert {
  readonly error = input.required<ApiError>();
  protected readonly message = computed(() => messageFor(this.error()));
}
