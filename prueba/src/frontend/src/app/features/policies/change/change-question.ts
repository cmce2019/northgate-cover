import {
  afterRenderEffect,
  Component,
  DestroyRef,
  ElementRef,
  inject,
  input,
  output,
  viewChild,
} from '@angular/core';
import { MatButton } from '@angular/material/button';
import type { ApiError } from '../../../core/errors/api-error';
import { ErrorAlert } from '../../../core/errors/error-alert';
import type { QuestionContent } from './change-texts';
import { keepPlace } from './page-place';

/** Said with the error of a change that may have been saved. */
export const UNSURE_TEXT = 'The change may already be saved. Trying again never saves it twice.';

/** The room left above the error when the question scrolls to it. */
const SHOWN_AROUND_PX = 8;

/**
 * Asks before a change is saved, and shows its money. A modal `dialog`, so the page behind cannot change while it asks,
 * and Escape closes it. It is open while it has a content, and has nothing in it while it is closed.
 *
 * The part above the buttons scrolls in a low window, and the buttons stay at the bottom.
 */
@Component({
  selector: 'app-change-question',
  imports: [ErrorAlert, MatButton],
  template: `
    <dialog #dialog aria-labelledby="change-question-title" (close)="closed()">
      @if (content(); as question) {
        <div
          #part
          class="part"
          tabindex="0"
          role="region"
          aria-labelledby="change-question-title"
          (scroll)="markMore()"
        >
          <div #inside>
            <h2 id="change-question-title">
              {{ question.kind === 'endorse' ? 'Change' : 'Cancel' }} policy
              <span class="whole">{{ question.number }}</span> from
              <span class="whole">{{ question.date }}?</span>
            </h2>
            @if (error(); as error) {
              <app-error-alert [error]="error" />
              <p class="unsure">{{ unsure }}</p>
            }
            <div class="money">
              <p class="label">{{ question.label }}</p>
              <p class="amount" [style.--characters]="widthInCharacters(question.amount)">
                {{ question.amount }}
              </p>
              <p class="below">{{ question.below }}</p>
            </div>
            @switch (question.kind) {
              @case ('endorse') {
                <div class="heads" aria-hidden="true">
                  <span></span>
                  <span>Before</span>
                  <span>From {{ question.date }}</span>
                </div>
                <dl class="change">
                  @for (row of question.rows; track row.name) {
                    <div>
                      <dt>{{ row.name }}</dt>
                      <dd>
                        <span class="column">Before</span>
                        <span class="value">{{ row.before }}</span>
                      </dd>
                      <dd>
                        <span class="column">From {{ question.date }}</span>
                        <span class="value new">{{ row.after }}</span>
                      </dd>
                    </div>
                  }
                </dl>
                @if (question.lines.length > 0) {
                  <dl class="cancel">
                    @for (line of question.lines; track $index) {
                      <div>
                        <dt>{{ line.text }}</dt>
                        <dd>{{ line.amount }}</dd>
                      </div>
                    }
                  </dl>
                }
                <p class="last">Earlier versions stay in the policy history.</p>
              }
              @case ('cancel') {
                <dl class="cancel">
                  @for (line of question.lines; track $index) {
                    <div>
                      <dt>{{ line.text }}</dt>
                      <dd>{{ line.amount }}</dd>
                    </div>
                  }
                </dl>
                <p class="last warning">This cannot be undone.</p>
              }
            }
          </div>
        </div>
        <div #buttons class="buttons">
          <button #first matButton="outlined" type="button" (click)="dialog.close()">
            {{ question.kind === 'endorse' ? 'Go back' : 'Keep policy' }}
          </button>
          <button
            matButton="filled"
            type="button"
            [class.danger]="question.kind === 'cancel'"
            (click)="confirmed.emit(undefined)"
          >
            {{ question.kind === 'endorse' ? 'Confirm change' : 'Confirm cancellation' }}
          </button>
        </div>
      }
    </dialog>
  `,
  styleUrl: './change-question.css',
})
export class ChangeQuestion {
  /** Nothing closes the question. */
  readonly content = input<QuestionContent>();
  /** The error of a confirmed change of which nobody knows whether it was saved. */
  readonly error = input<ApiError>();
  /** The agent closed the question without confirming. */
  readonly dismissed = output<undefined>();
  readonly confirmed = output<undefined>();

  protected readonly unsure = UNSURE_TEXT;

  private readonly dialog = viewChild.required<ElementRef<HTMLDialogElement>>('dialog');
  private readonly part = viewChild<ElementRef<HTMLElement>>('part');
  private readonly inside = viewChild<ElementRef<HTMLElement>>('inside');
  private readonly buttons = viewChild<ElementRef<HTMLElement>>('buttons');
  private readonly first = viewChild('first', { read: ElementRef<HTMLElement> });
  /** Tells of a new height of the part or of what it holds, also with a new size of the text. */
  private readonly sizes =
    typeof ResizeObserver === 'undefined' ? undefined : new ResizeObserver(() => this.markMore());

  /** How many closes of this class still have their event to come. */
  private ownCloses = 0;
  /** Sets the page behind to its place from before the question opened. */
  private restorePlace: (() => void) | undefined;
  constructor() {
    afterRenderEffect(() => {
      const dialog = this.dialog().nativeElement;
      const first = this.first()?.nativeElement;
      this.sizes?.disconnect();
      if (!first) {
        if (dialog.open) {
          this.ownCloses++;
          dialog.close();
          this.restorePlace?.();
        }
        return;
      }
      // Set here: in the template the browser would look for it while the dialog is still closed, and complain.
      first.setAttribute('autofocus', '');
      if (!dialog.open) {
        this.restorePlace = keepPlace();
        dialog.showModal();
      }
      for (const element of [this.part(), this.inside()]) {
        this.sizes?.observe((element as ElementRef<HTMLElement>).nativeElement);
      }
      this.showError();
      this.markMore();
    });
    inject(DestroyRef).onDestroy(() => this.sizes?.disconnect());
  }

  /** How wide an amount is, in characters: a comma and a point take about half the room of the others. */
  protected widthInCharacters(amount: string): number {
    return amount.length - (amount.match(/[.,]/g)?.length ?? 0) / 2;
  }

  /**
   * The event of a closed dialog. It can come a frame late, when the question is open again, so the ones of the closes
   * of this class are counted and left aside. The others are of a button or of the browser.
   */
  protected closed(): void {
    if (this.ownCloses > 0) {
      this.ownCloses--;
    } else {
      this.restorePlace?.();
      this.dismissed.emit(undefined);
    }
  }

  /** A shadow above the buttons while something is below them. */
  protected markMore(): void {
    const part = this.part()?.nativeElement;
    if (part) {
      // A part of a pixel is left over at the end with some sizes of the text.
      this.buttons()?.nativeElement.classList.toggle(
        'more-below',
        part.scrollHeight - part.clientHeight - part.scrollTop > 1,
      );
    }
  }

  /** It opens at its start, and scrolls only if the error and its sentence are not whole in sight. */
  private showError(): void {
    const part = this.part()?.nativeElement;
    const error = part?.querySelector('app-error-alert p');
    const unsure = part?.querySelector('.unsure');
    if (!part || !error || !unsure) {
      return;
    }
    const room = part.getBoundingClientRect();
    const hidden = unsure.getBoundingClientRect().bottom - room.bottom;
    if (hidden > 0) {
      // To its start, and no further, if it is higher than the room.
      part.scrollTop = Math.min(
        hidden + SHOWN_AROUND_PX,
        error.getBoundingClientRect().top - room.top,
      );
    }
  }
}
