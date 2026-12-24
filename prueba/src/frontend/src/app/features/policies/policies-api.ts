import { HttpClient } from '@angular/common/http';
import { inject, Injectable } from '@angular/core';
import type { Observable } from 'rxjs';
import type { components } from '../../api/schema';

export type Policy = components['schemas']['Policy'];

@Injectable({ providedIn: 'root' })
export class PoliciesApi {
  private readonly http = inject(HttpClient);

  get(id: string): Observable<Policy> {
    return this.http.get<Policy>(`/api/v1/policies/${encodeURIComponent(id)}`);
  }
}
