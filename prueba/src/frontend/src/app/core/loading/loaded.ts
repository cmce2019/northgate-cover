import { catchError, map, of, startWith, timeout, type Observable } from 'rxjs';
import { toApiError, type ApiError } from '../errors/api-error';

/** What a page has while it loads, with its data, or after a failure. */
export type Loaded<T> =
  { state: 'loading' } | { state: 'ready'; data: T } | { state: 'failed'; error: ApiError };

/** Without a limit, a connection that never answers would keep the page loading. */
export const ANSWER_TIMEOUT_MS = 10_000;

export function loaded<T>(source: Observable<T>): Observable<Loaded<T>> {
  return source.pipe(
    timeout(ANSWER_TIMEOUT_MS),
    map((data): Loaded<T> => ({ state: 'ready', data })),
    catchError((failure: unknown) =>
      of<Loaded<T>>({ state: 'failed', error: toApiError(failure) }),
    ),
    startWith<Loaded<T>>({ state: 'loading' }),
  );
}
