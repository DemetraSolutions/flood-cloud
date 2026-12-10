import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import type { Response } from 'express';
import { AppError } from './errors.ts';

/** `ERR_STREAM_PREMATURE_CLOSE`: the client went away while the file was being written. */
function isClientGone(error: unknown): boolean {
  return (error as { code?: unknown } | null)?.code === 'ERR_STREAM_PREMATURE_CLOSE';
}

/** Runs a piece of work for the authenticated user of a response unless the same user has one running already. */
export type OnePerUser = (res: Response, work: () => Promise<void>) => Promise<void>;

/**
 * Builds the gate of the exports of a controller: at most one runs at a time for a user (in this process, with a memory of its own for each gate), and the place is freed when the work ends or fails.
 *
 * @returns The gate: it runs `work` for the user of `res.locals.auth`, or throws `429 RATE_LIMITED` when that user has one running.
 */
export function createOnePerUser(): OnePerUser {
  const running = new Set<string>();
  return async (res, work) => {
    const user = res.locals.auth!.userId.toHexString();
    if (running.has(user)) {
      throw new AppError('RATE_LIMITED');
    }
    running.add(user);
    try {
      await work();
    } finally {
      running.delete(user);
    }
  };
}

/**
 * Streams a file as the body of a response: `200` with the headers of a download that is never stored, then the chunks as they are made, through `pipeline` (it honours the backpressure of the connection and stops reading the source when
 * the client goes away). A client that leaves while the file is being written is not an error; anything else (the time limit included) is thrown, to the central error handler.
 *
 * @param res The response, with nothing sent yet.
 * @param file The content type and the name of the file (a name the server made: it is written in the header as it is).
 * @param chunks The content, in order.
 * @param timeoutMs Longest the whole download may take.
 * @throws The failure of the source or of the connection, and the `AbortError` of the time limit.
 */
export async function sendAttachment(res: Response, file: { readonly contentType: string; readonly fileName: string }, chunks: Iterable<unknown> | AsyncIterable<unknown>, timeoutMs: number): Promise<void> {
  res.status(200);
  res.setHeader('Content-Type', file.contentType);
  res.setHeader('Content-Disposition', `attachment; filename="${file.fileName}"`);
  res.setHeader('Cache-Control', 'no-store');
  try {
    await pipeline(Readable.from(chunks), res, { signal: AbortSignal.timeout(timeoutMs) });
  } catch (error) {
    if (!isClientGone(error)) {
      throw error;
    }
  }
}

/** The content type of the CSV exports. */
export const CSV_CONTENT_TYPE = 'text/csv; charset=utf-8';
