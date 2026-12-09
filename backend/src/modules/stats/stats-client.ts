import { AppError } from '../../shared/http/errors.ts';
import type { ErrorCode, ErrorDetail } from '../../shared/http/errors.ts';
import type { Logger } from '../../shared/logging/logger.ts';
import type { StatsTokenContext, StatsTokenSigner } from './stats-token.ts';

/** Path of the streamed query on the statistics service (NDJSON: progress lines, then one final line). */
export const STATS_QUERY_STREAM_PATH = '/internal/v1/query/stream';

/** Path of the streamed export on the statistics service (NDJSON: progress lines, then one final line carrying the file in base64). */
export const STATS_EXPORT_STREAM_PATH = '/internal/v1/export/stream';

/** The resources of the statistics service a call may ask: the generic query, the advanced report, the comparison of two perimeters and the named views. */
export type StatsResource = 'query' | 'advanced-report' | 'compare' | 'views';

/** The resources that have a file export: every one but the named views, which are not exportable (the backoffice builds the file of a card from the view it holds). */
export type StatsExportResource = Exclude<StatsResource, 'views'>;

/**
 * The path of the stream of a resource on the statistics service: `/internal/v1/query/stream` and `/internal/v1/export/stream` for the generic query, `/internal/v1/<resource>/stream` and `/internal/v1/<resource>/export/stream` for the others.
 *
 * @param resource The resource asked.
 * @param exporting Whether the call asks for a file.
 * @returns The path, which the token is signed for.
 */
export function statsStreamPath(resource: StatsExportResource, exporting: boolean): string;
export function statsStreamPath(resource: StatsResource, exporting: false): string;
export function statsStreamPath(resource: StatsResource, exporting: boolean): string {
  if (resource === 'query') {
    return exporting ? STATS_EXPORT_STREAM_PATH : STATS_QUERY_STREAM_PATH;
  }
  return `/internal/v1/${resource}${exporting ? '/export' : ''}/stream`;
}

/** Path of the description of the semantic layer on the statistics service (a plain JSON answer, no stream). */
export const STATS_CATALOG_PATH = '/internal/v1/catalog';

/** Path of the guides of the statistics on the statistics service (a plain JSON answer: every guide in the language of the token). */
export const STATS_GUIDES_PATH = '/internal/v1/guides';

/** The form of the identifier of a guide (a family and one to four names, e.g. `glossary.revenue`): the same pattern as the service's, which a test compares. */
export const STATS_GUIDE_ID_PATTERN = /^[a-z][a-zA-Z0-9-]*(\.[a-zA-Z0-9-]+){1,4}$/;

/** The longest identifier of a guide, in characters. */
export const STATS_GUIDE_ID_MAX_LENGTH = 80;

/** The family of the guides that explain a concept shared by many statistics (`glossary.<name>`). */
export const STATS_GLOSSARY_FAMILY = 'glossary';

/** The `Content-Type` of a stream of the service and of the streams of the backend. */
export const STATS_NDJSON_CONTENT_TYPE = 'application/x-ndjson; charset=utf-8';

/** The formats of an export. */
export type StatsExportFormat = 'csv' | 'xlsx' | 'pdf';

/** The `Content-Type` the service must answer with for each format of an export: any other is a failure of the service. */
export const STATS_EXPORT_CONTENT_TYPES: Readonly<Record<StatsExportFormat, string>> = {
  csv: 'text/csv; charset=utf-8',
  xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  pdf: 'application/pdf',
};

/** Largest answer of the service that is read (a query answers at most a few thousand rows): a larger one is a failure, never held in memory. */
export const STATS_MAX_RESPONSE_BYTES = 16 * 1024 * 1024;

/**
 * Most bytes of a whole stream of the service, newlines included, and therefore also of any one of its lines (a file travels in base64 inside one line): a longer one ends the stream with a failure and is never held in memory.
 */
export const STATS_STREAM_MAX_BYTES = 24 * 1024 * 1024;

/** Most bytes of a whole stream of an export (newlines included): the base64 of a file of 200 MB, in chunks, with their lines. The other streams keep {@link STATS_STREAM_MAX_BYTES}. */
export const STATS_EXPORT_STREAM_MAX_BYTES = 280 * 1024 * 1024;

/** Longest line of the stream of an export, a `fileChunk` (at most 1 MB of file in base64, about 1.4 MB) included: a longer one ends the stream with a failure. */
export const STATS_FILE_CHUNK_MAX_LINE = 2 * 1024 * 1024;

/** Largest file of an export that is not streamed to the client (the backend assembles it in memory from the chunks of the service): a larger one is `STATS_TOO_HEAVY`. */
export const STATS_ASSEMBLED_FILE_MAX_BYTES = 15 * 1024 * 1024;

/** The status the service gives to each code it may put in an `error` line (the line has no status of its own): the pair is looked up in the same closed set as an answer of the service. */
const LINE_STATUS: ReadonlyMap<string, number> = new Map([
  ['VALIDATION_ERROR', 422],
  ['PLACE_NOT_FOUND', 404],
  ['GROUP_NOT_FOUND', 404],
  ['CUSTOMER_NOT_FOUND', 404],
  ['FORBIDDEN', 403],
  ['STATS_TOO_HEAVY', 503],
  ['BUSY', 503],
  ['CLUSTER_UNAVAILABLE', 503],
  ['TIMEOUT', 504],
]);

/** Most field problems copied from a validation error of the service. */
const MAX_DETAILS = 50;
/** Longest message and field text copied from the service. */
const MAX_TEXT = 200;

/** What the service answers with, for the codes the backend passes on as they are (status and code must both match). */
const PASSED_ON: ReadonlyMap<string, ErrorCode> = new Map<string, ErrorCode>([
  ['422 VALIDATION_ERROR', 'VALIDATION_ERROR'],
  ['404 PLACE_NOT_FOUND', 'NOT_FOUND'],
  ['404 GROUP_NOT_FOUND', 'NOT_FOUND'],
  ['404 CUSTOMER_NOT_FOUND', 'NOT_FOUND'],
  ['403 FORBIDDEN', 'FORBIDDEN'],
  ['503 STATS_TOO_HEAVY', 'STATS_TOO_HEAVY'],
  ['503 BUSY', 'BUSY'],
]);

/** One query to the statistics service. */
export interface StatsQueryInput {
  /** The context the token carries. */
  readonly context: StatsTokenContext;
  /** The body, as the client sent it and the backend validated it. */
  readonly body: Readonly<Record<string, unknown>>;
  /** Aborts the call when the client closes its connection. */
  readonly signal: AbortSignal;
  /** The resource of the service the body is for; the generic query when absent. */
  readonly resource?: StatsResource;
  /** The path of the stream to open, signed into the token, instead of the one of the `resource`: the CRM routes of the service are not resources of the statistics, their module names its own paths. */
  readonly path?: string;
}

/** One plain JSON call: a query whose `path` is always named (there is no resource to derive it from). */
export interface StatsPlainInput extends StatsQueryInput {
  readonly path: string;
}

/** One request for the description of the semantic layer or for the guides: the context the token carries and the signal of the client (the body is always `{}`). */
export interface StatsCatalogInput {
  readonly context: StatsTokenContext;
  /** Aborts the call when the client closes its connection. */
  readonly signal: AbortSignal;
}

/** One export request to the statistics service. */
export interface StatsExportInput extends Omit<StatsQueryInput, 'resource'> {
  /** The resource of the service the body is for; the generic query when absent. The named views have no export. */
  readonly resource?: StatsExportResource;
  /** The format asked for: the answer must be a file of exactly this kind. */
  readonly format: StatsExportFormat;
}

/** A file produced by the statistics service. */
export interface StatsFile {
  /** The `Content-Type` of the file (always the one expected for the format). */
  readonly contentType: string;
  /** The bytes of the file. */
  readonly body: Buffer;
  /** The data rows the service says the file has (the CRM exports say it), `undefined` when it does not say. */
  readonly rows?: number;
}

/**
 * One line of a stream, as the backend relays it: only the members listed here ever come from the service.
 * The last line of a stream is always a `result` (a query), a `fileEnd` (an export) or an `error`; every line before it is a `progress`, or one of the file of an export: exactly one `fileStart`, then any number of `fileChunk`, then the `fileEnd`
 * (progress lines may come between them). The last one carries in `bytes` the size of the file, which equals the sum of the sizes of the chunks.
 * Every line but `progress` and `error` carries the bytes of the line as the service sent them (`raw`, without the newline), which the backend relays as they are: a `fileChunk` is checked
 * in place, never parsed (`base64` is a view on the bytes of `raw`, not a copy).
 */
export type StatsStreamLine =
  | { readonly type: 'progress'; readonly done: number; readonly total: number }
  | { readonly type: 'result'; readonly data: unknown; readonly raw: Buffer }
  | { readonly type: 'fileStart'; readonly contentType: string; readonly raw: Buffer }
  | { readonly type: 'fileChunk'; readonly base64: Buffer; /** The size of the bytes of the chunk, once decoded. */ readonly bytes: number; readonly raw: Buffer }
  | { readonly type: 'fileEnd'; readonly bytes: number; /** The data rows of the file, when the service says it (a safe non-negative integer). */ readonly rows?: number; readonly raw: Buffer }
  | { readonly type: 'error'; readonly error: AppError };

/** The statistics service seen from the backend. */
export interface StatsClient {
  /**
   * Sends one query with a freshly signed token and returns the `data` of the answer. It rides the stream of the service ({@link StatsClient.queryStream}, progress ignored): the headers come at once and the heartbeats of the service keep the connection alive however long the extraction takes, so no timer of the HTTP client cuts it before the time limit.
   *
   * @param input Context, body and the signal of the client.
   * @returns The `data` member of the answer of the service.
   * @throws {AppError} `VALIDATION_ERROR` (with the details of the service), `NOT_FOUND` (for the service's `PLACE_NOT_FOUND` and `GROUP_NOT_FOUND`, as every 404 of the API), `STATS_TOO_HEAVY`, `BUSY` and `STATS_UNAVAILABLE` (the data of the group are not reachable) as the service says them;
   * `STATS_TIMEOUT`; and `PROVIDER_ERROR` for everything else (unreachable, a token refused, an answer that is not what was expected, a client that left), with no detail of why.
   */
  query(input: StatsQueryInput): Promise<unknown>;

  /**
   * Sends one export request with a freshly signed token and returns the file, on the stream of the service as {@link StatsClient.query} does. Same timeout, abort and redirect policy as {@link StatsClient.query}; the file is assembled from the chunks of the service, at most {@link STATS_ASSEMBLED_FILE_MAX_BYTES} long.
   *
   * @param input Context, body, the signal of the client and the format asked for.
   * @returns The file, with the content type expected for the format.
   * @throws {AppError} The same errors as {@link StatsClient.query}; `STATS_TOO_HEAVY` when the file is larger than {@link STATS_ASSEMBLED_FILE_MAX_BYTES} (the streamed export has no such limit but the one of the stream); and `PROVIDER_ERROR` when the file does not start with the content type of the format, or the chunks are not in order or do not add up.
   */
  exportFile(input: StatsExportInput): Promise<StatsFile>;

  /**
   * Opens a streamed query (`POST /internal/v1/query/stream`): the answer is read line by line as it arrives, never held whole. The one timeout of the client covers the whole stream.
   *
   * @param input Context, body and the signal of the client.
   * @returns The lines of the stream. Once it is open it never throws: a failure of the service, a malformed or oversized line, a stream that ends without its final line, the timeout (`STATS_TIMEOUT`) and an unreachable service are all
   * a last `error` line; a client that left (its signal aborted) simply ends it. Stopping the iteration early cancels the call.
   * @throws {AppError} Before the stream starts, what {@link StatsClient.query} throws: a refused call (`VALIDATION_ERROR`, `NOT_FOUND`, `BUSY`...) and an answer that is not a stream.
   */
  queryStream(input: StatsQueryInput): Promise<AsyncIterable<StatsStreamLine>>;

  /**
   * Opens a streamed export (`POST /internal/v1/export/stream`). Same as {@link StatsClient.queryStream}, with the lines of a file instead of the `result` line: one `fileStart` (whose content type must be the one of the format), `fileChunk` lines (each at most {@link STATS_FILE_CHUNK_MAX_LINE} long, in base64) and the `fileEnd`
   * whose `bytes` must equal the sum of the sizes of the chunks. The whole stream may be {@link STATS_EXPORT_STREAM_MAX_BYTES} long. Lines out of order, a second `fileStart`, a chunk without a start and an end that does not add up end the stream with a `PROVIDER_ERROR` line.
   *
   * @param input Context, body, the signal of the client and the format asked for.
   * @returns The lines of the stream.
   * @throws {AppError} The same errors as {@link StatsClient.queryStream}.
   */
  exportStream(input: StatsExportInput): Promise<AsyncIterable<StatsStreamLine>>;

  /**
   * Sends one plain JSON call (no stream) to a route of the service that has no streamed variant (`POST` with a signed token, the answer is `{ data }`): the CRM question about which customers a caller may reach. Same time limit, abort, redirect and size policy as {@link StatsClient.query}.
   *
   * @param input Context, body, the signal of the client and the `path` to call (required).
   * @returns The `data` member of the answer of the service.
   * @throws {AppError} The same errors as {@link StatsClient.query}.
   */
  queryPlain(input: StatsPlainInput): Promise<unknown>;

  /**
   * Asks the description of the semantic layer (`POST /internal/v1/catalog`: levels, measures, dimensions, filters, limits, rules and the JSON Schemas of the bodies, in the language of the token). A signed token and the same policy as the other calls (time limit, no redirect, cap on the size).
   *
   * @param input Context and the signal of the client.
   * @returns The `data` member of the answer of the service, as it is.
   * @throws {AppError} `STATS_TIMEOUT`, and `PROVIDER_ERROR` for everything else (the service unreachable, a refusal, an answer that is not JSON of the expected form), with no detail of why.
   */
  catalog(input: StatsCatalogInput): Promise<unknown>;

  /**
   * Asks the guides of the statistics (`POST /internal/v1/guides`: the glossary and the guide of each table and chart of the backoffice, in the language of the token). The same call, token and policy as {@link StatsClient.catalog}.
   *
   * @param input Context and the signal of the client.
   * @returns The `data` member of the answer of the service, as it is.
   * @throws {AppError} As {@link StatsClient.catalog}.
   */
  guides(input: StatsCatalogInput): Promise<unknown>;
}

/** Collaborators of {@link createStatsClient}. */
export interface StatsClientOptions {
  /** Base URL of the service, without trailing slash (`STATS_SERVICE_URL`). */
  readonly baseUrl: string;
  /** Time the whole call may take, in milliseconds. */
  readonly timeoutMs: number;
  readonly signer: StatsTokenSigner;
  readonly logger: Logger;
  /** The `fetch` to use; the global one by default (a test may replace it). */
  readonly fetch?: typeof fetch;
}

/** What follows the base64 of a `fileChunk` line. */
const CHUNK_TAIL = Buffer.from('"}');

/** What a `fileChunk` line starts with: the service writes `{"type":"fileChunk","base64":"..."}` in that order, with no space. */
const CHUNK_HEAD = Buffer.from('{"type":"fileChunk","base64":"');

/** The size of the bytes a canonical base64 stands for. */
const decodedSize = (base64: Buffer): number => (base64.byteLength / 4) * 3 - (base64.byteLength > 0 && base64[base64.byteLength - 1] === 0x3d ? (base64[base64.byteLength - 2] === 0x3d ? 2 : 1) : 0);

/** Whether bytes are canonical base64 (the alphabet, a length that is a multiple of 4, and `=` only as the one or two last characters). */
function isBase64(bytes: Buffer): boolean {
  let end = bytes.byteLength;
  if (end % 4 !== 0) {
    return false;
  }
  if (end > 0 && bytes[end - 1] === 0x3d) {
    end -= bytes[end - 2] === 0x3d ? 2 : 1;
  }
  for (let at = 0; at < end; at += 1) {
    const c = bytes[at]!;
    if (!((c >= 0x41 && c <= 0x5a) || (c >= 0x61 && c <= 0x7a) || (c >= 0x30 && c <= 0x39) || c === 0x2b || c === 0x2f)) {
      return false;
    }
  }
  return true;
}

const isObject = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value);

/** Reads a response body up to {@link STATS_MAX_RESPONSE_BYTES}; `null` when it is longer. */
async function readLimited(response: Response): Promise<Buffer | null> {
  if (response.body === null) {
    return Buffer.alloc(0);
  }
  const chunks: Uint8Array[] = [];
  let size = 0;
  for await (const chunk of response.body as unknown as AsyncIterable<Uint8Array>) {
    size += chunk.byteLength;
    if (size > STATS_MAX_RESPONSE_BYTES) {
      // Leaving the loop cancels the stream: the rest of the answer is never read.
      return null;
    }
    chunks.push(chunk);
  }
  return Buffer.concat(chunks);
}

/** Copies the problems of a validation error of the service: only well-formed entries, cut in number and length. */
function detailsOf(value: unknown): ErrorDetail[] {
  if (!Array.isArray(value)) {
    return [];
  }
  const details: ErrorDetail[] = [];
  for (const entry of value as unknown[]) {
    if (details.length < MAX_DETAILS && isObject(entry) && typeof entry['field'] === 'string' && typeof entry['issue'] === 'string') {
      details.push({ field: entry['field'].slice(0, MAX_TEXT), issue: entry['issue'].slice(0, MAX_TEXT) });
    }
  }
  return details;
}

/**
 * Builds the client of the statistics service: one `POST /internal/v1/query` (or `/internal/v1/export`) with `fetch`, a token signed for that exact request, a time limit, the abort of the call when the client leaves, no redirect followed (the token would travel with it)
 * and a cap on the size of the answer. Nothing of what the service says goes to the caller but its `data` and the closed set of errors of {@link PASSED_ON}: no header, no text outside that set, no stack. Every failure is logged
 * with its kind and status, never with the token, the body or a message of the service.
 *
 * @param options Service URL, time limit, signer, logger and (for a test) `fetch`.
 * @returns The client.
 */
export function createStatsClient(options: StatsClientOptions): StatsClient {
  const { baseUrl, timeoutMs, signer, logger } = options;
  const doFetch = options.fetch ?? fetch;
  const unavailable = (reason: string, fields: Readonly<Record<string, unknown>> = {}): AppError => {
    logger.warn('the statistics service failed', { reason, ...fields });
    return new AppError('PROVIDER_ERROR');
  };
  /** The failure of a call or of the reading of its answer: the timeout, a client that left, or a service that cannot be reached. */
  /**
   * The final line of a stream, which is a `result` for a query and a `file` for an export (the lines of any other kind are refused as the stream is read, see `interpret`): an `error` line is thrown as the error it stands for,
   * and a stream that gives nothing but progress is a client that left (the stream ends with an error line in every other case).
   */
  const finalLine = async (lines: AsyncIterable<StatsStreamLine>): Promise<Extract<StatsStreamLine, { type: 'result' }>> => {
    let last: StatsStreamLine | null = null;
    for await (const line of lines) {
      last = line;
    }
    if (last?.type === 'error') {
      throw last.error;
    }
    if (last?.type !== 'result') {
      throw unavailable('the client closed the connection');
    }
    return last;
  };
  const interrupted = (timeout: AbortSignal, signal: AbortSignal): AppError => {
    if (timeout.aborted) {
      logger.warn('the statistics service did not answer in time', { timeoutMs });
      return new AppError('STATS_TIMEOUT');
    }
    return unavailable(signal.aborted ? 'the client closed the connection' : 'the service is unreachable');
  };
  /** One signed call, up to the headers of the answer. */
  const call = async (path: string, { context, body, signal }: StatsQueryInput, accept: string): Promise<{ response: Response; timeout: AbortSignal; signal: AbortSignal }> => {
    const payload = JSON.stringify(body);
    const token = signer.sign({ method: 'POST', path, body: payload, context });
    const timeout = AbortSignal.timeout(timeoutMs);
    try {
      const response = await doFetch(`${baseUrl}${path}`, {
        method: 'POST',
        headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json', accept },
        body: payload,
        redirect: 'error',
        signal: AbortSignal.any([signal, timeout]),
      });
      return { response, timeout, signal };
    } catch {
      throw interrupted(timeout, signal);
    }
  };
  /** Reads the whole answer of a call, within the cap. */
  const readAll = async ({ response, timeout, signal }: { response: Response; timeout: AbortSignal; signal: AbortSignal }): Promise<Buffer> => {
    let bytes: Buffer | null;
    try {
      bytes = await readLimited(response);
    } catch {
      throw interrupted(timeout, signal);
    }
    if (bytes === null) {
      throw unavailable('the answer is too large', { status: response.status });
    }
    return bytes;
  };
  /** Parses the JSON of an answer. */
  const parse = (bytes: Buffer, status: number): unknown => {
    try {
      return JSON.parse(bytes.toString('utf8'));
    } catch {
      throw unavailable('the answer is not JSON', { status });
    }
  };
  /** Turns the JSON error of a non-200 answer into the error of the backend. */
  const failure = (status: number, parsed: unknown): AppError => {
    const error = isObject(parsed) && isObject(parsed['error']) ? parsed['error'] : {};
    const code = typeof error['code'] === 'string' ? error['code'] : '';
    const passed = PASSED_ON.get(`${String(status)} ${code}`);
    if (passed === undefined) {
      if (status === 503 && code === 'CLUSTER_UNAVAILABLE') {
        logger.warn('the statistics service cannot reach the data of the group', { status });
        return new AppError('STATS_UNAVAILABLE');
      }
      if (status === 504 && code === 'TIMEOUT') {
        logger.warn('the statistics service gave up on the query', { status });
        return new AppError('STATS_TIMEOUT');
      }
      return unavailable('the service refused or failed the call', { status, code: code.slice(0, 40) });
    }
    // A 404 says nothing of what was not found, as every 404 of the API: the service's text is not passed on.
    const message = passed !== 'NOT_FOUND' && passed !== 'FORBIDDEN' && typeof error['message'] === 'string' && error['message'] !== '' ? error['message'].slice(0, MAX_TEXT) : undefined;
    const details = passed === 'VALIDATION_ERROR' ? detailsOf(error['details']) : [];
    return new AppError(passed, {
      ...(message === undefined ? {} : { message }),
      ...(details.length === 0 ? {} : { details }),
      ...(passed === 'BUSY' ? { headers: { 'Retry-After': '1' } } : {}),
    });
  };
  /**
   * Turns one line of a stream into what the backend relays; `null` when it is not one of the allowed lines. `expected` is the content type of the file of an export, `null` for a query (which has no file lines).
   * A `fileChunk` line is checked by its bytes (the head, the base64 and the tail), never parsed, and is at most {@link STATS_FILE_CHUNK_MAX_LINE} long; every other line is parsed, up to {@link STATS_MAX_RESPONSE_BYTES}.
   * The order of the lines is not looked at here (see `linesOf`).
   */
  const interpret = (raw: Buffer, expected: string | null): StatsStreamLine | null => {
    if (expected !== null && raw.byteLength >= CHUNK_HEAD.byteLength + CHUNK_TAIL.byteLength && raw.subarray(0, CHUNK_HEAD.byteLength).equals(CHUNK_HEAD)) {
      const base64 = raw.subarray(CHUNK_HEAD.byteLength, raw.byteLength - CHUNK_TAIL.byteLength);
      return raw.byteLength <= STATS_FILE_CHUNK_MAX_LINE && raw.subarray(raw.byteLength - CHUNK_TAIL.byteLength).equals(CHUNK_TAIL) && isBase64(base64) ? { type: 'fileChunk', base64, bytes: decodedSize(base64), raw } : null;
    }
    if (raw.byteLength > STATS_MAX_RESPONSE_BYTES) {
      return null;
    }
    let parsed: unknown;
    try {
      parsed = JSON.parse(raw.toString('utf8'));
    } catch {
      return null;
    }
    if (!isObject(parsed)) {
      return null;
    }
    switch (parsed['type']) {
      case 'progress': {
        const { done, total } = parsed;
        return typeof done === 'number' && typeof total === 'number' && Number.isSafeInteger(done) && Number.isSafeInteger(total) && done >= 0 && total >= 0 ? { type: 'progress', done, total } : null;
      }
      case 'result':
        // Relayed as it is: nothing but `type` and `data` may come with it.
        return expected === null && Object.keys(parsed).length === 2 && Object.hasOwn(parsed, 'data') ? { type: 'result', data: parsed['data'], raw } : null;
      case 'fileStart':
        return expected !== null && Object.keys(parsed).length === 2 && parsed['contentType'] === expected ? { type: 'fileStart', contentType: expected, raw } : null;
      case 'fileEnd': {
        const { bytes, rows } = parsed;
        const keys = Object.keys(parsed).length;
        const rowsOk = keys === 2 || (keys === 3 && typeof rows === 'number' && Number.isSafeInteger(rows) && rows >= 0);
        return expected !== null && rowsOk && typeof bytes === 'number' && Number.isSafeInteger(bytes) && bytes >= 0 ? { type: 'fileEnd', bytes, ...(keys === 3 ? { rows: rows as number } : {}), raw } : null;
      }
      case 'error': {
        const code = isObject(parsed['error']) && typeof parsed['error']['code'] === 'string' ? parsed['error']['code'] : '';
        return { type: 'error', error: failure(LINE_STATUS.get(code) ?? 0, parsed) };
      }
      default:
        return null;
    }
  };
  /**
   * The lines of an open stream; see {@link StatsClient.queryStream} for what it yields. `expected` is the content type of the file of an export, `null` for a query. Besides what `interpret` checks of each line, this checks the order of the lines of a file (one `fileStart`, then the chunks,
   * then the `fileEnd`, whose `bytes` must be the sum of the sizes of the chunks, counted as they pass), the size of the stream and of each line. Nothing is kept of a line once it is yielded.
   */
  async function* linesOf(opened: { response: Response; timeout: AbortSignal; signal: AbortSignal }, expected: string | null): AsyncGenerator<StatsStreamLine> {
    const { response, timeout, signal } = opened;
    const malformed = (reason: string): StatsStreamLine => ({ type: 'error', error: unavailable(reason) });
    const maxTotal = expected === null ? STATS_STREAM_MAX_BYTES : STATS_EXPORT_STREAM_MAX_BYTES;
    const maxLine = expected === null ? STATS_STREAM_MAX_BYTES : STATS_FILE_CHUNK_MAX_LINE;
    // The line being received: its pieces and their size (a line is joined only when it is complete, so a long one is not copied again at every chunk).
    let parts: Buffer[] = [];
    let size = 0;
    let total = 0;
    // The file of an export: whether its start came, and the bytes of its chunks so far.
    let started = false;
    let sent = 0;
    try {
      for await (const chunk of response.body as unknown as AsyncIterable<Buffer>) {
        total += chunk.byteLength;
        if (total > maxTotal) {
          yield malformed('the stream is too large');
          return;
        }
        let offset = 0;
        while (offset < chunk.byteLength) {
          const end = chunk.indexOf(10, offset);
          const stop = end === -1 ? chunk.byteLength : end;
          if (size + (stop - offset) > maxLine) {
            yield malformed('the stream has a line that is too long');
            return;
          }
          if (end === -1) {
            parts.push(chunk.subarray(offset));
            size += chunk.byteLength - offset;
            break;
          }
          const raw = Buffer.concat([...parts, chunk.subarray(offset, end)]);
          parts = [];
          size = 0;
          offset = end + 1;
          const line = interpret(raw, expected);
          if (line === null) {
            yield malformed('the stream has a line that is not allowed');
            return;
          }
          if (line.type === 'fileStart') {
            if (started) {
              yield malformed('the stream starts a file twice');
              return;
            }
            started = true;
          } else if (line.type === 'fileChunk' || line.type === 'fileEnd') {
            if (!started) {
              yield malformed('the stream has file lines out of order');
              return;
            }
            if (line.type === 'fileChunk') {
              sent += line.bytes;
            } else if (line.bytes !== sent) {
              yield malformed('the file does not have the size it says');
              return;
            }
          }
          yield line;
          if (line.type === 'result' || line.type === 'fileEnd' || line.type === 'error') {
            return;
          }
        }
      }
    } catch {
      if (timeout.aborted || !signal.aborted) {
        yield { type: 'error', error: interrupted(timeout, signal) };
      }
      return;
    }
    yield malformed(size === 0 ? 'the stream ended without its final line' : 'the stream ended inside a line');
  }
  /** Opens a stream: a refusal of the service throws as for any call, a 200 with the stream is read line by line. */
  const openStream = async (path: string, input: StatsQueryInput, contentType: string | null): Promise<AsyncIterable<StatsStreamLine>> => {
    const opened = await call(path, input, 'application/x-ndjson');
    const { status } = opened.response;
    if (status !== 200) {
      throw failure(status, parse(await readAll(opened), status));
    }
    if (!(opened.response.headers.get('content-type') ?? '').toLowerCase().startsWith('application/x-ndjson')) {
      await opened.response.body?.cancel();
      throw unavailable('the stream has an unexpected content type', { status });
    }
    return linesOf(opened, contentType);
  };
  /** One plain JSON call: the answer is `{ data }` and nothing is streamed. */
  const plain = async (path: string, input: StatsQueryInput): Promise<unknown> => {
    const opened = await call(path, input, 'application/json');
    const { status } = opened.response;
    const parsed = parse(await readAll(opened), status);
    if (status !== 200) {
      throw failure(status, parsed);
    }
    if (!isObject(parsed) || !Object.hasOwn(parsed, 'data')) {
      throw unavailable('the answer has no data', { status });
    }
    return parsed['data'];
  };
  return {
    catalog: (input) => plain(STATS_CATALOG_PATH, { ...input, body: {} }),
    guides: (input) => plain(STATS_GUIDES_PATH, { ...input, body: {} }),
    queryPlain: (input) => plain(input.path, input),
    queryStream: (input) => openStream(input.path ?? statsStreamPath(input.resource ?? 'query', false), input, null),
    exportStream: (input) => openStream(input.path ?? statsStreamPath(input.resource ?? 'query', true), input, STATS_EXPORT_CONTENT_TYPES[input.format]),
    query: async (input) => (await finalLine(await openStream(input.path ?? statsStreamPath(input.resource ?? 'query', false), input, null))).data,
    exportFile: async (input) => {
      const contentType = STATS_EXPORT_CONTENT_TYPES[input.format];
      const chunks: Buffer[] = [];
      let size = 0;
      // The file is assembled from the chunks, up to a small cap: leaving the loop (a refusal, an error) cancels the call.
      for await (const line of await openStream(input.path ?? statsStreamPath(input.resource ?? 'query', true), input, contentType)) {
        if (line.type === 'error') {
          throw line.error;
        }
        if (line.type === 'fileChunk') {
          size += line.bytes;
          if (size > STATS_ASSEMBLED_FILE_MAX_BYTES) {
            logger.warn('the statistics service sent a file too large to be assembled', { maxBytes: STATS_ASSEMBLED_FILE_MAX_BYTES });
            throw new AppError('STATS_TOO_HEAVY');
          }
          chunks.push(Buffer.from(line.base64.toString('latin1'), 'base64'));
        } else if (line.type === 'fileEnd') {
          return { contentType, body: Buffer.concat(chunks), ...(line.rows === undefined ? {} : { rows: line.rows }) };
        }
      }
      throw unavailable('the client closed the connection');
    },
  };
}
