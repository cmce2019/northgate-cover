import {
  afterNextRender,
  Component,
  DestroyRef,
  ElementRef,
  inject,
  Injector,
  linkedSignal,
  signal,
  viewChild,
} from '@angular/core';
import { takeUntilDestroyed, toSignal } from '@angular/core/rxjs-interop';
import { ActivatedRoute, RouterLink } from '@angular/router';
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
  type Observable,
} from 'rxjs';
import { toApiError, type ApiError } from '../../../core/errors/api-error';
import { ErrorAlert } from '../../../core/errors/error-alert';
import { ANSWER_TIMEOUT_MS, loaded, type Loaded } from '../../../core/loading/loaded';
import { ReferenceDataService, type ReferenceData } from '../../../core/reference-data/reference-data';
import { EndorseForm } from '../change/endorse-form';
import { PoliciesApi, type EndorsementInput, type VersionedPolicy } from '../policies-api';
import { PolicyDetails } from './policy-details';

interface Data {
  current: VersionedPolicy;
  reference: ReferenceData;
}

/** After these errors the agent can load the policy again and repeat the change. */
const RELOAD_OFFERED = ['POLICY_CHANGED', 'CONCURRENT_CHANGE', 'IDEMPOTENCY_KEY_REUSED'];
/** After these errors the policy is no longer what the page shows. */
const POLICY_OVER = ['POLICY_CANCELLED', 'POLICY_EXPIRED'];

@Component({
  selector: 'app-policy-page',
  imports: [EndorseForm, ErrorAlert, PolicyDetails, RouterLink],
  template: `
    <main>
      @let page = state();
      <h1>Policy {{ page.state === 'ready' ? page.data.current.policy.number : '' }}</h1>
      @switch (page.state) {
        @case ('loading') {
          <p role="status">Loading…</p>
        }
        @case ('failed') {
          <app-error-alert [error]="page.error" />
          @if (page.error.code === 'POLICY_NOT_FOUND') {
            <p><a routerLink="/quotes/new">New quote</a></p>
          } @else {
            <button type="button" (click)="retry.next()">Try again</button>
          }
        }
        @case ('ready') {
          @let policy = page.data.current.policy;
          <app-policy-details
            [policy]="policy"
            [businessTypes]="page.data.reference.businessTypes"
          />
          @if (saved()) {
            <p #savedMessage role="status" tabindex="-1">Endorsement saved.</p>
          }
          @if (error(); as error) {
            <app-error-alert [error]="error" />
          }
          @if (reloadOffered()) {
            <button type="button" (click)="reload(policy.id)">Reload policy</button>
          }
          @if (policy.status === 'ACTIVE') {
            <app-endorse-form
              [policy]="policy"
              [referenceData]="page.data.reference"
              [saving]="saving()"
              [saves]="saves()"
              [error]="error()"
              (submitted)="endorse(page.data.current, $event)"
            />
          }
        }
      }
    </main>
  `,
})
export class PolicyPage {
  private readonly api = inject(PoliciesApi);
  private readonly references = inject(ReferenceDataService);
  private readonly destroyRef = inject(DestroyRef);
  private readonly injector = inject(Injector);
  private readonly savedMessage = viewChild<ElementRef<HTMLElement>>('savedMessage');

  /** The same for every press until a change is saved, so that a lost answer saves nothing twice. */
  private key = '';

  /** Another policy is opened: what was asked for the one before no longer concerns the page. */
  private readonly left = new Subject<void>();
  /** A new press: a policy that is still being loaded again would be older than the answer to it. */
  private readonly pressed = new Subject<void>();

  protected readonly saving = signal(false);
  protected readonly saves = signal(0);
  protected readonly saved = signal(false);
  protected readonly error = signal<ApiError | undefined>(undefined);
  protected readonly reloadOffered = signal(false);
  protected readonly retry = new Subject<void>();

  private readonly opened = inject(ActivatedRoute).paramMap.pipe(
    map((params) => params.get('id') ?? ''),
    tap(() => this.forget()),
  );
  private readonly opening = toSignal(
    combineLatest([this.opened, this.retry.pipe(startWith(undefined))]).pipe(
      switchMap(([id]) =>
        loaded(forkJoin({ current: this.api.get(id), reference: this.references.get() })),
      ),
    ),
    { initialValue: { state: 'loading' } as Loaded<Data> },
  );
  /** What was opened, with the policy of the last answer. A change keeps the page and its form. */
  protected readonly state = linkedSignal(() => this.opening());

  protected endorse(current: VersionedPolicy, input: EndorsementInput): void {
    // The button is only disabled once the page is drawn again, and a second click can come first.
    if (this.saving()) {
      return;
    }
    this.pressed.next();
    this.saving.set(true);
    this.saved.set(false);
    this.error.set(undefined);
    this.reloadOffered.set(false);
    const { id } = current.policy;
    this.answered(this.api.endorse(id, input, this.key, current.etag)).subscribe({
      next: (changed) => this.endorsed(changed),
      error: (failure: unknown) => this.rejected(id, toApiError(failure)),
    });
  }

  protected reload(id: string): void {
    this.answered(this.api.get(id))
      .pipe(takeUntil(this.pressed))
      .subscribe({
        next: (current) => {
          this.show(current);
          this.key = crypto.randomUUID();
          this.error.set(undefined);
          this.reloadOffered.set(false);
        },
        error: (failure: unknown) => this.error.set(toApiError(failure)),
      });
  }

  private endorsed(changed: VersionedPolicy): void {
    this.show(changed);
    this.key = crypto.randomUUID();
    this.saving.set(false);
    this.saves.update((count) => count + 1);
    this.saved.set(true);
    afterNextRender(() => this.savedMessage()?.nativeElement.focus(), { injector: this.injector });
  }

  private rejected(id: string, error: ApiError): void {
    this.saving.set(false);
    this.error.set(error);
    this.reloadOffered.set(RELOAD_OFFERED.includes(error.code ?? ''));
    if (POLICY_OVER.includes(error.code ?? '')) {
      // The message stays. Without an answer, the page shows what it had.
      this.answered(this.api.get(id))
        .pipe(takeUntil(this.pressed))
        .subscribe({ next: (current) => this.show(current), error: () => undefined });
    }
  }

  private show(current: VersionedPolicy): void {
    this.state.update((page) =>
      page.state === 'ready' ? { state: 'ready', data: { ...page.data, current } } : page,
    );
  }

  /** A request about the policy that is open. */
  private answered<T>(request: Observable<T>): Observable<T> {
    return request.pipe(
      timeout(ANSWER_TIMEOUT_MS),
      takeUntil(this.left),
      takeUntilDestroyed(this.destroyRef),
    );
  }

  private forget(): void {
    this.left.next();
    this.key = crypto.randomUUID();
    this.saving.set(false);
    this.saved.set(false);
    this.error.set(undefined);
    this.reloadOffered.set(false);
  }
}
