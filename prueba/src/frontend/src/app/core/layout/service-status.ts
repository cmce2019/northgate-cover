import { HttpClient } from '@angular/common/http';
import { Component, inject } from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { catchError, map, of, timeout } from 'rxjs';
import type { components } from '../../api/schema';

type Health = components['schemas']['Health'];
type State = 'loading' | 'available' | 'unavailable';

@Component({
  selector: 'app-service-status',
  template: `
    <p role="status">
      @switch (state()) {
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
  `,
})
export class ServiceStatus {
  protected readonly state = toSignal(
    inject(HttpClient)
      .get<Health | null>('/api/v1/health')
      .pipe(
        // Without a limit, a connection that never answers would keep the page loading.
        timeout(10_000),
        map((health): State => (health?.status === 'UP' ? 'available' : 'unavailable')),
        catchError(() => of<State>('unavailable')),
      ),
    { initialValue: 'loading' as State },
  );
}
