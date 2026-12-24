import { HttpClient, type HttpResponse } from '@angular/common/http';
import { inject, Injectable } from '@angular/core';
import { map, type Observable } from 'rxjs';
import type { components } from '../../api/schema';
import type { CancellationPreview, EndorsementPreview } from './change/change-texts';

export type Policy = components['schemas']['Policy'];

/** A policy and its `ETag`, which a change of it sends back as `If-Match`. */
export interface VersionedPolicy {
  policy: Policy;
  etag: string;
}

/** What the agent typed. The API checks it, so every field is text. */
export interface EndorsementInput {
  insuredValue: string;
  effectiveDate: string;
  reason: string;
}

export interface CancellationInput {
  effectiveDate: string;
  reason: string;
}

@Injectable({ providedIn: 'root' })
export class PoliciesApi {
  private readonly http = inject(HttpClient);

  get(id: string): Observable<VersionedPolicy> {
    return this.http.get<Policy>(url(id), { observe: 'response' }).pipe(map(versioned));
  }

  endorse(
    id: string,
    input: EndorsementInput,
    key: string,
    etag: string,
  ): Observable<VersionedPolicy> {
    return this.change(`${url(id)}/endorsements`, input, key, etag);
  }

  cancel(
    id: string,
    input: CancellationInput,
    key: string,
    etag: string,
  ): Observable<VersionedPolicy> {
    return this.change(`${url(id)}/cancellation`, input, key, etag);
  }

  /** The same key makes a repeated request answer with the change already saved. */
  private change(
    path: string,
    input: object,
    key: string,
    etag: string,
  ): Observable<VersionedPolicy> {
    return this.http
      .post<Policy>(path, input, {
        headers: { 'Idempotency-Key': key, 'If-Match': etag },
        observe: 'response',
      })
      .pipe(map(versioned));
  }
}

function url(id: string): string {
  return `/api/v1/policies/${encodeURIComponent(id)}`;
}

function versioned(answer: HttpResponse<Policy>): VersionedPolicy {
  return { policy: answer.body as Policy, etag: answer.headers.get('ETag') ?? '' };
}
