import { Component, inject } from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { ActivatedRoute, RouterLink } from '@angular/router';
import { combineLatest, forkJoin, startWith, Subject, switchMap } from 'rxjs';
import { ErrorAlert } from '../../../core/errors/error-alert';
import { loaded, type Loaded } from '../../../core/loading/loaded';
import { ReferenceDataService, type ReferenceData } from '../../../core/reference-data/reference-data';
import { PoliciesApi, type Policy } from '../policies-api';
import { PolicyDetails } from './policy-details';

interface Data {
  policy: Policy;
  reference: ReferenceData;
}

@Component({
  selector: 'app-policy-page',
  imports: [ErrorAlert, PolicyDetails, RouterLink],
  template: `
    <main>
      @let page = state();
      <h1>Policy {{ page.state === 'ready' ? page.data.policy.number : '' }}</h1>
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
          <app-policy-details
            [policy]="page.data.policy"
            [businessTypes]="page.data.reference.businessTypes"
          />
        }
      }
    </main>
  `,
})
export class PolicyPage {
  private readonly api = inject(PoliciesApi);
  private readonly references = inject(ReferenceDataService);

  protected readonly retry = new Subject<void>();
  protected readonly state = toSignal(
    combineLatest([inject(ActivatedRoute).paramMap, this.retry.pipe(startWith(undefined))]).pipe(
      switchMap(([params]) =>
        loaded(
          forkJoin({
            policy: this.api.get(params.get('id') ?? ''),
            reference: this.references.get(),
          }),
        ),
      ),
    ),
    { initialValue: { state: 'loading' } as Loaded<Data> },
  );
}
