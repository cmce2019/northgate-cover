import {
  afterNextRender,
  Component,
  computed,
  ElementRef,
  inject,
  Injector,
  input,
  viewChild,
} from '@angular/core';
import { outputFromObservable, takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { MatButton } from '@angular/material/button';
import type { ApiError } from '../../../core/errors/api-error';
import { ErrorAlert } from '../../../core/errors/error-alert';
import type { ReferenceData } from '../../../core/reference-data/reference-data';
import { bringIntoSight, focusInPlace } from '../../../shared/in-sight';
import type { VersionedPolicy } from '../policies-api';
import { CancelForm } from './cancel-form';
import { ChangeFlow, type Change, type Step } from './change-flow';
import { ChangeQuestion, UNSURE_TEXT } from './change-question';
import { EndorseForm } from './endorse-form';
import { isBehindNotice } from './updated-notice';
import { checkOnReturn } from './version-check';

const FORMS: Record<Change, string> = { endorse: 'app-endorse-form', cancel: 'app-cancel-form' };

/** The column of the changes of one policy: both forms, the question before a change is saved and how it ended. */
@Component({
  selector: 'app-policy-changes',
  imports: [CancelForm, ChangeQuestion, EndorseForm, ErrorAlert, MatButton],
  providers: [ChangeFlow],
  // Without anything to show, the tables have its room.
  host: { '[hidden]': 'empty()' },
  styles: ':host:not([hidden]) { display: block; }',
  template: `
    @let policy = current().policy;
    @if (flow.saved(); as message) {
      <p #savedMessage class="saved" role="status" tabindex="-1">{{ message }}</p>
    }
    @if (!flow.question() && flow.failure(); as failure) {
      <app-error-alert [error]="failure.error" />
      @if (failure.unsure) {
        <p>{{ unsureText }}</p>
      }
    }
    @if (flow.reloadOffered()) {
      <p>
        <button matButton="outlined" type="button" (click)="flow.reload(policy.id)">
          Reload policy
        </button>
      </p>
    }
    @if (policy.status === 'ACTIVE') {
      <app-endorse-form
        class="card"
        [policy]="policy"
        [referenceData]="referenceData()"
        [saving]="flow.saving()"
        [error]="errorOf('endorse')"
        [currentValue]="currentValueOf('endorse')"
        (submitted)="flow.reviewEndorsement(current(), $event)"
      />
      <app-cancel-form
        class="card"
        [policy]="policy"
        [referenceData]="referenceData()"
        [saving]="flow.saving()"
        [error]="errorOf('cancel')"
        [currentValue]="currentValueOf('cancel')"
        (submitted)="flow.reviewCancellation(current(), $event)"
      />
    }
    <app-change-question
      [content]="flow.question()?.content"
      [error]="unsureError()"
      (dismissed)="dismiss()"
      (confirmed)="flow.confirm()"
    />
  `,
})
export class PolicyChanges {
  /** The policy that the page shows, with its `ETag`. */
  readonly current = input.required<VersionedPolicy>();
  readonly referenceData = input.required<ReferenceData>();

  protected readonly flow = inject(ChangeFlow);
  /** The policy of an answer, for the page. */
  readonly changed = outputFromObservable(this.flow.policy);

  /** For the notice, which is at the end of the page and not in this column. */
  readonly updated = this.flow.updated.asReadonly();
  readonly saving = this.flow.saving.asReadonly();

  protected readonly unsureText = UNSURE_TEXT;
  protected readonly empty = computed(
    () => !this.flow.saved() && !this.flow.failure() && this.current().policy.status !== 'ACTIVE',
  );
  private readonly injector = inject(Injector);
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef).nativeElement;
  private readonly savedMessage = viewChild<ElementRef<HTMLElement>>('savedMessage');
  private readonly endorseForm = viewChild(EndorseForm);
  private readonly cancelForm = viewChild(CancelForm);

  constructor() {
    this.flow.steps.pipe(takeUntilDestroyed()).subscribe((step) => this.after(step));
    checkOnReturn(() => this.current());
  }

  reload(): void {
    this.flow.reload(this.current().policy.id);
  }

  /** The insured value of now, if this form sent the change that was rejected because of it. */
  protected currentValueOf(change: Change): string | undefined {
    const line = this.flow.currentValue();
    return line?.change === change ? line.insuredValue : undefined;
  }

  /** The error of a request of this form, for its fields. */
  protected errorOf(change: Change): ApiError | undefined {
    const failure = this.flow.failure();
    return failure?.from === change ? failure.error : undefined;
  }

  /** The error that the question shows. Any other one is shown beside the tables. */
  protected unsureError(): ApiError | undefined {
    const failure = this.flow.failure();
    return failure?.unsure ? failure.error : undefined;
  }

  /**
   * The browser gives the focus back to the review button only sometimes, so this does it. The button is disabled
   * while the preview loads and mostly loses the focus then, but not when the answer comes before the page is drawn.
   */
  protected dismiss(): void {
    const form = this.flow.question()?.change === 'endorse' ? this.endorseForm : this.cancelForm;
    this.flow.dismiss();
    afterNextRender(() => form()?.focusReview(), { injector: this.injector });
  }

  private after({ result, change }: Step): void {
    if (result === 'rejected') {
      this.showAlert(change);
      return;
    }
    if (change === 'endorse') {
      this.endorseForm()?.empty();
    }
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

  /**
   * Brings the alert into sight once it is drawn. Not if the form that sent the request has a wrong field: that field
   * gets the focus and is what has to be in sight. The other form may still show one of an earlier answer.
   */
  private showAlert(from?: Change): void {
    afterNextRender(
      () => {
        if (from && this.host.querySelector(`${FORMS[from]} [aria-invalid="true"]`)) {
          return;
        }
        const alert = this.host.querySelector<HTMLElement>('[role="alert"]');
        if (!alert) {
          return;
        }
        if (isBehindNotice(alert)) {
          alert.scrollIntoView({ block: 'nearest', behavior: 'instant' });
        } else {
          bringIntoSight(alert);
        }
      },
      { injector: this.injector },
    );
  }
}
