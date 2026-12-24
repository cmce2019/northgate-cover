import { Component, inject } from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { NavigationEnd, Router, RouterLink } from '@angular/router';
import { filter, map, startWith } from 'rxjs';

/** The header of every page. */
@Component({
  selector: 'app-navigation',
  imports: [RouterLink],
  template: `
    <header>
      <div class="bar">
        <p class="brand">Northgate Cover</p>
        <nav aria-label="Main">
          <a routerLink="/policies" [attr.aria-current]="section() === 'policies' ? 'page' : null">
            Policies
          </a>
          <a routerLink="/quotes" [attr.aria-current]="section() === 'quotes' ? 'page' : null">
            Quotes
          </a>
        </nav>
      </div>
    </header>
  `,
})
export class Navigation {
  private readonly router = inject(Router);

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
