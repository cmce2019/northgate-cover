import { HttpClient } from '@angular/common/http';
import { inject, Injectable } from '@angular/core';
import type { Observable } from 'rxjs';
import type { components } from '../../api/schema';

export type Quote = components['schemas']['Quote'];
type Policy = components['schemas']['Policy'];
/** The API checks the comment, so it is any text. */
export type ReviewInput = components['schemas']['ReviewQuoteRequest'];

/** What the agent typed. The API checks it, so every field is text. */
export interface QuoteInput {
  businessName: string;
  businessType: string;
  insuredValue: string;
  startDate: string;
}

@Injectable({ providedIn: 'root' })
export class QuotesApi {
  private readonly http = inject(HttpClient);

  create(input: QuoteInput): Observable<Quote> {
    return this.http.post<Quote>('/api/v1/quotes', input);
  }

  /** The same key for the same quote makes a repeated request answer with the policy already issued. */
  issue(quoteId: string, key: string): Observable<Policy> {
    return this.http.post<Policy>(
      '/api/v1/policies',
      { quoteId },
      { headers: { 'Idempotency-Key': key } },
    );
  }

  review(quoteId: string, input: ReviewInput): Observable<Quote> {
    return this.http.post<Quote>(`/api/v1/quotes/${encodeURIComponent(quoteId)}/review`, input);
  }

  get(id: string): Observable<Quote> {
    return this.http.get<Quote>(`/api/v1/quotes/${encodeURIComponent(id)}`);
  }
}
