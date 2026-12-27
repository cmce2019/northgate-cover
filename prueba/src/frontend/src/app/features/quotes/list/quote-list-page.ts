import { MatButton } from '@angular/material/button';
import { MatFormField } from '@angular/material/form-field';
import { MatInput } from '@angular/material/input';
import { Component, inject } from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { combineLatest, forkJoin, map, startWith, Subject, switchMap } from 'rxjs';
import { ErrorAlert } from '../../../core/errors/error-alert';
import { loaded, type Loaded } from '../../../core/loading/loaded';
import {
  ReferenceDataService,
  type ReferenceData,
} from '../../../core/reference-data/reference-data';
import { QuoteTable } from './quote-table';
import { QuotesApi, type QuotePage } from '../quotes-api';
import { STATUS_TEXTS } from '../status-texts';

interface Data {
  quotes: QuotePage;
  reference: ReferenceData;
}

/** The filter and the page are in the address, so that a reload and the back button keep them. */
@Component({
  selector: 'app-quote-list-page',
  imports: [ErrorAlert, MatButton, MatFormField, MatInput, QuoteTable, RouterLink],
  template: `
    <main>
      <div class="page-head">
        <h1>Quotes</h1>
        <a matButton="filled" routerLink="/quotes/new">New quote</a>
      </div>
      @let status = asked().status;
      <div class="filters card">
        <div class="field">
          <label for="status">Status</label>
          <mat-form-field>
            <select matNativeControl id="status" #filter (change)="filterBy(filter.value)">
              <option value="" [selected]="!status">All</option>
              @for (option of statuses; track option[0]) {
                <option [value]="option[0]" [selected]="status === option[0]">
                  {{ option[1] }}
                </option>
              }
            </select>
          </mat-form-field>
        </div>
      </div>
      @let page = state();
      @switch (page.state) {
        @case ('loading') {
          <p role="status">Loading…</p>
        }
        @case ('failed') {
          <app-error-alert [error]="page.error" />
          <button matButton="outlined" type="button" (click)="retry.next()">Try again</button>
        }
        @case ('ready') {
          @let quotes = page.data.quotes;
          @if (quotes.items.length) {
            <app-quote-table
              [quotes]="quotes.items"
              [businessTypes]="page.data.reference.businessTypes"
            />
            <div class="pager">
              <button
                matButton="outlined"
                type="button"
                [disabled]="quotes.page === 0"
                (click)="show(quotes.page - 1)"
              >
                Previous
              </button>
              <span>Page {{ quotes.page + 1 }} of {{ quotes.totalPages }}</span>
              <button
                matButton="outlined"
                type="button"
                [disabled]="quotes.page + 1 >= quotes.totalPages"
                (click)="show(quotes.page + 1)"
              >
                Next
              </button>
            </div>
          } @else {
            <p>No quotes found.</p>
            @if (quotes.page) {
              <p>
                <a routerLink="." [queryParams]="{ page: null }" queryParamsHandling="merge">
                  First page
                </a>
              </p>
            }
          }
        }
      }
    </main>
  `,
})
export class QuoteListPage {
  private readonly api = inject(QuotesApi);
  private readonly references = inject(ReferenceDataService);
  private readonly router = inject(Router);
  private readonly route = inject(ActivatedRoute);

  protected readonly statuses = Object.entries(STATUS_TEXTS);
  protected readonly retry = new Subject<void>();

  private readonly query = this.route.queryParamMap.pipe(
    map((params) => ({ status: params.get('status'), page: params.get('page') })),
  );
  protected readonly asked = toSignal(this.query, {
    initialValue: { status: null, page: null },
  });
  /** `switchMap` cancels the request before, so a slow older answer never replaces a newer one. */
  protected readonly state = toSignal(
    combineLatest([this.query, this.retry.pipe(startWith(undefined))]).pipe(
      switchMap(([{ status, page }]) =>
        loaded(forkJoin({ quotes: this.api.list(status, page), reference: this.references.get() })),
      ),
    ),
    { initialValue: { state: 'loading' } as Loaded<Data> },
  );

  /** A new filter starts at the first page. */
  protected filterBy(status: string): void {
    void this.router.navigate([], {
      relativeTo: this.route,
      queryParams: status ? { status } : {},
    });
  }

  protected show(page: number): void {
    void this.router.navigate([], {
      relativeTo: this.route,
      queryParams: { page: page || null },
      queryParamsHandling: 'merge',
    });
  }
}
