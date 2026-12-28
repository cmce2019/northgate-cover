import { LowerCasePipe } from '@angular/common';
import { Component, ElementRef, inject, linkedSignal, viewChild } from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { MatButton } from '@angular/material/button';
import { ActivatedRoute, RouterLink } from '@angular/router';
import { catchError, combineLatest, forkJoin, map, startWith, Subject, switchMap } from 'rxjs';
import { ErrorAlert } from '../../../core/errors/error-alert';
import { unknownIfNotAnId } from '../../../core/errors/unknown-id';
import { loaded, type Loaded } from '../../../core/loading/loaded';
import {
  ReferenceDataService,
  type ReferenceData,
} from '../../../core/reference-data/reference-data';
import { StatusLabel } from '../../../shared/status-label';
import { PolicyChanges } from '../change/policy-changes';
import { UpdatedNotice } from '../change/updated-notice';
import { PoliciesApi, type VersionedPolicy } from '../policies-api';
import { PolicyDetails } from './policy-details';
import { PolicyHistory } from './policy-history';
import { STATUS_TEXTS, STATUS_TONES } from '../policy-texts';

interface Data {
  current: VersionedPolicy;
  reference: ReferenceData;
}

/** To each form, which on a phone is far below. */
const SHORTCUTS = [
  { heading: 'endorse-heading', text: 'Endorse' },
  { heading: 'cancel-heading', text: 'Cancel policy' },
];

@Component({
  selector: 'app-policy-page',
  imports: [
    ErrorAlert,
    MatButton,
    PolicyChanges,
    PolicyDetails,
    PolicyHistory,
    LowerCasePipe,
    RouterLink,
    StatusLabel,
    UpdatedNotice,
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
              <!-- A new one for each policy: nothing of one reaches the next, also before the page is drawn. -->
              @for (id of [policy.id]; track id) {
                <app-policy-changes
                  [current]="page.data.current"
                  [referenceData]="page.data.reference"
                  (changed)="show($event)"
                />
              }
            </div>
          </div>
        }
      }
      <!-- The last of the page: it stays at the lower edge of the window and moves nothing above it. -->
      <app-updated-notice
        [shown]="changes()?.updated() ?? false"
        [busy]="changes()?.saving() ?? false"
        [over]="opened !== undefined && opened.current.policy.status !== 'ACTIVE'"
        (reload)="changes()?.reload()"
      />
    </main>
  `,
})
export class PolicyPage {
  private readonly api = inject(PoliciesApi);
  private readonly references = inject(ReferenceDataService);
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef).nativeElement;

  protected readonly changes = viewChild(PolicyChanges);
  protected readonly statusTexts = STATUS_TEXTS;
  protected readonly statusTones = STATUS_TONES;
  protected readonly shortcuts = SHORTCUTS;
  protected readonly retry = new Subject<void>();

  private readonly opened = inject(ActivatedRoute).paramMap.pipe(
    map((params) => params.get('id') ?? ''),
  );
  private readonly opening = toSignal(
    combineLatest([this.opened, this.retry.pipe(startWith(undefined))]).pipe(
      switchMap(([id]) => {
        const current = this.api.get(id).pipe(catchError(unknownIfNotAnId('POLICY_NOT_FOUND')));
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

  /** The policy of an answer about the one on the page. A late one of the policy before is left aside. */
  protected show(current: VersionedPolicy): void {
    this.state.update((page) =>
      page.state === 'ready' && page.data.current.policy.id === current.policy.id
        ? { state: 'ready', data: { ...page.data, current } }
        : page,
    );
  }
}
