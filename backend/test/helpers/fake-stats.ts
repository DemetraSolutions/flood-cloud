import { generateKeyPairSync } from 'node:crypto';
import type { KeyObject } from 'node:crypto';
import { createServer } from 'node:http';
import type { IncomingHttpHeaders } from 'node:http';
import type { AddressInfo } from 'node:net';
import { TokenRejectedError, createTokenVerifier } from '../../../stats-service/src/auth/internal-token.ts';
import type { StatsRequestContext } from '../../../stats-service/src/auth/internal-token.ts';

/** What the fake statistics service saw of one request. */
export interface SeenStatsRequest {
  readonly method: string;
  readonly target: string;
  readonly headers: IncomingHttpHeaders;
  /** The raw body, exactly as it arrived. */
  readonly rawBody: string;
  /** The context of the token, when the REAL verifier of the statistics service accepted it. */
  readonly context: StatsRequestContext | null;
  /** Why the real verifier refused the token, `null` when it accepted it. */
  readonly rejected: string | null;
}

/** What the fake answers (after it verified the token). */
export interface StatsReply {
  readonly status?: number;
  /** JSON body (default `{ data: { ok: true } }`). */
  readonly json?: unknown;
  /** A body that is not JSON, sent as is. */
  readonly text?: string;
  /** A binary body (a file), sent as is with the `contentType` given, or `application/octet-stream`. */
  readonly binary?: Uint8Array;
  /** The `Content-Type` of a `binary` body. */
  readonly contentType?: string;
  /** The data rows a `binary` file says it has, in its `fileEnd` line (the CRM exports do). */
  readonly rows?: number;
  /** Milliseconds to wait before answering. */
  readonly delayMs?: number;
  /** Answers nothing, ever (until the client leaves). */
  readonly hang?: true;
  /** Extra response headers. */
  readonly headers?: Record<string, string>;
  /**
   * An NDJSON stream (`200`, `application/x-ndjson`): each entry is written as a line (the last one only after `gate` is settled, when there is one) (an object is JSON-stringified, a string goes as is, newline added) `lineDelayMs` apart, and the response ends after the last one unless `hangAfter`.
   * `chunkSize` cuts the bytes in pieces of that size, so that a line arrives in several chunks.
   */
  readonly stream?: { readonly lines: readonly unknown[]; readonly lineDelayMs?: number; readonly hangAfter?: true; readonly chunkSize?: number; readonly noNewlineAtEnd?: true; readonly gate?: Promise<unknown> };
  /** Redirect to this location instead of answering. */
  readonly redirectTo?: string;
}

/** A statistics service that verifies the token with the REAL verifier of `stats-service` and records what it receives. */
export interface FakeStats {
  /** Base URL (an origin on an ephemeral loopback port). */
  readonly url: string;
  /** The private key as PEM (PKCS#8): a throw-away key generated for the test, never written to a file. */
  readonly privateKeyPem: string;
  readonly keyId: string;
  readonly seen: SeenStatsRequest[];
  /** How many requests were closed by the client before the fake answered. */
  readonly aborted: () => number;
  /** Sets what the next requests are answered with. */
  reply(next: StatsReply | ((request: SeenStatsRequest) => StatsReply)): void;
  close(): Promise<void>;
}

/**
 * Starts the fake statistics service on an ephemeral port with a freshly generated Ed25519 key pair.
 *
 * @param options The id of the key, the cluster ids it accepts and the clock of its verifier.
 */
export async function startFakeStats(options: { keyId?: string; clusters?: readonly string[]; now?: () => number; keys?: ReadonlyMap<string, KeyObject> } = {}): Promise<FakeStats> {
  const keyId = options.keyId ?? 'test-1';
  const { privateKey, publicKey } = generateKeyPairSync('ed25519');
  const verifier = createTokenVerifier({ keys: options.keys ?? new Map([[keyId, publicKey]]), clusters: new Set(options.clusters ?? ['cluster0']), now: options.now ?? Date.now });
  const seen: SeenStatsRequest[] = [];
  let next: StatsReply | ((request: SeenStatsRequest) => StatsReply) = {};
  let aborted = 0;
  const server = createServer((req, res) => {
    const chunks: Buffer[] = [];
    let finished = false;
    res.on('close', () => {
      if (!finished) {
        aborted += 1;
      }
    });
    req.on('data', (chunk: Buffer) => chunks.push(chunk));
    req.on('end', () => {
      const rawBody = Buffer.concat(chunks);
      let context: StatsRequestContext | null = null;
      let rejected: string | null = null;
      try {
        context = verifier.verify({ authorization: req.headers.authorization, method: req.method as string, target: req.url as string, rawBody });
      } catch (error) {
        rejected = error instanceof TokenRejectedError ? error.reason : 'other';
      }
      const request: SeenStatsRequest = { method: req.method as string, target: req.url as string, headers: req.headers, rawBody: rawBody.toString('utf8'), context, rejected };
      seen.push(request);
      const reply = rejected === null ? (typeof next === 'function' ? next(request) : next) : { status: 401, json: { error: { code: 'UNAUTHORIZED', message: 'Authentication required' } } };
      if (reply.hang === true) {
        return;
      }
      // The backend asks for every answer on the stream routes: a plain reply (`json` with a `data`, or `binary`) is what the service would stream as a progress line and the final one; an error (non-200) stays plain JSON.
      const streamed = request.target.endsWith('/stream') && reply.stream === undefined && reply.redirectTo === undefined && (reply.status ?? 200) === 200 && reply.text === undefined;
      const plain = reply.binary !== undefined || (reply.json === undefined ? true : typeof reply.json === 'object' && reply.json !== null && Object.hasOwn(reply.json, 'data'));
      const converted: StatsReply =
        streamed && plain
          ? {
              ...reply,
              stream: {
                lines: [
                  { type: 'progress', done: 0, total: 1 },
                  ...(reply.binary !== undefined
                    ? [
                        { type: 'fileStart', contentType: reply.contentType ?? 'application/octet-stream' },
                        { type: 'fileChunk', base64: Buffer.from(reply.binary).toString('base64') },
                        { type: 'fileEnd', bytes: reply.binary.byteLength, ...(reply.rows === undefined ? {} : { rows: reply.rows }) },
                      ]
                    : [{ type: 'result', data: reply.json === undefined ? { ok: true } : (reply.json as { data: unknown }).data }]),
                ],
              },
            }
          : reply;
      setTimeout(() => {
        finished = converted.stream === undefined;
        if (converted.redirectTo !== undefined) {
          res.writeHead(302, { location: converted.redirectTo });
          res.end();
          return;
        }
        if (converted.stream !== undefined) {
          const { lines, lineDelayMs = 0, hangAfter, chunkSize, noNewlineAtEnd, gate } = converted.stream;
          res.writeHead(converted.status ?? 200, { 'content-type': 'application/x-ndjson; charset=utf-8', 'x-internal-secret': 'must-never-reach-the-client', ...converted.headers });
          void (async () => {
            for (const [index, line] of lines.entries()) {
              if (lineDelayMs > 0) {
                await new Promise((resolve) => setTimeout(resolve, lineDelayMs));
              }
              const last = index === lines.length - 1;
              if (last && gate !== undefined) {
                await gate;
              }
              const bytes = Buffer.from(`${typeof line === 'string' ? line : JSON.stringify(line)}${last && noNewlineAtEnd === true ? '' : '\n'}`);
              for (let at = 0; at < bytes.length; at += chunkSize ?? bytes.length) {
                if (res.destroyed) {
                  return;
                }
                res.write(bytes.subarray(at, at + (chunkSize ?? bytes.length)));
                if (chunkSize !== undefined) {
                  await new Promise((resolve) => setTimeout(resolve, 1));
                }
              }
            }
            if (hangAfter !== true) {
              finished = true;
              res.end();
            }
          })();
          return;
        }
        const body = converted.binary ?? converted.text ?? JSON.stringify(converted.json ?? { data: { ok: true } });
        const contentType = converted.binary !== undefined ? (converted.contentType ?? 'application/octet-stream') : converted.text === undefined ? 'application/json' : 'text/plain';
        res.writeHead(converted.status ?? 200, { 'content-type': contentType, 'x-internal-secret': 'must-never-reach-the-client', ...converted.headers });
        res.end(body);
      }, reply.delayMs ?? 0);
    });
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address() as AddressInfo;
  return {
    url: `http://127.0.0.1:${String(port)}`,
    privateKeyPem: privateKey.export({ type: 'pkcs8', format: 'pem' }).toString(),
    keyId,
    seen,
    aborted: () => aborted,
    reply: (value) => {
      next = value;
    },
    close: () =>
      new Promise<void>((resolve) => {
        server.closeAllConnections();
        server.close(() => resolve());
      }),
  };
}
