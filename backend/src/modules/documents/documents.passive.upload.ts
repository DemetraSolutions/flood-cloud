import multer from 'multer';
import type { Request, RequestHandler } from 'express';
import { AppError } from '../../shared/http/errors.ts';
import { idempotencyKeyOf } from '../../shared/http/idempotency.ts';
import { createGate } from '../media/gate.ts';
import type { Gate } from '../media/gate.ts';
import { sha256Of } from './documents.passive.file.ts';
import { PASSIVE_DATA_BYTES, PASSIVE_DATA_FIELD, PASSIVE_FILE_FIELD, PASSIVE_MAX_BYTES } from './documents.passive.schemas.ts';

/**
 * The upload of a passive invoice (`doc/Tasks.md` step DOC6): a `multipart/form-data` request with exactly one file in the field `file` (up to 5 MB, held in memory, never written to disk) and, for the creation, one text field `data` with the choices as JSON (up to 64 KB). Anything
 * else (another field, a second file, a file in another field, too many parts) is refused before the file is read by the parsers.
 *
 * @module
 */

/** The gate of the process: a file holds up to 5 MB in memory and the CPU while it is read, so two run at a time and four wait. */
const processGate = createGate(2, 4);

/** What a multer error becomes: `413` for a file or a field that is too large, `422` for a field or a part that must not be there, `400` for a body that is not valid multipart. */
function mapUploadError(error: unknown): AppError {
  if (!(error instanceof multer.MulterError)) {
    return new AppError('BAD_REQUEST');
  }
  if (error.code === 'LIMIT_FILE_SIZE' || error.code === 'LIMIT_FIELD_VALUE') {
    return new AppError('PAYLOAD_TOO_LARGE');
  }
  return new AppError('VALIDATION_ERROR', { details: [{ field: error.code === 'LIMIT_UNEXPECTED_FILE' ? PASSIVE_FILE_FIELD : '(body)', issue: 'unknown' }] });
}

/** The options of {@link passiveUpload}. */
export interface PassiveUploadOptions {
  /** The creation takes the field `data` besides the file and requires the `Idempotency-Key`; the preview takes the file only. */
  readonly withData: boolean;
  /** The gate; the one of the process by default. */
  readonly gate?: Gate;
}

/**
 * The body handler of the routes of the upload (the route's `multipart`): the request is `multipart/form-data` (`415` otherwise) with the file in the field `file`; for the creation the `Idempotency-Key` is checked first (`422`), before a byte of the body is read. The request holds a
 * slot of the gate (`503` with `Retry-After` when the queue is full) from before the body is read until the response is over.
 *
 * @param options The shape of the request.
 * @returns The handler; on success `req.file` is the file (or `undefined` when the request had none: {@link acceptPassive} refuses it).
 */
export function passiveUpload(options: PassiveUploadOptions): RequestHandler {
  const gate = options.gate ?? processGate;
  const parser = multer({
    storage: multer.memoryStorage(),
    defParamCharset: 'utf8',
    limits: { fileSize: PASSIVE_MAX_BYTES, files: 1, fields: options.withData ? 1 : 0, fieldSize: PASSIVE_DATA_BYTES, parts: options.withData ? 2 : 1, headerPairs: 20, fieldNameSize: 100 },
  }).single(PASSIVE_FILE_FIELD);
  return async (req, res, next) => {
    if (options.withData) {
      idempotencyKeyOf(req);
    }
    if (req.is('multipart/form-data') !== 'multipart/form-data') {
      throw new AppError('UNSUPPORTED_MEDIA_TYPE');
    }
    const release = await gate.enter();
    if (res.closed) {
      // The client went away while it waited: nothing to read, nothing to answer.
      release();
      return;
    }
    res.once('close', release);
    parser(req, res, (error?: unknown) => next(error === undefined ? undefined : mapUploadError(error)));
  };
}

/** The field of the form a problem is about, as the client names it. */
const invalid = (field: string, issue: string): AppError => new AppError('VALIDATION_ERROR', { details: [{ field, issue }] });

/**
 * Checks what the upload read and gives the request the body the next steps use: a missing file is `422` (`file`/`required`); for the creation the field `data` must be present, be the only text field and hold a JSON object (`data`/`required`, `unknown` for another field, `format` for
 * text that is not JSON), and the body is `{ data, fileSha256 }`, so the same key with the same file and data replays the answer and with anything else is a conflict. For the preview the body is `{}`.
 *
 * @param withData Whether the request is a creation.
 * @returns The middleware, to run after {@link passiveUpload}.
 */
export function acceptPassive(withData: boolean): RequestHandler {
  return (req: Request, _res, next) => {
    const file = req.file;
    if (file === undefined) {
      throw invalid(PASSIVE_FILE_FIELD, 'required');
    }
    if (!withData) {
      req.body = {};
      next();
      return;
    }
    const fields = (req.body ?? {}) as Record<string, unknown>;
    const stray = Object.keys(fields).find((name) => name !== PASSIVE_DATA_FIELD);
    if (stray !== undefined) {
      throw invalid(stray.slice(0, 100), 'unknown');
    }
    const raw = fields[PASSIVE_DATA_FIELD];
    if (typeof raw !== 'string') {
      throw invalid(PASSIVE_DATA_FIELD, 'required');
    }
    let data: unknown;
    try {
      data = JSON.parse(raw);
    } catch {
      throw invalid(PASSIVE_DATA_FIELD, 'format');
    }
    req.body = { data, fileSha256: sha256Of(file.buffer) };
    next();
  };
}
