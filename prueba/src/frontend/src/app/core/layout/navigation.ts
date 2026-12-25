import { HttpClient } from '@angular/common/http';
import { Component, inject } from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { NavigationEnd, Router, RouterLink } from '@angular/router';
import { catchError, filter, map, of, startWith } from 'rxjs';
import type { components } from '../../api/schema';

/** The header of every page. */
@Component({
  selector: 'app-navigation',
  imports: [RouterLink],
  template: `
    <header>
      <div class="bar">
        <p class="brand">
          <svg viewBox="0 0 26 26" aria-hidden="true" focusable="false">
            <path d="M3 24V12a10 10 0 0 1 20 0v12h-6V13a4 4 0 0 0-8 0v11z" />
          </svg>
          <span>Northgate Cover</span>
        </p>
        <nav aria-label="Main">
          <a routerLink="/policies" [attr.aria-current]="section() === 'policies' ? 'page' : null">
            Policies
          </a>
          <a routerLink="/quotes" [attr.aria-current]="section() === 'quotes' ? 'page' : null">
            Quotes
          </a>
        </nav>
        @if (agent(); as name) {
          <p class="agent">
            <span class="working">Working as </span><strong>{{ name }}</strong>
          </p>
        }
      </div>
    </header>
  `,
})
export class Navigation {
  private readonly router = inject(Router);

  /** Who is working. Without an answer the header shows no name, and nothing waits for it. */
  protected readonly agent = toSignal(
    inject(HttpClient)
      .get<components['schemas']['Agent']>('/api/v1/agent')
      .pipe(
        map((agent) => agent.name),
        catchError(() => of(undefined)),
      ),
  );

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
