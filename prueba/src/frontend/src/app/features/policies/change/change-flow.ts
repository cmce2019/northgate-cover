import { DestroyRef, inject, Injectable, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { map, Subject, takeUntil, timeout, type Observable } from 'rxjs';
import { apiError, toApiError, type ApiError } from '../../../core/errors/api-error';
import { ANSWER_TIMEOUT_MS } from '../../../core/loading/loaded';
import {
  PoliciesApi,
  type CancellationInput,
  type EndorsementInput,
  type Policy,
  type VersionedPolicy,
} from '../policies-api';
import {
  cancellationQuestion,
  cancelledMessage,
  endorsedMessage,
  endorsementQuestion,
  type QuestionContent,
} from './change-texts';

export type Change = 'endorse' | 'cancel';

/** How a change ended. A policy that could not be loaded again is of no form. */
export interface Step {
  result: 'saved' | 'rejected';
  change: Change | undefined;
}

/** The error to show, and the form that sent the request, if one did. */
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

/** After these errors the agent can load the policy again and repeat the change. */
const RELOAD_OFFERED = ['POLICY_CHANGED', 'CONCURRENT_CHANGE', 'IDEMPOTENCY_KEY_REUSED'];
/** After these errors the policy is no longer what the page shows. */
const POLICY_OVER = ['POLICY_CANCELLED', 'POLICY_EXPIRED'];

/** Without an answer, or with one of a failure of the server, the change may have been saved. */
function mayBeSaved(error: ApiError): boolean {
  return error.status === 0 || error.status >= 500;
}

/** The newest that is not reversed, also if it is only scheduled (A11). */
function insuredValueOf(policy: Policy): string {
  const kept = policy.versions.filter((version) => version.state !== 'REVERSED');
  return kept[kept.length - 1].insuredValue;
}

function newKeys(): Record<Change, string> {
  return { endorse: crypto.randomUUID(), cancel: crypto.randomUUID() };
}

/**
 * The steps of a change of one policy: preview, question, save and result. It lives as long as the part of the page
 * that provides it, so nothing of one policy is left for another.
 */
@Injectable()
export class ChangeFlow {
  private readonly api = inject(PoliciesApi);
  private readonly destroyRef = inject(DestroyRef);

  /**
   * One for each form, and the same for every press until its change is saved, so that a lost answer saves nothing
   * twice.
   */
  private keys = newKeys();
  /** A new press: a policy that is still being loaded again would be older than the answer to it. */
  private readonly pressed = new Subject<void>();
  private readonly policies = new Subject<VersionedPolicy>();
  private readonly ended = new Subject<Step>();

  /** While a change is calculated or saved. */
  readonly saving = signal(false);
  /** The change that the open question asks about. */
  readonly question = signal<Asked | undefined>(undefined);
  /** The message of the change that was saved last, until another is asked for. */
  readonly saved = signal<string | undefined>(undefined);
  readonly failure = signal<Failure | undefined>(undefined);
  readonly reloadOffered = signal(false);
  /** Another agent has changed the policy, and the page has not offered to reload it for an error. */
  readonly updated = signal(false);
  /** After `POLICY_CHANGED`: the insured value of now, for the form that sent the rejected change. */
  readonly currentValue = signal<{ change: Change; insuredValue: string } | undefined>(undefined);
  /** The policy of an answer: after a save, a reload, or a policy that has ended. */
  readonly policy = this.policies.asObservable();
  readonly steps = this.ended.asObservable();

  reviewEndorsement(current: VersionedPolicy, input: EndorsementInput): void {
    const { id, number } = current.policy;
    const asked = this.api.previewEndorsement(id, input, current.etag).pipe(
      map((preview): Asked => ({
        change: 'endorse',
        id,
        content: endorsementQuestion(number, preview),
        save: () => this.api.endorse(id, input, this.keys.endorse, current.etag),
        // Of the preview, and not of the answer: after a repeated key that is the policy as it is now, and another
        // agent may have changed it. The money is the same, because both are of one revision.
        message: () => endorsedMessage(preview.amount),
      })),
    );
    this.review('endorse', id, asked);
  }

  reviewCancellation(current: VersionedPolicy, input: CancellationInput): void {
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

  confirm(): void {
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

  /** The agent closed the question without confirming. */
  dismiss(): void {
    this.question.set(undefined);
  }

  reload(id: string): void {
    // While a change is saved, new keys could save it twice.
    if (this.saving()) {
      return;
    }
    // What is still on its way about the policy would be older than this answer.
    this.pressed.next();
    this.unlessPressed(this.api.get(id)).subscribe({
      next: (current) => {
        this.policies.next(current);
        this.keys = newKeys();
        this.failure.set(undefined);
        this.reloadOffered.set(false);
        this.updated.set(false);
        const { policy } = current;
        this.currentValue.update(
          (line) => line && { ...line, insuredValue: insuredValueOf(policy) },
        );
        if (policy.status !== 'ACTIVE') {
          this.sayOver(policy.status);
        }
      },
      error: (failure: unknown) => {
        this.failure.set({ error: toApiError(failure) });
        this.ended.next({ result: 'rejected', change: undefined });
      },
    });
  }

  /** A request about the policy whose answer is dropped if the agent presses a button before it comes. */
  unlessPressed<T>(request: Observable<T>): Observable<T> {
    return this.answered(request).pipe(takeUntil(this.pressed));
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

  /** A new request about a change: what the one before said is over. */
  private start(): void {
    this.pressed.next();
    this.saving.set(true);
    this.saved.set(undefined);
    this.failure.set(undefined);
    this.reloadOffered.set(false);
  }

  private changed({ change, message }: Asked, changed: VersionedPolicy): void {
    this.keys[change] = crypto.randomUUID();
    this.saving.set(false);
    this.saved.set(message(changed));
    this.updated.set(false);
    this.currentValue.set(undefined);
    this.policies.next(changed);
    this.ended.next({ result: 'saved', change });
  }

  private rejected(from: Change, id: string, error: ApiError, unsure = false): void {
    this.saving.set(false);
    this.failure.set({ error, from, unsure });
    this.reloadOffered.set(RELOAD_OFFERED.includes(error.code ?? ''));
    // The notice offers the same button.
    if (this.reloadOffered()) {
      this.updated.set(false);
    }
    // The question opens again with an error after which the change may be saved.
    if (!unsure) {
      this.ended.next({ result: 'rejected', change: from });
    }
    if (error.code === 'POLICY_CHANGED') {
      this.lookAtChanged(from, id);
    }
    if (POLICY_OVER.includes(error.code ?? '')) {
      this.currentValue.set(undefined);
      // The message stays. Without an answer, the page shows what it had.
      this.unlessPressed(this.api.get(id)).subscribe({
        next: (current) => {
          this.policies.next(current);
          this.updated.set(false);
        },
        error: () => undefined,
      });
    }
  }

  /**
   * The page keeps showing what it had, and only says the insured value of now. A policy that is over is shown at once.
   * Without an answer nothing more is shown.
   */
  private lookAtChanged(change: Change, id: string): void {
    this.currentValue.set(undefined);
    this.unlessPressed(this.api.get(id)).subscribe({
      next: (current) => {
        const { policy } = current;
        if (policy.status === 'ACTIVE') {
          this.currentValue.set({ change, insuredValue: insuredValueOf(policy) });
        } else {
          this.policies.next(current);
          this.sayOver(policy.status);
        }
      },
      error: () => undefined,
    });
  }

  /** Nothing is left to repeat, so the page says why the forms are gone. */
  private sayOver(status: 'CANCELLED' | 'EXPIRED'): void {
    this.currentValue.set(undefined);
    this.reloadOffered.set(false);
    const code = status === 'CANCELLED' ? 'POLICY_CANCELLED' : 'POLICY_EXPIRED';
    this.failure.set({ error: apiError(422, code) });
    this.ended.next({ result: 'rejected', change: undefined });
  }

  /** A request about the policy that is open. */
  private answered<T>(request: Observable<T>): Observable<T> {
    return request.pipe(timeout(ANSWER_TIMEOUT_MS), takeUntilDestroyed(this.destroyRef));
  }
}
