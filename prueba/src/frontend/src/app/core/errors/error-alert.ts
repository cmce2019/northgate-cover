import { Component, computed, input } from '@angular/core';
import { MatButton } from '@angular/material/button';
import type { ApiError } from './api-error';
import { messageFor } from './error-messages';

@Component({
  selector: 'app-error-alert',
  imports: [MatButton],
  // Nothing around a message: not every reader of a text takes the spaces away.
  template: `
    @if (error().code === 'UNAUTHENTICATED') {
      <p role="alert">
        {{ message() }}
        <button matButton="outlined" type="button" (click)="logInAgain()">Log in again</button>
      </p>
    } @else {
      <p role="alert">{{ message() }}</p>
    }
  `,
})
export class ErrorAlert {
  readonly error = input.required<ApiError>();
  protected readonly message = computed(() => messageFor(this.error()));

  /** The same page is loaded again, and goes to the login. */
  protected logInAgain(): void {
    location.reload();
  }
}
