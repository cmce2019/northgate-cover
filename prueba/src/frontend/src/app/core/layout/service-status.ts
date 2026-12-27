import { HttpClient } from '@angular/common/http';
import { Component, inject } from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { catchError, map, of, timeout } from 'rxjs';
import type { components } from '../../api/schema';
import { API } from '../api-address';
import { toApiError, type ApiError } from '../errors/api-error';
import { ErrorAlert } from '../errors/error-alert';

type Health = components['schemas']['Health'];
interface Status {
  state: 'loading' | 'available' | 'unavailable';
  error?: ApiError;
}

@Component({
  selector: 'app-service-status',
  imports: [ErrorAlert],
  template: `
    <p role="status">
      @switch (status().state) {
        @case ('loading') {
          Checking the service…
        }
        @case ('available') {
          Service: available
        }
        @case ('unavailable') {
          Service: unavailable
        }
      }
    </p>
    @if (status().error; as error) {
      <app-error-alert [error]="error" />
    }
  `,
})
export class ServiceStatus {
  protected readonly status = toSignal(
    inject(HttpClient)
      .get<Health | null>(`${API}/health`)
      .pipe(
        // Without a limit, a connection that never answers would keep the page loading.
        timeout(10_000),
        map((health): Status => ({ state: health?.status === 'UP' ? 'available' : 'unavailable' })),
        catchError((failure: unknown) => {
          const error = toApiError(failure);
          // The API also answers 503 to say DOWN, which is a state and not an error to explain.
          return of<Status>({
            state: 'unavailable',
            error: error.code === null ? undefined : error,
          });
        }),
      ),
    { initialValue: { state: 'loading' } as Status },
  );
}
