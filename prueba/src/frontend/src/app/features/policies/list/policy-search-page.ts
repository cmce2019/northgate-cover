import { MatButton } from '@angular/material/button';
import { MatFormField } from '@angular/material/form-field';
import { MatInput } from '@angular/material/input';
import { Component, inject, signal } from '@angular/core';
import { takeUntilDestroyed, toSignal } from '@angular/core/rxjs-interop';
import { ActivatedRoute, NavigationStart, Router, RouterLink } from '@angular/router';
import {
  combineLatest,
  EMPTY,
  filter,
  forkJoin,
  map,
  of,
  startWith,
  Subject,
  switchMap,
  timer,
} from 'rxjs';
import { ErrorAlert } from '../../../core/errors/error-alert';
import { loaded, type Loaded } from '../../../core/loading/loaded';
import {
  ReferenceDataService,
  type ReferenceData,
} from '../../../core/reference-data/reference-data';
import { PoliciesApi, type PolicySearchResult } from '../policies-api';
import { STATUS_TEXTS } from '../policy-texts';
import type { SortClick } from '../../../shared/data-grid/columns';
import { PolicyTable } from './policy-table';

/** How long after the last key the text goes to the address. */
const TYPING_PAUSE_MS = 300;

interface Data {
  result: PolicySearchResult;
  reference: ReferenceData;
  /** The header that the agent used to ask for these rows, or `null`. */
  focus: string | null;
}

/** The text, the filter, the order and the page are in the address: a reload and the back button keep them. */
@Component({
  selector: 'app-policy-search-page',
  imports: [ErrorAlert, MatButton, MatFormField, MatInput, PolicyTable, RouterLink],
  template: `
    <main>
      <div class="page-head">
        <h1>Policies</h1>
        <a matButton="outlined" routerLink="/quotes/new">New quote</a>
      </div>
      @let status = asked().status;
      <div class="filters card">
        <div class="field search">
          <label for="search">Policy number or business name</label>
          <mat-form-field>
            <input
              matInput
              id="search"
              type="search"
              maxlength="200"
              #text
              [value]="field()"
              (input)="type(text.value)"
            />
          </mat-form-field>
        </div>
        <div class="field">
          <label for="status">Status</label>
          <mat-form-field>
            <select matNativeControl id="status" #chosen (change)="filterBy(chosen.value)">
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
          @let result = page.data.result;
          @if (result.items.length) {
            <app-policy-table
              [policies]="result.items"
              [businessTypes]="page.data.reference.businessTypes"
              [order]="asked()"
              [focusHeader]="page.data.focus"
              (sorted)="sortBy($event)"
            />
            <div class="pager">
              <button
                matButton="outlined"
                type="button"
                [disabled]="result.page === 0"
                (click)="show(result.page - 1)"
              >
                Previous
              </button>
              <span>Page {{ result.page + 1 }} of {{ result.totalPages }}</span>
              <button
                matButton="outlined"
                type="button"
                [disabled]="result.page + 1 >= result.totalPages"
                (click)="show(result.page + 1)"
              >
                Next
              </button>
            </div>
          } @else {
            <p>No policies found.</p>
            @if (result.page) {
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
export class PolicySearchPage {
  private readonly api = inject(PoliciesApi);
  private readonly references = inject(ReferenceDataService);
  private readonly router = inject(Router);
  private readonly route = inject(ActivatedRoute);

  protected readonly statuses = Object.entries(STATUS_TEXTS);
  protected readonly retry = new Subject<void>();

  /** What is in the field. The agent and the address can each change it first. */
  protected readonly field = signal('');
  /** The text that the field and the address agree on. Only another one in the address replaces the field. */
  private agreed: string | undefined;
  /** Every key, and `null` to stop the wait for the last one. */
  private readonly typed = new Subject<string | null>();

  /** The header just used. Only the request that it starts takes the focus back to it. */
  private pressed: string | null = null;

  private readonly query = this.route.queryParamMap.pipe(
    map((params) => ({
      q: params.get('q'),
      status: params.get('status'),
      page: params.get('page'),
      sort: params.get('sort'),
      direction: params.get('direction'),
    })),
  );
  protected readonly asked = toSignal(this.query, {
    initialValue: { q: null, status: null, page: null, sort: null, direction: null },
  });
  /** `switchMap` cancels the request before, so a slow older answer never replaces a newer one. */
  protected readonly state = toSignal(
    combineLatest([this.query, this.retry.pipe(startWith(undefined))]).pipe(
      switchMap(([{ q, status, page, ...order }]) => {
        const focus = this.pressed;
        this.pressed = null;
        return loaded(
          forkJoin({
            result: this.api.search(q, status, page, order),
            reference: this.references.get(),
            focus: of(focus),
          }),
        );
      }),
    ),
    { initialValue: { state: 'loading' } as Loaded<Data> },
  );

  constructor() {
    this.query.pipe(takeUntilDestroyed()).subscribe(({ q }) => this.follow(q ?? ''));
    this.typed
      .pipe(
        switchMap((text) =>
          text === null ? EMPTY : timer(TYPING_PAUSE_MS).pipe(map(() => text.trim())),
        ),
        takeUntilDestroyed(),
      )
      .subscribe((text) => this.search(text));
    // The page lives on while the next one loads, and a late text must not bring the agent back.
    this.router.events
      .pipe(
        filter((event) => event instanceof NavigationStart),
        filter((event) => event.url.split('?')[0] !== '/policies'),
        takeUntilDestroyed(),
      )
      .subscribe(() => this.typed.next(null));
  }

  protected type(text: string): void {
    this.field.set(text);
    this.typed.next(text);
  }

  /** A new filter starts at the first page. */
  protected filterBy(status: string): void {
    this.change({ status: status || null, page: null });
  }

  /** A new order starts at the first page, and keeps the text and the filter. */
  protected sortBy({ header, order }: SortClick): void {
    this.pressed = header;
    this.change({ sort: order?.sort ?? null, direction: order?.direction ?? null, page: null });
  }

  protected show(page: number): void {
    this.change({ page: page || null });
  }

  private follow(text: string): void {
    if (text !== this.agreed) {
      this.agreed = text;
      this.field.set(text);
      this.typed.next(null);
    }
  }

  /** A new text starts at the first page and replaces the entry, so the back button skips the letters. */
  private search(text: string): void {
    if (text !== this.agreed) {
      this.agreed = text;
      this.change({ q: text || null, page: null }, true);
    }
  }

  private change(queryParams: Record<string, string | number | null>, replaceUrl = false): void {
    void this.router.navigate([], {
      relativeTo: this.route,
      queryParams,
      queryParamsHandling: 'merge',
      replaceUrl,
    });
  }
}
