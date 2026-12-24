import { Component } from '@angular/core';
import { RouterLink } from '@angular/router';

@Component({
  selector: 'app-navigation',
  imports: [RouterLink],
  template: `
    <nav aria-label="Main">
      <a routerLink="/quotes">Quotes</a>
    </nav>
  `,
})
export class Navigation {}
