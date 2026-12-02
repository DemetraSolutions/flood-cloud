import { HttpClient, HttpContext, HttpEventType } from '@angular/common/http';
import { Observable } from 'rxjs';
import { ApiError, parseApiErrorBody } from '../../core/api/api-error';
import { STREAM_TEXT } from '../../core/api/stream-text.interceptor';

/** How far a statistics extraction is: `done` of `total` blocks (the total may grow when a block is split). */
export interface StatsProgress {
  readonly done: number;
  readonly total: number;
}

/** A `progress` line of the stream. */
export interface StatsProgressStep extends StatsProgress {
  readonly type: 'progress';
}

/** The final `result` line of a query stream: the `data` of the answer. */
export interface StatsResultStep {
  readonly type: 'result';
  readonly data: unknown;
}

/** The end of an export stream: the file, built from its chunks, with the name the server suggested. */
export interface StatsFileStep {
  readonly type: 'file';
  readonly contentType: string;
  /** The bytes of the file. */
  readonly blob: Blob;
  /** `Content-Disposition` of the stream response, `null` when absent. */
  readonly disposition: string | null;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** The failure for a stream the browser cannot use (malformed line, no final line, wrong kind of line). */
function badAnswer(): ApiError {
  return new ApiError({
    status: 200,
    code: 'PROVIDER_ERROR',
    message: 'Unexpected statistics stream',
  });
}

/**
 * The failure carried by an `error` line. The HTTP answer itself was `200`, so the status is `200`;
 * the code is the one of the standard envelope (an unknown code is a bad answer).
 */
function errorOf(line: Record<string, unknown>): ApiError {
  const parsed = parseApiErrorBody({ error: line['error'] });
  return parsed === null
    ? badAnswer()
    : new ApiError({ status: 200, code: parsed.code, message: parsed.message });
}

/**
 * Sends a statistics request to a stream route and reads its NDJSON answer while it arrives. The
 * request is marked {@link STREAM_TEXT}, so the last interceptor answers it with the Fetch API's
 * streaming reader and every download event carries only the new text (`partialText` is a
 * delta); the reader here keeps just the line being received (everything consumed is dropped, so
 * memory does not grow with the stream). The other interceptors apply as to any request, and a
 * failure before the stream starts (`422`, `401`, `404`, `503`) arrives as an {@link ApiError}.
 *
 * Lines: `progress` anywhere; for a query one `result`; for an export `fileStart` (the content
 * type), `fileChunk` (base64, decoded as it arrives, the text is not kept) and `fileEnd` (the
 * number of bytes), which ends the stream and makes the file. An `error` line, a malformed or
 * misplaced line, a content type that is not accepted, a byte count that does not match, or a
 * stream that ends without its final line fail with an {@link ApiError}, and everything received is
 * discarded. It emits a step for every `progress` line and one for the final line, then
 * completes. Unsubscribing cancels the request.
 *
 * @param http The client.
 * @param url Path of the stream route.
 * @param body The request body.
 * @param expect The answer to expect: `result` for a query, `file` for an export.
 * @param contentTypes For a `file`: the content types accepted for it (without parameters, lower
 *   case).
 */
export function statsStream(
  http: HttpClient,
  url: string,
  body: unknown,
  expect: 'result',
): Observable<StatsProgressStep | StatsResultStep>;
export function statsStream(
  http: HttpClient,
  url: string,
  body: unknown,
  expect: 'file',
  contentTypes: readonly string[],
): Observable<StatsProgressStep | StatsFileStep>;
export function statsStream(
  http: HttpClient,
  url: string,
  body: unknown,
  expect: 'result' | 'file',
  contentTypes: readonly string[] = [],
): Observable<StatsProgressStep | StatsResultStep | StatsFileStep> {
  return new Observable((subscriber) => {
    /** The text of the line being received (what was consumed is dropped). */
    let pending = '';
    let finished = false;
    let disposition: string | null = null;
    /** The file being received: its content type and the decoded chunks. */
    let started: string | null = null;
    let parts: Uint8Array<ArrayBuffer>[] = [];
    let received = 0;

    const fail = (error: ApiError) => {
      finished = true;
      parts = [];
      subscriber.error(error);
    };

    const handleFile = (line: Record<string, unknown>) => {
      if (
        line['type'] === 'fileStart' &&
        started === null &&
        typeof line['contentType'] === 'string' &&
        contentTypes.includes(line['contentType'].split(';')[0]!.trim().toLowerCase())
      ) {
        started = line['contentType'];
      } else if (
        line['type'] === 'fileChunk' &&
        started !== null &&
        typeof line['base64'] === 'string'
      ) {
        try {
          const bytes = decodeBase64(line['base64']);
          received += bytes.length;
          parts.push(bytes);
        } catch (error) {
          fail(error as ApiError);
        }
      } else if (line['type'] === 'fileEnd' && started !== null && line['bytes'] === received) {
        finished = true;
        subscriber.next({
          type: 'file',
          contentType: started,
          blob: new Blob(parts, { type: started }),
          disposition,
        });
        parts = [];
      } else {
        fail(badAnswer());
      }
    };

    const handle = (raw: string) => {
      const text = raw.trim();
      if (text === '') {
        return;
      }
      let line: unknown;
      try {
        line = JSON.parse(text);
      } catch {
        fail(badAnswer());
        return;
      }
      if (!isRecord(line)) {
        fail(badAnswer());
      } else if (
        line['type'] === 'progress' &&
        Number.isInteger(line['done']) &&
        Number.isInteger(line['total'])
      ) {
        subscriber.next({
          type: 'progress',
          done: line['done'] as number,
          total: line['total'] as number,
        });
      } else if (line['type'] === 'error') {
        fail(errorOf(line));
      } else if (expect === 'result' && line['type'] === 'result' && isRecord(line['data'])) {
        finished = true;
        subscriber.next({ type: 'result', data: line['data'] });
      } else if (expect === 'file') {
        handleFile(line);
      } else {
        fail(badAnswer());
      }
    };

    /**
     * Handles every complete line of the new text (the rest of the last one too when `last`), then
     * drops them: only the part of the line still being received is kept, and it is searched for
     * its newline only from where the new text starts.
     */
    const consume = (text: string, last: boolean) => {
      let lineStart = 0;
      let end: number;
      let searchFrom = pending.length;
      pending += text;
      while (!finished && (end = pending.indexOf('\n', searchFrom)) !== -1) {
        handle(pending.slice(lineStart, end));
        lineStart = searchFrom = end + 1;
      }
      pending = pending.slice(lineStart);
      if (last && !finished) {
        handle(pending);
      }
      if (last || finished) {
        pending = '';
      }
    };

    const request = http
      .post(url, body, {
        observe: 'events',
        reportProgress: true,
        responseType: 'text',
        context: new HttpContext().set(STREAM_TEXT, true),
      })
      .subscribe({
        next: (event) => {
          if (event.type === HttpEventType.ResponseHeader) {
            disposition = event.headers.get('Content-Disposition');
          } else if (event.type === HttpEventType.DownloadProgress) {
            consume(event.partialText ?? '', false);
          } else if (event.type === HttpEventType.Response) {
            disposition = event.headers.get('Content-Disposition') ?? disposition;
            consume(event.body ?? '', true);
          }
        },
        error: (error: unknown) => subscriber.error(error),
        complete: () => {
          if (finished) {
            subscriber.complete();
          } else {
            fail(badAnswer());
          }
        },
      });
    return () => request.unsubscribe();
  });
}

/** `Uint8Array.fromBase64` (recent engines), absent from the TypeScript library of the project. */
interface Base64Decoder {
  fromBase64?: (text: string) => Uint8Array<ArrayBuffer>;
}

/**
 * Decodes the base64 of a `fileChunk` line: with the engine's own decoder when it has one, with
 * `atob` and a plain loop otherwise.
 *
 * @param base64 The encoded chunk.
 * @returns The bytes.
 * @throws ApiError `PROVIDER_ERROR` when the text is not valid base64.
 */
export function decodeBase64(base64: string): Uint8Array<ArrayBuffer> {
  try {
    const native = (Uint8Array as unknown as Base64Decoder).fromBase64;
    if (native !== undefined) {
      return native.call(Uint8Array, base64);
    }
    const binary = atob(base64);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) {
      bytes[i] = binary.charCodeAt(i);
    }
    return bytes;
  } catch {
    throw badAnswer();
  }
}
