import { MatButton } from '@angular/material/button';
import { MatFormField } from '@angular/material/form-field';
import { MatInput } from '@angular/material/input';
import { Component, inject } from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { combineLatest, forkJoin, map, of, startWith, Subject, switchMap } from 'rxjs';
import { ErrorAlert } from '../../../core/errors/error-alert';
import { loaded, type Loaded } from '../../../core/loading/loaded';
import {
  ReferenceDataService,
  type ReferenceData,
} from '../../../core/reference-data/reference-data';
import type { SortClick } from '../../../shared/data-grid/columns';
import { QuoteTable } from './quote-table';
import { QuotesApi, type QuotePage } from '../quotes-api';
import { STATUS_TEXTS } from '../status-texts';

interface Data {
  quotes: QuotePage;
  reference: ReferenceData;
  /** The header that the agent used to ask for these rows, or `null`. */
  focus: string | null;
}

/** The filter, the order and the page are in the address, so that a reload and the back button keep them. */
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
              [order]="asked()"
              [focusHeader]="page.data.focus"
              (sorted)="sortBy($event)"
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

  /** The header just used. Only the request that it starts takes the focus back to it. */
  private pressed: string | null = null;

  private readonly query = this.route.queryParamMap.pipe(
    map((params) => ({
      status: params.get('status'),
      page: params.get('page'),
      sort: params.get('sort'),
      direction: params.get('direction'),
    })),
  );
  protected readonly asked = toSignal(this.query, {
    initialValue: { status: null, page: null, sort: null, direction: null },
  });
  /** `switchMap` cancels the request before, so a slow older answer never replaces a newer one. */
  protected readonly state = toSignal(
    combineLatest([this.query, this.retry.pipe(startWith(undefined))]).pipe(
      switchMap(([{ status, page, ...order }]) => {
        const focus = this.pressed;
        this.pressed = null;
        return loaded(
          forkJoin({
            quotes: this.api.list(status, page, order),
            reference: this.references.get(),
            focus: of(focus),
          }),
        );
      }),
    ),
    { initialValue: { state: 'loading' } as Loaded<Data> },
  );

  /** A new filter starts at the first page. */
  protected filterBy(status: string): void {
    this.change({ status: status || null, page: null });
  }

  /** A new order starts at the first page, and keeps the filter. */
  protected sortBy({ header, order }: SortClick): void {
    this.pressed = header;
    this.change({ sort: order?.sort ?? null, direction: order?.direction ?? null, page: null });
  }

  protected show(page: number): void {
    this.change({ page: page || null });
  }

  private change(queryParams: Record<string, string | number | null>): void {
    void this.router.navigate([], {
      relativeTo: this.route,
      queryParams,
      queryParamsHandling: 'merge',
    });
  }
}
