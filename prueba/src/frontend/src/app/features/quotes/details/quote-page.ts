import { Component, inject } from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { ActivatedRoute, RouterLink } from '@angular/router';
import { combineLatest, forkJoin, startWith, Subject, switchMap } from 'rxjs';
import { ErrorAlert } from '../../../core/errors/error-alert';
import { loaded, type Loaded } from '../../../core/loading/loaded';
import { ReferenceDataService, type ReferenceData } from '../../../core/reference-data/reference-data';
import { QuoteDetails } from './quote-details';
import { QuotesApi, type Quote } from '../quotes-api';

interface Data {
  quote: Quote;
  reference: ReferenceData;
}

@Component({
  selector: 'app-quote-page',
  imports: [ErrorAlert, QuoteDetails, RouterLink],
  template: `
    <main>
      <h1>Quote</h1>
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
        }
      }
      <p><a routerLink="/quotes/new">New quote</a></p>
    </main>
  `,
})
export class QuotePage {
  private readonly api = inject(QuotesApi);
  private readonly references = inject(ReferenceDataService);

  protected readonly retry = new Subject<void>();
  protected readonly state = toSignal(
    combineLatest([inject(ActivatedRoute).paramMap, this.retry.pipe(startWith(undefined))]).pipe(
      switchMap(([params]) =>
        loaded(
          forkJoin({
            quote: this.api.get(params.get('id') ?? ''),
            reference: this.references.get(),
          }),
        ),
      ),
    ),
    { initialValue: { state: 'loading' } as Loaded<Data> },
  );
}
