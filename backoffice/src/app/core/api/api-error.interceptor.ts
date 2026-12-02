import { HttpErrorResponse, HttpInterceptorFn } from '@angular/common/http';
import { inject, Injector } from '@angular/core';
import { catchError, from, map, Observable, of, switchMap, throwError } from 'rxjs';
import { UmMode } from '../um/um-mode';
import { IS_API_REQUEST } from './api-base-url.interceptor';
import { toApiError } from './api-error';

/** Parses a text as JSON; a text that is not JSON is returned as it is (and will not be an envelope). */
function parseJsonOrText(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return text;
  }
}

/** The same failure with another body. */
function withBody(error: HttpErrorResponse, body: unknown): HttpErrorResponse {
  return new HttpErrorResponse({
    error: body,
    headers: error.headers,
    status: error.status,
    statusText: error.statusText,
    url: error.url ?? undefined,
  });
}

/**
 * A request that asked for a binary answer (`responseType: 'blob'`, as the statistics export did)
 * gets its JSON error envelope inside a Blob, and one that asked for text (`responseType: 'text'`,
 * as the statistics streams do) gets it as a string: reads it and parses it, so the failure is
 * handled like any other. Any other failure is returned untouched.
 */
function unwrapBodyError(error: HttpErrorResponse): Observable<HttpErrorResponse> {
  const body: unknown = error.error;
  if (typeof body === 'string') {
    return of(withBody(error, parseJsonOrText(body)));
  }
  if (!(body instanceof Blob)) {
    return of(error);
  }
  return from(body.text()).pipe(map((text) => withBody(error, parseJsonOrText(text))));
}

/**
 * Turns the HTTP failures of backend API requests into {@link ApiError}. Requests not marked
 * as API requests, and errors that are not HTTP failures, pass through unchanged. A `UM_REQUIRED`
 * answer (the elevated mode was asked for but the session no longer has it) also turns the mode
 * off here, so the pages that follow it read again without the non fiscal sales.
 */
export const apiErrorInterceptor: HttpInterceptorFn = (req, next) => {
  if (!req.context.get(IS_API_REQUEST)) {
    return next(req);
  }
  const injector = inject(Injector);
  return next(req).pipe(
    catchError((error: unknown) => {
      if (!(error instanceof HttpErrorResponse)) {
        return throwError(() => error);
      }
      return unwrapBodyError(error).pipe(
        switchMap((failure) => {
          const apiError = toApiError(failure);
          if (apiError.code === 'UM_REQUIRED') {
            injector.get(UmMode).expire();
          }
          return throwError(() => apiError);
        }),
      );
    }),
  );
};
