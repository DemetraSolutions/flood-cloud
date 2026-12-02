import { request } from 'node:http';
import { createTokenVerifier } from '../../src/auth/internal-token.ts';
import { ClusterUnavailableError } from '../../src/db/clusters.ts';
import { HttpError } from '../../src/http/errors.ts';
import { FileResult, StreamResult, createRouter } from '../../src/http/router.ts';
import type { Handler, Route } from '../../src/http/router.ts';
import { createStatsServer } from '../../src/http/server.ts';
import type { StatsServer, StatsServerOptions } from '../../src/http/server.ts';
import { createLogger } from '../../src/logger.ts';
import { QueryMerge, createBudget, ProcessBudget } from '../../src/semantic/merge.ts';
import { TEST_KEYS } from './env.ts';
import { signToken } from './keys.ts';
import type { TokenParts } from './keys.ts';

/** Gate a test opens to release handlers waiting on it. */
export interface Gate {
  readonly promise: Promise<void>;
  open(): void;
}

/** Creates a gate. */
export function createGate(): Gate {
  let open!: () => void;
  const promise = new Promise<void>((resolve) => {
    open = resolve;
  });
  return { promise, open };
}

/** A running test server and what its handlers observed. */
export interface Harness {
  readonly base: string;
  readonly port: number;
  readonly server: StatsServer;
  readonly lines: Array<Record<string, unknown>>;
  readonly clock: { now: number };
  readonly gate: Gate;
  readonly started: Gate;
  readonly aborted: { value: boolean };
  readonly pings: { count: number; fail: boolean };
  /** What a stream returned after the answer was gone saw when the server ran it. */
  readonly late: { ran: boolean; aborted: boolean };
}

/** Builds and starts a server with the test routes on an ephemeral port. */
export async function startHarness(overrides: Partial<StatsServerOptions> & { maxJtis?: number } = {}): Promise<Harness> {
  const lines: Array<Record<string, unknown>> = [];
  const clock = { now: Date.now() };
  const gate = createGate();
  const started = createGate();
  const aborted = { value: false };
  const pings = { count: 0, fail: false };
  const late = { ran: false, aborted: false };
  const handlers: Record<string, Handler> = {
    '/internal/v1/echo': async ({ context, body }) => ({ context, body }),
    '/internal/v1/boom': async () => {
      throw new Error('SECRET driver detail mongodb://user:pw@host');
    },
    '/internal/v1/http': async () => {
      throw new HttpError(422, 'VALIDATION_FAILED', 'Invalid filter');
    },
    '/internal/v1/headers': async () => {
      throw new HttpError(503, 'BUSY', 'The service is busy, retry shortly', undefined, { 'Retry-After': '1' });
    },
    '/internal/v1/details': async () => {
      throw new HttpError(422, 'VALIDATION_ERROR', 'Invalid body', [{ field: 'queries.0.id', issue: 'format' }]);
    },
    '/internal/v1/cluster': async () => {
      throw new ClusterUnavailableError('eu');
    },
    '/internal/v1/file': async () => new FileResult('text/csv; charset=utf-8', Buffer.from('a;b\r\n1;2\r\n')),
    '/internal/v1/gate-file': async () => {
      started.open();
      await gate.promise;
      return new FileResult('application/pdf', Buffer.from('%PDF-'));
    },
    '/internal/v1/gate': async () => {
      started.open();
      await gate.promise;
      return 'done';
    },
    '/internal/v1/watch': async ({ signal }) => {
      started.open();
      await new Promise<void>((resolve) => signal.addEventListener('abort', () => resolve(), { once: true }));
      aborted.value = true;
      return 'aborted';
    },
    '/internal/v1/stream': async () =>
      new StreamResult(async (emit) => {
        emit({ type: 'progress', done: 0, total: 2 });
        started.open();
        await gate.promise;
        emit({ type: 'progress', done: 2, total: 2 });
        emit({ type: 'result', data: { ok: true } });
      }),
    '/internal/v1/gate-stream': async () => {
      started.open();
      await gate.promise;
      return new StreamResult(async (emit) => emit({ type: 'result', data: 'after the gate' }));
    },
    '/internal/v1/request-id': async ({ requestId }) => requestId,
    '/internal/v1/late-stream': async () => {
      started.open();
      await gate.promise;
      return new StreamResult(async (emit, signal) => {
        late.ran = true;
        late.aborted = signal.aborted;
        // what it writes goes nowhere, what it throws is of no interest
        emit({ type: 'progress', done: 0, total: 0 });
        throw new Error('stopped');
      });
    },
    '/internal/v1/stream-merge': async () =>
      new StreamResult(async (emit) => {
        emit({ type: 'progress', done: 0, total: 1 });
        const merge = new QueryMerge({ id: 'q', measures: ['revenue'], dimensions: ['place'], limit: 5 }, createBudget(1_000_000, new ProcessBudget(100_000_000)));
        await merge.add(Array.from({ length: 60_000 }, (_, index) => ({ _id: { place: `p${String(index)}` }, a_revenue: index })));
        const branch = await merge.finish();
        emit({ type: 'result', data: branch?.totals });
      }),
    '/internal/v1/stream-silent': async () =>
      new StreamResult(async (emit) => {
        started.open();
        await gate.promise;
        emit({ type: 'result', data: 'late' });
      }),
    '/internal/v1/stream-progress-silent': async () =>
      new StreamResult(async (emit) => {
        emit({ type: 'progress', done: 1, total: 3 });
        started.open();
        await gate.promise;
        emit({ type: 'result', data: 'late' });
      }),
    '/internal/v1/stream-http': async () =>
      new StreamResult(async (emit) => {
        emit({ type: 'progress', done: 0, total: 1 });
        throw new HttpError(503, 'STATS_TOO_HEAVY', 'The request is too heavy');
      }),
    '/internal/v1/stream-details': async () =>
      new StreamResult(async () => {
        throw new HttpError(422, 'VALIDATION_ERROR', 'Invalid body', [{ field: 'queries.0.id', issue: 'format' }]);
      }),
    '/internal/v1/stream-cluster': async () =>
      new StreamResult(async () => {
        throw new ClusterUnavailableError('eu');
      }),
    '/internal/v1/stream-boom': async () =>
      new StreamResult(async () => {
        throw new Error('SECRET driver detail mongodb://user:pw@host');
      }),
    '/internal/v1/stream-early': async () => {
      throw new HttpError(404, 'PLACE_NOT_FOUND', 'Place not found');
    },
    '/internal/v1/stream-hang': async () =>
      new StreamResult(async (emit) => {
        emit({ type: 'progress', done: 0, total: 9 });
        started.open();
        return new Promise<never>(() => undefined);
      }),
    '/internal/v1/stream-watch': async () =>
      new StreamResult(async (emit, signal) => {
        emit({ type: 'progress', done: 0, total: 9 });
        started.open();
        await new Promise<void>((resolve) => signal.addEventListener('abort', () => resolve(), { once: true }));
        aborted.value = true;
      }),
    '/internal/v1/hang': async () => {
      started.open();
      return new Promise<never>(() => undefined);
    },
  };
  const routes: Route[] = Object.entries(handlers).map(([path, handler]) => ({ method: 'POST', path, handler }));
  const server = createStatsServer({
    router: createRouter(routes),
    verifier: createTokenVerifier({
      keys: new Map([['k1', TEST_KEYS.publicKey]]),
      clusters: new Set(['cluster0', 'eu']),
      now: () => clock.now,
      ...(overrides.maxJtis === undefined ? {} : { maxJtis: overrides.maxJtis }),
    }),
    logger: createLogger({ level: 'debug', write: (line) => lines.push(JSON.parse(line) as Record<string, unknown>), now: () => clock.now }),
    pingCommon: async () => {
      pings.count += 1;
      if (pings.fail) {
        throw new Error('down');
      }
    },
    bodyLimitBytes: 1024,
    maxConcurrentRequests: 8,
    requestTimeoutMs: 60_000,
    now: () => clock.now,
    ...overrides,
  });
  const port = await server.listen(0, '127.0.0.1');
  return { base: `http://127.0.0.1:${port}`, port, server, lines, clock, gate, started, aborted, pings, late };
}

/** Result of {@link call}. */
export interface CallResult {
  readonly status: number;
  readonly headers: Headers;
  readonly json: unknown;
}

/** Sends a request with `fetch`; by default a correctly signed `POST` with an empty JSON object. */
export async function call(
  harness: Pick<Harness, 'base' | 'clock'>,
  path: string,
  options: { method?: string; body?: string; headers?: Record<string, string>; token?: TokenParts | false; contentType?: string | null } = {},
): Promise<CallResult> {
  const method = options.method ?? 'POST';
  const body = options.body ?? '{}';
  const headers: Record<string, string> = { ...options.headers };
  if (options.contentType !== null) {
    headers['Content-Type'] = options.contentType ?? 'application/json';
  }
  if (options.token !== false) {
    const signed = signToken(TEST_KEYS, { nowSeconds: Math.floor(harness.clock.now / 1000), method, target: path, body, ...options.token });
    headers['Authorization'] = `Bearer ${signed.token}`;
  }
  const response = await fetch(`${harness.base}${path}`, { method, headers, ...(method === 'GET' ? {} : { body }) });
  const text = await response.text();
  return { status: response.status, headers: response.headers, json: text === '' ? null : JSON.parse(text) };
}

/** Result of {@link callBytes}. */
export interface BytesResult {
  readonly status: number;
  readonly headers: Headers;
  readonly body: Buffer;
}

/** Sends a signed `POST` like {@link call} but keeps the answer as bytes (for files). */
export async function callBytes(harness: Pick<Harness, 'base' | 'clock'>, path: string, options: { body?: string; token?: TokenParts } = {}): Promise<BytesResult> {
  const body = options.body ?? '{}';
  const signed = signToken(TEST_KEYS, { nowSeconds: Math.floor(harness.clock.now / 1000), method: 'POST', target: path, body, ...options.token });
  const response = await fetch(`${harness.base}${path}`, { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${signed.token}` }, body });
  return { status: response.status, headers: response.headers, body: Buffer.from(await response.arrayBuffer()) };
}

/** Opens a raw POST with `node:http`, for chunked bodies and client aborts. */
export function rawRequest(port: number, path: string, headers: Record<string, string>): ReturnType<typeof request> {
  return request({ host: '127.0.0.1', port, path, method: 'POST', headers });
}

/** Opens a signed `POST` and gives the response with its body still open, for streams. */
export async function openStream(harness: Pick<Harness, 'base' | 'clock'>, path: string, signal?: AbortSignal): Promise<Response> {
  const body = '{}';
  const signed = signToken(TEST_KEYS, { nowSeconds: Math.floor(harness.clock.now / 1000), method: 'POST', target: path, body });
  return fetch(`${harness.base}${path}`, { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${signed.token}` }, body, ...(signal === undefined ? {} : { signal }) });
}

/** Reads the lines of an NDJSON answer one by one as they arrive. */
export async function* lines(response: Response): AsyncGenerator<Record<string, unknown>> {
  const decoder = new TextDecoder();
  let pending = '';
  for await (const chunk of response.body as unknown as AsyncIterable<Uint8Array>) {
    pending += decoder.decode(chunk, { stream: true });
    let end = pending.indexOf('\n');
    while (end !== -1) {
      yield JSON.parse(pending.slice(0, end)) as Record<string, unknown>;
      pending = pending.slice(end + 1);
      end = pending.indexOf('\n');
    }
  }
  if (pending !== '') {
    throw new Error('The stream ended in the middle of a line');
  }
}

/** All the lines of an NDJSON answer. */
export async function allLines(response: Response): Promise<Array<Record<string, unknown>>> {
  const all: Array<Record<string, unknown>> = [];
  for await (const line of lines(response)) {
    all.push(line);
  }
  return all;
}

/** Like {@link openStream} with a body and the parts of the token a test sets (for the real routes). */
export async function postStream(harness: Pick<Harness, 'base' | 'clock'>, path: string, body: string, token: TokenParts = {}, signal?: AbortSignal): Promise<Response> {
  const signed = signToken(TEST_KEYS, { nowSeconds: Math.floor(harness.clock.now / 1000), method: 'POST', target: path, body, ...token });
  return fetch(`${harness.base}${path}`, { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${signed.token}` }, body, ...(signal === undefined ? {} : { signal }) });
}

/** A file received as `fileStart`, `fileChunk` lines and `fileEnd`, reassembled. */
export interface ReceivedFile {
  readonly contentType: string;
  readonly bytes: Buffer;
  /** How many chunk lines carried it. */
  readonly chunks: number;
  /** The largest chunk, in raw bytes. */
  readonly largest: number;
  /** The lines that are not part of the file (the progress). */
  readonly others: Array<Record<string, unknown>>;
}

/**
 * Reassembles the file of a stream: the lines must be, in order, optional progress lines, one `fileStart`, `fileChunk` lines (progress may interleave) and one last `fileEnd`
 * whose `bytes` is the total of the chunks.
 */
export function receiveFile(all: ReadonlyArray<Record<string, unknown>>): ReceivedFile {
  const others = all.filter((line) => !String(line['type']).startsWith('file'));
  const fileLines = all.filter((line) => String(line['type']).startsWith('file'));
  const [start, ...rest] = fileLines;
  const end = rest.pop();
  if (start?.['type'] !== 'fileStart' || end?.['type'] !== 'fileEnd' || !rest.every((line) => line['type'] === 'fileChunk') || all.at(-1) !== end) {
    throw new Error('not a file stream');
  }
  const parts = rest.map((line) => Buffer.from(line['base64'] as string, 'base64'));
  const bytes = Buffer.concat(parts);
  if (bytes.length !== end['bytes']) {
    throw new Error('the total of the end line is not the size of the chunks');
  }
  return { contentType: start['contentType'] as string, bytes, chunks: parts.length, largest: Math.max(0, ...parts.map((part) => part.length)), others };
}
