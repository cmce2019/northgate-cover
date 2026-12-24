import { HttpClient } from '@angular/common/http';
import { inject, Injectable } from '@angular/core';
import type { Observable } from 'rxjs';
import type { components } from '../../api/schema';

export type Quote = components['schemas']['Quote'];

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

  get(id: string): Observable<Quote> {
    return this.http.get<Quote>(`/api/v1/quotes/${encodeURIComponent(id)}`);
  }
}
