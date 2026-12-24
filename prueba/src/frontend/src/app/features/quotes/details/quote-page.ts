import { Component, DestroyRef, inject, signal } from '@angular/core';
import { takeUntilDestroyed, toSignal } from '@angular/core/rxjs-interop';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import {
  combineLatest,
  forkJoin,
  map,
  startWith,
  Subject,
  switchMap,
  takeUntil,
  tap,
  timeout,
} from 'rxjs';
import { toApiError, type ApiError } from '../../../core/errors/api-error';
import { ErrorAlert } from '../../../core/errors/error-alert';
import { ANSWER_TIMEOUT_MS, loaded, type Loaded } from '../../../core/loading/loaded';
import { ReferenceDataService, type ReferenceData } from '../../../core/reference-data/reference-data';
import { QuoteDetails } from './quote-details';
import { QuotesApi, type Quote } from '../quotes-api';

interface Data {
  quote: Quote;
  reference: ReferenceData;
}

/** After these errors the quote is no longer what the page shows. */
const QUOTE_CHANGED = ['QUOTE_ALREADY_ISSUED', 'QUOTE_EXPIRED'];

@Component({
  selector: 'app-quote-page',
  imports: [ErrorAlert, QuoteDetails, RouterLink],
  template: `
    <main>
      <h1>Quote</h1>
      @if (issueError(); as error) {
        <app-error-alert [error]="error" />
      }
      @let page = state();
      @switch (page.state) {
        @case ('loading') {
          <p role="status">Loading…</p>
        }
        @case ('failed') {
          <app-error-alert [error]="page.error" />
          @if (page.error.code !== 'QUOTE_NOT_FOUND') {
            <button type="button" (click)="retry.next()">Try again</button>
          }
        }
        @case ('ready') {
          <app-quote-details
            [quote]="page.data.quote"
            [businessTypes]="page.data.reference.businessTypes"
          />
          @if (page.data.quote.status === 'READY') {
            <button type="button" [disabled]="saving()" (click)="issue(page.data.quote.id)">
              Issue policy
            </button>
          }
        }
      }
      <p><a routerLink="/quotes/new">New quote</a></p>
    </main>
  `,
})
export class QuotePage {
  private readonly api = inject(QuotesApi);
  private readonly references = inject(ReferenceDataService);
  private readonly router = inject(Router);
  private readonly destroyRef = inject(DestroyRef);

  /** One for each quote that is opened: every press of the button repeats the same request. */
  private key = '';

  /** Another quote is opened: what was asked for the one before no longer concerns the page. */
  private readonly left = new Subject<void>();

  protected readonly saving = signal(false);
  protected readonly issueError = signal<ApiError | undefined>(undefined);
  protected readonly retry = new Subject<void>();
  private readonly opened = inject(ActivatedRoute).paramMap.pipe(
    map((params) => params.get('id') ?? ''),
    tap(() => {
      this.left.next();
      this.key = crypto.randomUUID();
      this.saving.set(false);
      this.issueError.set(undefined);
    }),
  );
  protected readonly state = toSignal(
    combineLatest([this.opened, this.retry.pipe(startWith(undefined))]).pipe(
      switchMap(([id]) =>
        loaded(forkJoin({ quote: this.api.get(id), reference: this.references.get() })),
      ),
    ),
    { initialValue: { state: 'loading' } as Loaded<Data> },
  );

  protected issue(quoteId: string): void {
    // The button is only disabled once the page is drawn again, and a second click can come first.
    if (this.saving()) {
      return;
    }
    this.saving.set(true);
    this.issueError.set(undefined);
    this.api
      .issue(quoteId, this.key)
      .pipe(timeout(ANSWER_TIMEOUT_MS), takeUntil(this.left), takeUntilDestroyed(this.destroyRef))
      .subscribe({
        // By URL: a feature never imports another one.
        next: (policy) => void this.router.navigate(['/policies', policy.id]),
        error: (failure: unknown) => this.rejected(toApiError(failure)),
      });
  }

  private rejected(error: ApiError): void {
    this.issueError.set(error);
    this.saving.set(false);
    if (QUOTE_CHANGED.includes(error.code ?? '')) {
      this.retry.next();
    }
  }
}
