import { Component, inject } from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { MatButton } from '@angular/material/button';
import { NavigationEnd, Router, RouterLink } from '@angular/router';
import { filter, map, startWith } from 'rxjs';
import { Session } from '../login/session';

/** The header of every page. */
@Component({
  selector: 'app-navigation',
  imports: [MatButton, RouterLink],
  template: `
    <header>
      <div class="bar">
        <p class="brand">
          <svg viewBox="0 0 26 26" aria-hidden="true" focusable="false">
            <path d="M3 24V12a10 10 0 0 1 20 0v12h-6V13a4 4 0 0 0-8 0v11z" />
          </svg>
          <span class="names">
            <span>Northgate Cover</span>
            @if (session.environment(); as environment) {
              &ngsp;<span class="environment">{{ environment }}</span>
            }
          </span>
        </p>
        <nav aria-label="Main">
          <a routerLink="/policies" [attr.aria-current]="section() === 'policies' ? 'page' : null">
            Policies
          </a>
          <a routerLink="/quotes" [attr.aria-current]="section() === 'quotes' ? 'page' : null">
            Quotes
          </a>
        </nav>
        @if (session.name(); as name) {
          <div class="who">
            <p class="agent">
              <span class="working">Working as </span><strong>{{ name }}</strong>
            </p>
            <button matButton class="log-out" type="button" (click)="session.logOut()">
              Log out
            </button>
          </div>
        }
      </div>
    </header>
  `,
})
export class Navigation {
  private readonly router = inject(Router);

  protected readonly session = inject(Session);

  /**
   * The path of the route that matched, not of the address: an address that no section knows, such as `/quotes/a/b`,
   * belongs to none.
   */
  protected readonly section = toSignal(
    this.router.events.pipe(
      filter((event) => event instanceof NavigationEnd),
      startWith(undefined),
      map(() => this.router.routerState.snapshot.root.firstChild?.routeConfig?.path),
    ),
  );
}
