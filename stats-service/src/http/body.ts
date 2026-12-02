import type { Readable } from 'node:stream';
import { HttpError } from './errors.ts';

/**
 * Reads a whole request body, counting the bytes as they arrive and giving up as soon as the limit is passed
 * (the rest of the stream is drained and discarded, never buffered).
 *
 * @param req The incoming request (any readable stream).
 * @param limit Largest accepted body in bytes.
 * @returns The raw body.
 * @throws {HttpError} `413 PAYLOAD_TOO_LARGE` when the body passes the limit.
 * @throws {Error} If the stream errors or closes before the body is complete.
 */
export function readBody(req: Readable, limit: number): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    let total = 0;
    let settled = false;
    const settle = (finish: () => void): void => {
      if (!settled) {
        settled = true;
        req.off('data', onData);
        finish();
      }
    };
    const onData = (chunk: Buffer): void => {
      total += chunk.length;
      if (total > limit) {
        settle(() => reject(new HttpError(413, 'PAYLOAD_TOO_LARGE', 'The request body is too large')));
        req.resume();
        return;
      }
      chunks.push(chunk);
    };
    req.on('data', onData);
    req.on('end', () => settle(() => resolve(Buffer.concat(chunks))));
    // Never removed: a late error of a drained request must not become an uncaught exception.
    req.on('error', (error) => settle(() => reject(error)));
    req.on('close', () => settle(() => reject(new Error('The client closed the connection before the body was complete'))));
  });
}
