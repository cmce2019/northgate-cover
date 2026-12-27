import { HttpClient } from '@angular/common/http';
import { inject, Injectable } from '@angular/core';
import type { Observable } from 'rxjs';
import type { components } from '../../api/schema';
import { API } from '../api-address';

export type ReferenceData = components['schemas']['ReferenceData'];

/** Business types and limits. The cache of the browser is the only cache. */
@Injectable({ providedIn: 'root' })
export class ReferenceDataService {
  private readonly http = inject(HttpClient);

  get(): Observable<ReferenceData> {
    return this.http.get<ReferenceData>(`${API}/reference-data`);
  }
}
