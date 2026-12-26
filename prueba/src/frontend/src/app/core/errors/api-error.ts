import { HttpErrorResponse, type HttpInterceptorFn } from '@angular/common/http';
import { catchError, throwError } from 'rxjs';
import type { components } from '../../api/schema';

type Problem = components['schemas']['Problem'];

/** Every failed request, whatever happened. The app reads errors only in this shape. */
export interface ApiError {
  kind: 'api-error';
  /** 0 when there was no answer. */
  status: number;
  /** Null for an answer that is not a problem. It can be a code that this version does not know. */
  code: string | null;
  correlationId: string;
  params: Record<string, string>;
  errors: components['schemas']['FieldError'][];
}

export function toApiError(failure: unknown): ApiError {
  if (isApiError(failure)) {
    return failure;
  }
  const answer = failure instanceof HttpErrorResponse && failure.status !== 0 ? failure : null;
  if (!answer) {
    // No answer, or none in time: for the agent the service is not available.
    return apiError(0, 'SERVICE_UNAVAILABLE');
  }
  return fromAnswer(answer);
}

function fromAnswer(answer: HttpErrorResponse): ApiError {
  const body = answer.error as Partial<Problem> | null;
  // Without a code the body is not a problem, and nothing in it is used.
  const problem: Partial<Problem> = typeof body?.code === 'string' ? body : {};
  return {
    ...apiError(answer.status, problem.code ?? null),
    correlationId: problem.correlationId ?? answer.headers.get('X-Correlation-Id') ?? '',
    params: problem.params ?? {},
    errors: problem.errors ?? [],
  };
}

export const apiErrorInterceptor: HttpInterceptorFn = (request, next) =>
  next(request).pipe(catchError((failure: unknown) => throwError(() => toApiError(failure))));

export function apiError(status: number, code: string | null): ApiError {
  return { kind: 'api-error', status, code, correlationId: '', params: {}, errors: [] };
}

function isApiError(failure: unknown): failure is ApiError {
  return (failure as Partial<ApiError> | null)?.kind === 'api-error';
}
