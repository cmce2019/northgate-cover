import { HttpErrorResponse, type HttpInterceptorFn } from '@angular/common/http';
import { inject } from '@angular/core';
import { catchError, from, switchMap, throwError } from 'rxjs';
import { API } from '../api-address';
import { Session } from './session';

/** The API of the application, except the health check, which needs no login. */
function needsToken(url: string): boolean {
  const { origin, pathname } = new URL(url, location.origin);
  return (
    origin === location.origin && pathname.startsWith(`${API}/`) && pathname !== `${API}/health`
  );
}

export const tokenInterceptor: HttpInterceptorFn = (request, next) => {
  if (!needsToken(request.url)) {
    return next(request);
  }
  const session = inject(Session);
  return from(session.token()).pipe(
    switchMap((token) =>
      next(request.clone({ setHeaders: { Authorization: `Bearer ${token}` } })).pipe(
        // The status decides, not the code: a proxy or a filter can answer without our format.
        catchError((failure: unknown) =>
          throwError(() =>
            failure instanceof HttpErrorResponse && failure.status === 401
              ? session.ended()
              : failure,
          ),
        ),
      ),
    ),
  );
};
