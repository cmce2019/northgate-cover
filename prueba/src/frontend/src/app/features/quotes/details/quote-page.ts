import {
  afterNextRender,
  Component,
  DestroyRef,
  effect,
  ElementRef,
  inject,
  Injector,
  signal,
  viewChild,
} from '@angular/core';
import { takeUntilDestroyed, toSignal } from '@angular/core/rxjs-interop';
import { MatButton } from '@angular/material/button';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import {
  catchError,
  combineLatest,
  forkJoin,
  map,
  type Observable,
  startWith,
  Subject,
  switchMap,
  takeUntil,
  tap,
  throwError,
  timeout,
} from 'rxjs';
import { apiError, toApiError, type ApiError } from '../../../core/errors/api-error';
import { ErrorAlert } from '../../../core/errors/error-alert';
import { messageFor } from '../../../core/errors/error-messages';
import { ANSWER_TIMEOUT_MS, loaded, type Loaded } from '../../../core/loading/loaded';
import {
  ReferenceDataService,
  type ReferenceData,
} from '../../../core/reference-data/reference-data';
import { bringIntoSight } from '../../../shared/in-sight';
import { StatusLabel } from '../../../shared/status-label';
import { IssuePanel } from './issue-panel';
import { QuoteDetails } from './quote-details';
import { QuoteReview } from './quote-review';
import { QuotesApi, type Quote, type ReviewInput } from '../quotes-api';
import { ReviewForm } from './review-form';
import { STATUS_TEXTS, STATUS_TONES } from '../status-texts';

interface Data {
  quote: Quote;
  reference: ReferenceData;
}

/** After these errors the quote is no longer what the page shows. */
const QUOTE_CHANGED = [
  'QUOTE_ALREADY_REVIEWED',
  'QUOTE_ALREADY_ISSUED',
  'QUOTE_EXPIRED',
  'QUOTE_START_DATE_PASSED',
];

/**
 * The API does not accept an ID that is not a UUID. When a quote is opened this means the same as an unknown one, and
 * trying again cannot help.
 */
function unknownIfNotAnId(failure: unknown): Observable<never> {
  const error = toApiError(failure);
  return throwError(() =>
    error.code === 'VALIDATION_FAILED' ? { ...error, code: 'QUOTE_NOT_FOUND' } : error,
  );
}

@Component({
  selector: 'app-quote-page',
  imports: [
    ErrorAlert,
    IssuePanel,
    MatButton,
    QuoteDetails,
    QuoteReview,
    ReviewForm,
    RouterLink,
    StatusLabel,
  ],
  template: `
    <main>
      @let page = state();
      @let shown = page.state === 'ready' ? (reviewed() ?? page.data.quote) : undefined;
      <div class="title">
        <h1>Quote</h1>
        @if (shown) {
          <app-status-label [text]="statusTexts[shown.status]" [tone]="statusTones[shown.status]" />
        }
      </div>
      @if (shown) {
        <p class="subtitle">{{ shown.businessName }}</p>
      }
      @if (actionError(); as error) {
        <app-error-alert [error]="error" />
      }
      @switch (page.state) {
        @case ('loading') {
          <p role="status">Loading…</p>
        }
        @case ('failed') {
          <app-error-alert [error]="page.error" />
          @if (page.error.code === 'QUOTE_NOT_FOUND') {
            <p><a matButton="outlined" routerLink="/quotes/new">New quote</a></p>
          } @else {
            <button matButton="outlined" type="button" (click)="retry.next()">Try again</button>
          }
        }
        @case ('ready') {
          @let quote = reviewed() ?? page.data.quote;
          <div class="split">
            <div class="columns quote-columns">
              <app-quote-details
                class="card roomy"
                [quote]="quote"
                [businessTypes]="page.data.reference.businessTypes"
              />
              @if (quote.reviewReasons.length || hasPanel(quote)) {
                <div>
                  @if (quote.reviewReasons.length) {
                    <app-quote-review
                      [quote]="quote"
                      [businessTypes]="page.data.reference.businessTypes"
                    >
                      @if (quote.canReview) {
                        <app-review-form
                          [saving]="saving()"
                          [error]="actionError()"
                          (decided)="review(quote.id, $event)"
                        />
                      } @else if (quote.status === 'PENDING_REVIEW') {
                        <p>You created this quote, so another agent must review it.</p>
                      }
                    </app-quote-review>
                  }
                  @if (quote.status === 'READY') {
                    <app-issue-panel
                      [startDate]="quote.startDate"
                      [premium]="quote.annualPremium"
                      [saving]="saving()"
                      (issued)="issue(quote.id)"
                    />
                  }
                  @if (saysStartDatePassed(quote)) {
                    <section class="card roomy" aria-labelledby="policy-heading">
                      <h2 id="policy-heading">Policy</h2>
                      <p>{{ startDatePassed(quote.startDate) }}</p>
                    </section>
                  }
                  @if (quote.policy; as policy) {
                    <section class="card roomy" aria-labelledby="policy-heading">
                      <h2 id="policy-heading">Policy</h2>
                      <p>
                        Policy <strong>{{ policy.number }}</strong> was issued from this quote.
                      </p>
                      <div class="actions stack">
                        <a matButton="filled" [routerLink]="['/policies', policy.id]">
                          Open policy
                        </a>
                      </div>
                    </section>
                  }
                </div>
              }
            </div>
          </div>
        }
      }
    </main>
  `,
})
export class QuotePage {
  private readonly api = inject(QuotesApi);
  private readonly references = inject(ReferenceDataService);
  private readonly router = inject(Router);
  private readonly destroyRef = inject(DestroyRef);
  private readonly injector = inject(Injector);
  private readonly section = viewChild(QuoteReview);
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef).nativeElement;
  protected readonly statusTexts = STATUS_TEXTS;
  protected readonly statusTones = STATUS_TONES;

  /** One for each quote that is opened: every press of the button repeats the same request. */
  private key = '';

  /** Another quote is opened: what was asked for the one before no longer concerns the page. */
  private readonly left = new Subject<void>();

  protected readonly saving = signal(false);
  protected readonly actionError = signal<ApiError | undefined>(undefined);
  /** The answer of a review replaces the quote that was loaded, until the page loads it again. */
  protected readonly reviewed = signal<Quote | undefined>(undefined);
  protected readonly retry = new Subject<void>();
  private readonly opened = inject(ActivatedRoute).paramMap.pipe(
    map((params) => params.get('id') ?? ''),
    tap(() => {
      this.left.next();
      this.key = crypto.randomUUID();
      this.saving.set(false);
      this.actionError.set(undefined);
    }),
  );
  protected readonly state = toSignal(
    combineLatest([this.opened, this.retry.pipe(startWith(undefined))]).pipe(
      tap(() => this.reviewed.set(undefined)),
      switchMap(([id]) => {
        const quote = this.api.get(id).pipe(catchError(unknownIfNotAnId));
        return loaded(forkJoin({ quote, reference: this.references.get() }));
      }),
    ),
    { initialValue: { state: 'loading' } as Loaded<Data> },
  );

  constructor() {
    // Not in `rejected()`: loading the quote again makes the page short and then tall, and the alert leaves the window.
    effect(() => {
      const error = this.actionError();
      // A wrong comment gets the focus, and is what has to be in sight.
      const inField = error?.errors.some(({ field }) => field === 'comment');
      if (error && !inField && this.state().state !== 'loading') {
        afterNextRender(() => this.showAlert(), { injector: this.injector });
      }
    });
  }

  protected hasPanel(quote: Quote): boolean {
    return (
      quote.status === 'READY' || quote.policy !== undefined || this.saysStartDatePassed(quote)
    );
  }

  /** The alert of an action that came too late already says it. */
  protected saysStartDatePassed(quote: Quote): boolean {
    return (
      quote.status === 'START_DATE_PASSED' && this.actionError()?.code !== 'QUOTE_START_DATE_PASSED'
    );
  }

  /** The words of the error that an action would get. */
  protected startDatePassed(startDate: string): string {
    return messageFor({ ...apiError(422, 'QUOTE_START_DATE_PASSED'), params: { startDate } });
  }

  protected issue(quoteId: string): void {
    this.send(this.api.issue(quoteId, this.key), (policy) => {
      // By URL: a feature never imports another one.
      void this.router.navigate(['/policies', policy.id]);
    });
  }

  protected review(quoteId: string, input: ReviewInput): void {
    this.send(this.api.review(quoteId, input), (quote) => {
      this.reviewed.set(quote);
      this.saving.set(false);
      // The buttons are gone: the focus goes to what they changed.
      afterNextRender(() => this.section()?.focus(), { injector: this.injector });
    });
  }

  private send<T>(request: Observable<T>, done: (answer: T) => void): void {
    // The button is only disabled once the page is drawn again, and a second click can come first.
    if (this.saving()) {
      return;
    }
    this.saving.set(true);
    this.actionError.set(undefined);
    request
      .pipe(timeout(ANSWER_TIMEOUT_MS), takeUntil(this.left), takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: done,
        error: (failure: unknown) => this.rejected(toApiError(failure)),
      });
  }

  /** The alert of an action comes first on the page, before one of a quote that could not be loaded again. */
  private showAlert(): void {
    const alert = this.host.querySelector<HTMLElement>('[role="alert"]');
    if (alert) {
      bringIntoSight(alert);
    }
  }

  private rejected(error: ApiError): void {
    this.actionError.set(error);
    this.saving.set(false);
    if (QUOTE_CHANGED.includes(error.code ?? '')) {
      this.retry.next();
    }
  }
}
