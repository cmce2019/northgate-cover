import { HttpClient, type HttpResponse } from '@angular/common/http';
import { inject, Injectable } from '@angular/core';
import { map, type Observable } from 'rxjs';
import type { components } from '../../api/schema';
import { API } from '../../core/api-address';
import type { SortOrder } from '../../shared/data-grid/columns';
import type { CancellationPreview, EndorsementPreview } from './change/change-texts';

export type Policy = components['schemas']['Policy'];
export type PolicySearchResult = components['schemas']['PolicyPage'];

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

  /** The values as the address has them. A missing one is left to the default of the API. */
  search(
    q: string | null,
    status: string | null,
    page: string | null,
    { sort, direction }: SortOrder,
  ): Observable<PolicySearchResult> {
    const params = {
      ...(q && { q }),
      ...(status && { status }),
      ...(page && { page }),
      ...(sort && { sort }),
      ...(direction && { direction }),
    };
    return this.http.get<PolicySearchResult>(`${API}/policies`, { params });
  }

  get(id: string): Observable<VersionedPolicy> {
    return this.http.get<Policy>(url(id), { observe: 'response' }).pipe(map(versioned));
  }

  /** What an endorsement would do. Nothing is saved, so it has no key. */
  previewEndorsement(
    id: string,
    input: EndorsementInput,
    etag: string,
  ): Observable<EndorsementPreview> {
    return this.preview(`${url(id)}/endorsements/preview`, input, etag);
  }

  previewCancellation(
    id: string,
    input: CancellationInput,
    etag: string,
  ): Observable<CancellationPreview> {
    return this.preview(`${url(id)}/cancellation/preview`, input, etag);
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

  private preview<T>(path: string, input: object, etag: string): Observable<T> {
    return this.http.post<T>(path, input, { headers: { 'If-Match': etag } });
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
  return `${API}/policies/${encodeURIComponent(id)}`;
}

function versioned(answer: HttpResponse<Policy>): VersionedPolicy {
  return { policy: answer.body as Policy, etag: answer.headers.get('ETag') ?? '' };
}
