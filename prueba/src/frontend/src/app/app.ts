import { Component, inject } from '@angular/core';
import { MatButton } from '@angular/material/button';
import { RouterOutlet } from '@angular/router';
import { ErrorAlert } from './core/errors/error-alert';
import { Navigation } from './core/layout/navigation';
import { ServiceStatus } from './core/layout/service-status';
import { Session } from './core/login/session';

@Component({
  selector: 'app-root',
  imports: [ErrorAlert, MatButton, Navigation, RouterOutlet, ServiceStatus],
  template: `
    <app-navigation />
    @if (session.logoutState(); as logout) {
      <main>
        @if (logout === 'running') {
          <p role="status">Logging out…</p>
        } @else {
          <p class="alert" role="alert">
            Log out did not work, and you may still be logged in. Try again in a moment.
            <button matButton="outlined" type="button" (click)="session.logOut()">
              Log out again
            </button>
          </p>
        }
      </main>
    } @else if (session.error(); as error) {
      <main>
        <app-error-alert [error]="error" />
        <!-- A link of the browser, not of the router: the page is loaded again. -->
        <a [href]="address">Try again</a>
      </main>
    } @else {
      <router-outlet />
    }
    <footer><app-service-status /></footer>
  `,
})
export class App {
  protected readonly session = inject(Session);
  /** After a failed login the address is the one that the agent wanted. */
  protected readonly address = location.origin + location.pathname + location.search;
}
