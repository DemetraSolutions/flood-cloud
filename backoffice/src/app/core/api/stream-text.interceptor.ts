import {
  HttpContextToken,
  HttpErrorResponse,
  HttpEvent,
  HttpEventType,
  HttpHeaderResponse,
  HttpHeaders,
  HttpInterceptorFn,
  HttpResponse,
} from '@angular/common/http';
import { inject, InjectionToken } from '@angular/core';
import { Observable } from 'rxjs';

/**
 * Marks a request whose text answer is read while it arrives, in pieces (the statistics streams and
 * their file downloads): see {@link streamTextInterceptor}.
 */
export const STREAM_TEXT = new HttpContextToken<boolean>(() => false);

/** The `fetch` the streamed requests use; a token so that tests do not touch the network. */
export const STREAM_FETCH = new InjectionToken<typeof fetch>('STREAM_FETCH', {
  factory: () => (input, init) => fetch(input, init),
});

/**
 * Answers the requests marked with {@link STREAM_TEXT} with the Fetch API and its streaming
 * reader, instead of the `HttpClient` backend. The reason is memory: the backend keeps the whole
 * text received so far (`partialText` is cumulative) and a file of 200 MB sent as base64 would
 * be held, and copied at every event, as a string of 280 MB. Here every `DownloadProgress` event
 * carries only the text that arrived since the previous one (`partialText` is a delta), and the
 * final `HttpResponse` has an empty body: whoever reads the stream keeps what it needs and drops
 * the rest.
 *
 * It must be the LAST interceptor, so that the others (API base URL, DPoP proof and token, refresh
 * on `401`, error mapping, server clock) apply to these requests exactly as to the others: it
 * receives the request they have already prepared and answers with the same kinds of event and
 * failure as the backend (`HttpErrorResponse`, with the body as text for a refusal, status `0` for a
 * network failure). Unsubscribing aborts the request.
 */
export const streamTextInterceptor: HttpInterceptorFn = (req, next) => {
  if (!req.context.get(STREAM_TEXT)) {
    return next(req);
  }
  const send = inject(STREAM_FETCH);
  return new Observable<HttpEvent<string>>((subscriber) => {
    const abort = new AbortController();
    const run = async () => {
      const url = req.urlWithParams;
      try {
        const headers = new Headers();
        for (const name of req.headers.keys()) {
          headers.set(name, req.headers.getAll(name)!.join(','));
        }
        headers.set('Accept', 'application/json, text/plain, */*');
        const body = req.serializeBody();
        const type = req.detectContentTypeHeader();
        if (body !== null && type !== null && !headers.has('Content-Type')) {
          headers.set('Content-Type', type);
        }
        const response = await send(url, {
          method: req.method,
          headers,
          body: body as string | null,
          credentials: req.withCredentials ? 'include' : 'same-origin',
          signal: abort.signal,
        });
        const received: Record<string, string> = {};
        response.headers.forEach((value, name) => (received[name] = value));
        const answered = new HttpHeaders(received);
        const status = { status: response.status, statusText: response.statusText, url };
        if (!response.ok) {
          subscriber.error(
            new HttpErrorResponse({ ...status, headers: answered, error: await response.text() }),
          );
          return;
        }
        subscriber.next(new HttpHeaderResponse({ ...status, headers: answered }));
        const reader = response.body!.getReader();
        const decoder = new TextDecoder();
        let loaded = 0;
        const emit = (text: string) => {
          if (text !== '') {
            loaded += text.length;
            subscriber.next({ type: HttpEventType.DownloadProgress, loaded, partialText: text });
          }
        };
        for (let part = await reader.read(); !part.done; part = await reader.read()) {
          emit(decoder.decode(part.value, { stream: true }));
        }
        emit(decoder.decode());
        subscriber.next(new HttpResponse({ ...status, headers: answered, body: '' }));
        subscriber.complete();
      } catch (error) {
        if (!abort.signal.aborted) {
          subscriber.error(
            new HttpErrorResponse({ error, status: 0, statusText: 'Unknown Error', url }),
          );
        }
      }
    };
    void run();
    return () => abort.abort();
  });
};
