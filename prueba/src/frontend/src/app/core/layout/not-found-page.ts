import { Component } from '@angular/core';
import { RouterLink } from '@angular/router';

@Component({
  selector: 'app-not-found-page',
  imports: [RouterLink],
  template: `
    <main>
      <h1>Page not found</h1>
      <p>This page does not exist.</p>
      <p><a routerLink="/policies">Search policies</a></p>
    </main>
  `,
})
export class NotFoundPage {}
