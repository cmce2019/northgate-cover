import {
  afterNextRender,
  Component,
  computed,
  DestroyRef,
  ElementRef,
  inject,
  Injector,
  signal,
} from '@angular/core';
import { takeUntilDestroyed, toSignal } from '@angular/core/rxjs-interop';
import { MatButton } from '@angular/material/button';
import { Router } from '@angular/router';
import { startWith, Subject, switchMap, timeout } from 'rxjs';
import { toApiError, type ApiError } from '../../../core/errors/api-error';
import { ErrorAlert } from '../../../core/errors/error-alert';
import { ANSWER_TIMEOUT_MS, loaded, type Loaded } from '../../../core/loading/loaded';
import {
  ReferenceDataService,
  type ReferenceData,
} from '../../../core/reference-data/reference-data';
import { bringIntoSight } from '../../../shared/in-sight';
import { ErrorBox } from './error-box';
import { FIELDS, QuoteForm } from './quote-form';
import { QuotesApi, type QuoteInput } from '../quotes-api';

@Component({
  selector: 'app-new-quote-page',
  imports: [ErrorAlert, ErrorBox, MatButton, QuoteForm],
  template: `
    <main class="form-page">
      <h1>New quote</h1>
      @let reference = referenceData();
      @switch (reference.state) {
        @case ('loading') {
          <p role="status">Loading…</p>
        }
        @case ('failed') {
          <app-error-alert [error]="reference.error" />
          <button matButton="outlined" type="button" (click)="retry.next()">Try again</button>
        }
        @case ('ready') {
          @if (error(); as error) {
            @if (wrongFields().length) {
              <app-error-box [fields]="wrongFields()" (chosen)="form.focus($event)" />
            } @else {
              <app-error-alert [error]="error" />
            }
          }
          <app-quote-form
            #form
            [referenceData]="reference.data"
            [saving]="saving()"
            [error]="error()"
            (submitted)="create($event)"
          />
        }
      }
    </main>
  `,
})
export class NewQuotePage {
  private readonly api = inject(QuotesApi);
  private readonly router = inject(Router);
  private readonly destroyRef = inject(DestroyRef);
  private readonly references = inject(ReferenceDataService);
  private readonly injector = inject(Injector);
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef).nativeElement;

  protected readonly retry = new Subject<void>();
  protected readonly referenceData = toSignal(
    this.retry.pipe(
      startWith(undefined),
      switchMap(() => loaded(this.references.get())),
    ),
    { initialValue: { state: 'loading' } as Loaded<ReferenceData> },
  );
  protected readonly saving = signal(false);
  protected readonly error = signal<ApiError | undefined>(undefined);

  /** The fields that the API did not accept, in the order of the form. */
  protected readonly wrongFields = computed(() => {
    const wrong = new Set(this.error()?.errors.map(({ field }) => field));
    return FIELDS.filter(({ id }) => wrong.has(id));
  });

  protected create(input: QuoteInput): void {
    if (this.saving()) {
      return;
    }
    this.saving.set(true);
    this.error.set(undefined);
    this.api
      .create(input)
      .pipe(timeout(ANSWER_TIMEOUT_MS), takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: (quote) => void this.router.navigate(['/quotes', quote.id]),
        error: (failure: unknown) => {
          this.error.set(toApiError(failure));
          this.saving.set(false);
          this.showAlert();
        },
      });
  }

  /** Brings the alert into sight once it is drawn. The box with the wrong fields does it itself. */
  private showAlert(): void {
    afterNextRender(
      () => {
        const alert = this.host.querySelector<HTMLElement>('[role="alert"]');
        if (alert && !this.wrongFields().length) {
          bringIntoSight(alert);
        }
      },
      { injector: this.injector },
    );
  }
}
