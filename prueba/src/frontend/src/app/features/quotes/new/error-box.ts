import { afterNextRender, Component, ElementRef, input, output, viewChild } from '@angular/core';
import { focusInPlace } from '../../../shared/in-sight';

export interface WrongField<Id> {
  id: Id;
  label: string;
}

/**
 * Says which fields of the form the API did not accept, with a way to each. It is the only alert of the page, and it
 * takes the focus when it appears.
 */
@Component({
  selector: 'app-error-box',
  template: `
    <div #box class="box" role="alert" tabindex="-1">
      <p class="summing">
        <span class="error-mark" aria-hidden="true"></span>
        Correct {{ fields().length }} {{ fields().length === 1 ? 'field' : 'fields' }} to create the
        quote.
      </p>
      <ul>
        @for (field of fields(); track field.id) {
          <li>
            <a [attr.href]="'/quotes/new#' + field.id" (click)="choose($event, field.id)">
              {{ field.label }}
            </a>
          </li>
        }
      </ul>
    </div>
  `,
  styles: `
    .box {
      margin-bottom: 1.25rem;
      padding: 1rem min(1rem, 4vw);
      color: var(--app-errors);
      background: var(--app-errors-container);
      border: 1px solid var(--app-rejected-border);
      border-radius: 0.75rem;
    }
    .summing {
      display: flex;
      gap: 0.625rem;
      margin: 0 0 0.5rem;
      font-weight: 700;
    }
    ul {
      display: flex;
      flex-wrap: wrap;
      column-gap: 1.25rem;
      margin: 0;
      padding: 0 0 0 1.625rem;
      list-style: none;
    }
    a {
      display: inline-block;
      padding-block: 0.25rem;
      color: inherit;
    }
  `,
})
export class ErrorBox<Id extends string> {
  readonly fields = input.required<WrongField<Id>[]>();
  readonly chosen = output<Id>();

  private readonly box = viewChild.required<ElementRef<HTMLElement>>('box');

  constructor() {
    afterNextRender(() => focusInPlace(this.box().nativeElement));
  }

  protected choose(event: Event, id: Id): void {
    event.preventDefault();
    this.chosen.emit(id);
  }
}
