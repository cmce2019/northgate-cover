import { LowerCasePipe } from '@angular/common';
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
import { MatButton } from '@angular/material/button';
import { ActivatedRoute, RouterLink } from '@angular/router';
import {
  catchError,
  combineLatest,
  forkJoin,
  map,
  startWith,
  Subject,
  switchMap,
  takeUntil,
  tap,
  throwError,
  timeout,
  type Observable,
} from 'rxjs';
import { toApiError, type ApiError } from '../../../core/errors/api-error';
import { ErrorAlert } from '../../../core/errors/error-alert';
import { ANSWER_TIMEOUT_MS, loaded, type Loaded } from '../../../core/loading/loaded';
import {
  ReferenceDataService,
  type ReferenceData,
} from '../../../core/reference-data/reference-data';
import { bringIntoSight, focusInPlace } from '../../../shared/in-sight';
import { StatusLabel } from '../../../shared/status-label';
import { CancelForm } from '../change/cancel-form';
import { ChangeQuestion, UNSURE_TEXT } from '../change/change-question';
import {
  cancellationQuestion,
  cancelledMessage,
  endorsedMessage,
  endorsementQuestion,
  type QuestionContent,
} from '../change/change-texts';
import { EndorseForm } from '../change/endorse-form';
import {
  PoliciesApi,
  type CancellationInput,
  type EndorsementInput,
  type VersionedPolicy,
} from '../policies-api';
import { PolicyDetails } from './policy-details';
import { PolicyHistory } from './policy-history';
import { STATUS_TEXTS, STATUS_TONES } from '../policy-texts';

type Change = 'endorse' | 'cancel';

/** The error of the page, and the form that sent the request, if one did. */
interface Failure {
  error: ApiError;
  from?: Change;
  /** Nobody knows whether a confirmed change was saved. */
  unsure?: boolean;
}

/**
 * A change that the agent was asked about. It keeps what the preview was asked with, and confirming sends exactly that,
 * never the fields again.
 */
interface Asked {
  change: Change;
  id: string;
  content: QuestionContent;
  save: () => Observable<VersionedPolicy>;
  /** Says the money that the saved movements have, from the policy of the answer. */
  message: (changed: VersionedPolicy) => string;
}

/** Without an answer, or with one of a failure of the server, the change may have been saved. */
function mayBeSaved(error: ApiError): boolean {
  return error.status === 0 || error.status >= 500;
}

interface Data {
  current: VersionedPolicy;
  reference: ReferenceData;
}

/** After these errors the agent can load the policy again and repeat the change. */
const RELOAD_OFFERED = ['POLICY_CHANGED', 'CONCURRENT_CHANGE', 'IDEMPOTENCY_KEY_REUSED'];
/** After these errors the policy is no longer what the page shows. */
const POLICY_OVER = ['POLICY_CANCELLED', 'POLICY_EXPIRED'];

const FORMS: Record<Change, string> = { endorse: 'app-endorse-form', cancel: 'app-cancel-form' };

/** To each form, which on a phone is far below. */
const SHORTCUTS = [
  { heading: 'endorse-heading', text: 'Endorse' },
  { heading: 'cancel-heading', text: 'Cancel policy' },
];

/**
 * The API does not accept an ID that is not a UUID. When a policy is opened this means the same as an unknown one,
 * and trying again cannot help.
 */
function unknownIfNotAnId(failure: unknown): Observable<never> {
  const error = toApiError(failure);
  return throwError(() =>
    error.code === 'VALIDATION_FAILED' ? { ...error, code: 'POLICY_NOT_FOUND' } : error,
  );
}

function newKeys(): Record<Change, string> {
  return { endorse: crypto.randomUUID(), cancel: crypto.randomUUID() };
}

@Component({
  selector: 'app-policy-page',
  imports: [
    CancelForm,
    ChangeQuestion,
    EndorseForm,
    ErrorAlert,
    MatButton,
    PolicyDetails,
    PolicyHistory,
    LowerCasePipe,
    RouterLink,
    StatusLabel,
  ],
  template: `
    <main>
      @let page = state();
      @let opened = page.state === 'ready' ? page.data : undefined;
      @if (opened) {
        <a class="back" routerLink="/policies">Back to policies</a>
      }
      <div class="title">
        <h1>Policy {{ opened?.current?.policy?.number }}</h1>
        @if (opened) {
          <app-status-label
            [text]="statusTexts[opened.current.policy.status]"
            [tone]="statusTones[opened.current.policy.status]"
          />
        }
      </div>
      @if (opened) {
        <p class="subtitle">
          {{ opened.current.policy.businessName }}, {{ typeName(opened) | lowercase }}
        </p>
        @if (opened.current.policy.status === 'ACTIVE') {
          <div class="shortcuts">
            @for (shortcut of shortcuts; track shortcut.heading) {
              <a
                class="shortcut"
                matButton="outlined"
                [attr.href]="'/policies/' + opened.current.policy.id + '#' + shortcut.heading"
                (click)="go($event, shortcut.heading)"
              >
                {{ shortcut.text }}
              </a>
            }
          </div>
        }
      }
      @switch (page.state) {
        @case ('loading') {
          <p role="status">Loading…</p>
        }
        @case ('failed') {
          <app-error-alert [error]="page.error" />
          @if (page.error.code === 'POLICY_NOT_FOUND') {
            <p><a routerLink="/quotes/new">New quote</a></p>
            <p><a routerLink="/policies">Search policies</a></p>
          } @else {
            <button matButton="outlined" type="button" (click)="retry.next()">Try again</button>
          }
        }
        @case ('ready') {
          @let policy = page.data.current.policy;
          <app-policy-details class="card" [policy]="policy" />
          <div class="split">
            <div class="columns beside-tables">
              <app-policy-history [policy]="policy" />
              @if (saved() || failure() || policy.status === 'ACTIVE') {
                <div>
                  @if (saved(); as message) {
                    <p #savedMessage class="saved" role="status" tabindex="-1">{{ message }}</p>
                  }
                  @if (!question() && failure(); as failure) {
                    <app-error-alert [error]="failure.error" />
                    @if (failure.unsure) {
                      <p>{{ unsureText }}</p>
                    }
                  }
                  @if (reloadOffered()) {
                    <p>
                      <button matButton="outlined" type="button" (click)="reload(policy.id)">
                        Reload policy
                      </button>
                    </p>
                  }
                  @if (policy.status === 'ACTIVE') {
                    <app-endorse-form
                      class="card"
                      [policy]="policy"
                      [referenceData]="page.data.reference"
                      [saving]="saving()"
                      [saves]="saves()"
                      [error]="errorOf('endorse')"
                      (submitted)="reviewEndorsement(page.data.current, $event)"
                    />
                    <app-cancel-form
                      class="card"
                      [policy]="policy"
                      [referenceData]="page.data.reference"
                      [saving]="saving()"
                      [error]="errorOf('cancel')"
                      (submitted)="reviewCancellation(page.data.current, $event)"
                    />
                  }
                </div>
              }
            </div>
          </div>
        }
      }
      <app-change-question
        [content]="question()?.content"
        [error]="unsureError()"
        (dismissed)="dismiss()"
        (confirmed)="confirm()"
      />
    </main>
  `,
})
export class PolicyPage {
  private readonly api = inject(PoliciesApi);
  private readonly references = inject(ReferenceDataService);
  private readonly destroyRef = inject(DestroyRef);
  private readonly injector = inject(Injector);
  private readonly savedMessage = viewChild<ElementRef<HTMLElement>>('savedMessage');

  /**
   * One for each form, and the same for every press until its change is saved, so that a lost answer saves nothing
   * twice.
   */
  private keys = newKeys();

  /** Another policy is opened: what was asked for the one before no longer concerns the page. */
  private readonly left = new Subject<void>();
  /** A new press: a policy that is still being loaded again would be older than the answer to it. */
  private readonly pressed = new Subject<void>();

  /** While a change is calculated or saved. */
  protected readonly saving = signal(false);
  /** The change that the open question asks about. */
  protected readonly question = signal<Asked | undefined>(undefined);
  protected readonly unsureText = UNSURE_TEXT;
  private readonly endorseForm = viewChild(EndorseForm);
  private readonly cancelForm = viewChild(CancelForm);
  protected readonly saves = signal(0);
  /** The message of the change that was saved last, until another is asked for. */
  protected readonly saved = signal<string | undefined>(undefined);
  protected readonly statusTexts = STATUS_TEXTS;
  protected readonly statusTones = STATUS_TONES;
  protected readonly shortcuts = SHORTCUTS;
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef).nativeElement;
  protected readonly failure = signal<Failure | undefined>(undefined);
  protected readonly reloadOffered = signal(false);
  protected readonly retry = new Subject<void>();

  private readonly opened = inject(ActivatedRoute).paramMap.pipe(
    map((params) => params.get('id') ?? ''),
    tap(() => this.forget()),
  );
  private readonly opening = toSignal(
    combineLatest([this.opened, this.retry.pipe(startWith(undefined))]).pipe(
      switchMap(([id]) => {
        const current = this.api.get(id).pipe(catchError(unknownIfNotAnId));
        return loaded(forkJoin({ current, reference: this.references.get() }));
      }),
    ),
    { initialValue: { state: 'loading' } as Loaded<Data> },
  );
  /** What was opened, with the policy of the last answer. A change keeps the page and its form. */
  protected readonly state = linkedSignal(() => this.opening());

  protected typeName({ current, reference }: Data): string {
    const { businessType } = current.policy;
    return reference.businessTypes.find((type) => type.code === businessType)?.name ?? businessType;
  }

  /** A link for the eye and the keyboard: the page stays as it is, and the form gets the focus. */
  protected go(event: Event, heading: string): void {
    event.preventDefault();
    this.host.querySelector<HTMLElement>(`#${heading}`)?.focus();
  }

  /** The error of a request of this form, for its fields. */
  protected errorOf(change: Change): ApiError | undefined {
    const failure = this.failure();
    return failure?.from === change ? failure.error : undefined;
  }

  /** The error that the question shows. Any other one is shown by the page. */
  protected unsureError(): ApiError | undefined {
    const failure = this.failure();
    return failure?.unsure ? failure.error : undefined;
  }

  protected reviewEndorsement(current: VersionedPolicy, input: EndorsementInput): void {
    const { id, number, movements } = current.policy;
    const asked = this.api.previewEndorsement(id, input, current.etag).pipe(
      map((preview): Asked => ({
        change: 'endorse',
        id,
        content: endorsementQuestion(number, preview),
        save: () => this.api.endorse(id, input, this.keys.endorse, current.etag),
        // The first movement that the page did not have, and not the last one: after a repeated key the answer is the
        // policy as it is now, and another agent may have changed it.
        message: ({ policy }) => endorsedMessage(policy.movements[movements.length].amount),
      })),
    );
    this.review('endorse', id, asked);
  }

  protected reviewCancellation(current: VersionedPolicy, input: CancellationInput): void {
    const { id, number } = current.policy;
    const asked = this.api.previewCancellation(id, input, current.etag).pipe(
      map((preview): Asked => ({
        change: 'cancel',
        id,
        content: cancellationQuestion(number, preview),
        save: () => this.api.cancel(id, input, this.keys.cancel, current.etag),
        message: ({ policy }) => cancelledMessage(policy.cancelledFrom as string, preview.total),
      })),
    );
    this.review('cancel', id, asked);
  }

  protected confirm(): void {
    const asked = this.question();
    // The buttons are only gone once the page is drawn again, and a second click can come first.
    if (!asked || this.saving()) {
      return;
    }
    this.question.set(undefined);
    this.start();
    this.answered(asked.save()).subscribe({
      next: (changed) => this.changed(asked, changed),
      error: (failure: unknown) => {
        const error = toApiError(failure);
        const unsure = mayBeSaved(error);
        this.rejected(asked.change, asked.id, error, unsure);
        if (unsure) {
          this.question.set(asked);
        }
      },
    });
  }

  /**
   * The browser gives the focus back to the review button only sometimes, so the page does it. The button is disabled
   * while the preview loads and mostly loses the focus then, but not when the answer comes before the page is drawn.
   */
  protected dismiss(): void {
    const form = this.question()?.change === 'endorse' ? this.endorseForm : this.cancelForm;
    this.question.set(undefined);
    afterNextRender(() => form()?.focusReview(), { injector: this.injector });
  }

  /** Asks for the money of a change. Only an answer opens the question. */
  private review(change: Change, id: string, preview: Observable<Asked>): void {
    // The buttons are only disabled once the page is drawn again, and a second click can come first.
    if (this.saving()) {
      return;
    }
    this.start();
    this.answered(preview).subscribe({
      next: (asked) => {
        this.saving.set(false);
        this.question.set(asked);
      },
      error: (failure: unknown) => this.rejected(change, id, toApiError(failure)),
    });
  }

  protected reload(id: string): void {
    this.answered(this.api.get(id))
      .pipe(takeUntil(this.pressed))
      .subscribe({
        next: (current) => {
          this.show(current);
          this.keys = newKeys();
          this.failure.set(undefined);
          this.reloadOffered.set(false);
        },
        error: (failure: unknown) => {
          this.failure.set({ error: toApiError(failure) });
          this.showAlert();
        },
      });
  }

  /** A new request about a change: what the one before said is over. */
  private start(): void {
    this.pressed.next();
    this.saving.set(true);
    this.saved.set(undefined);
    this.failure.set(undefined);
    this.reloadOffered.set(false);
  }

  private changed({ change, message }: Asked, changed: VersionedPolicy): void {
    this.show(changed);
    this.keys[change] = crypto.randomUUID();
    this.saving.set(false);
    if (change === 'endorse') {
      this.saves.update((count) => count + 1);
    }
    this.saved.set(message(changed));
    afterNextRender(
      () => {
        const saved = this.savedMessage()?.nativeElement;
        if (saved) {
          focusInPlace(saved);
        }
      },
      { injector: this.injector },
    );
  }

  private rejected(from: Change, id: string, error: ApiError, unsure = false): void {
    this.saving.set(false);
    this.failure.set({ error, from, unsure });
    this.reloadOffered.set(RELOAD_OFFERED.includes(error.code ?? ''));
    // The question opens again with an error after which the change may be saved.
    if (!unsure) {
      this.showAlert(from);
    }
    if (POLICY_OVER.includes(error.code ?? '')) {
      // The message stays. Without an answer, the page shows what it had.
      this.answered(this.api.get(id))
        .pipe(takeUntil(this.pressed))
        .subscribe({ next: (current) => this.show(current), error: () => undefined });
    }
  }

  /**
   * Brings the alert of the page into sight once it is drawn. Not if the form that sent the request has a wrong field:
   * that field gets the focus and is what has to be in sight. The other form may still show one of an earlier answer.
   */
  private showAlert(from?: Change): void {
    afterNextRender(
      () => {
        if (from && this.host.querySelector(`${FORMS[from]} [aria-invalid="true"]`)) {
          return;
        }
        const alert = this.host.querySelector<HTMLElement>('[role="alert"]');
        if (alert) {
          bringIntoSight(alert);
        }
      },
      { injector: this.injector },
    );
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
    this.keys = newKeys();
    this.saving.set(false);
    this.question.set(undefined);
    this.saved.set(undefined);
    this.failure.set(undefined);
    this.reloadOffered.set(false);
  }
}
