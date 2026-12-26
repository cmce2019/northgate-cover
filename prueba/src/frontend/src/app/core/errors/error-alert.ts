import { Component, computed, input } from '@angular/core';
import { MatButton } from '@angular/material/button';
import type { ApiError } from './api-error';
import { messageFor } from './error-messages';

@Component({
  selector: 'app-error-alert',
  imports: [MatButton],
  template: `<p role="alert">
    {{ message() }}
    @if (error().code === 'UNAUTHENTICATED') {
      <button matButton="outlined" type="button" (click)="logInAgain()">Log in again</button>
    }
  </p>`,
})
export class ErrorAlert {
  readonly error = input.required<ApiError>();
  protected readonly message = computed(() => messageFor(this.error()));

  /** The same page is loaded again, and goes to the login. */
  protected logInAgain(): void {
    location.reload();
  }
}
