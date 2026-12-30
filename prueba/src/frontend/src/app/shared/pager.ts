import { Component, input, output } from '@angular/core';
import { MatButton } from '@angular/material/button';

/** The page of a list, and the buttons to the pages next to it. The first page is 0. */
@Component({
  selector: 'app-pager',
  imports: [MatButton],
  template: `
    <div class="pager">
      <button
        matButton="outlined"
        type="button"
        [disabled]="page() === 0"
        (click)="chosen.emit(page() - 1)"
      >
        Previous
      </button>
      <span>Page {{ page() + 1 }} of {{ totalPages() }}</span>
      <button
        matButton="outlined"
        type="button"
        [disabled]="page() + 1 >= totalPages()"
        (click)="chosen.emit(page() + 1)"
      >
        Next
      </button>
    </div>
  `,
})
export class Pager {
  readonly page = input.required<number>();
  readonly totalPages = input.required<number>();
  readonly chosen = output<number>();
}
