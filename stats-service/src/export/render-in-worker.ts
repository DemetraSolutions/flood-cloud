import { Worker } from 'node:worker_threads';
import type { ResourceLimits } from 'node:worker_threads';
import { HttpError } from '../http/errors.ts';
import { ExportTooLargeError } from './model.ts';
import type { ReportDocument } from './model.ts';
import type { RenderOutcome } from './render-task.ts';
import type { ExportFormat } from './report.schema.ts';
import { serializeReport } from './serialize.ts';

/** The limits of the worker thread of an export: it cannot take the process down with a heap too large for its memory. */
export const WORKER_LIMITS: ResourceLimits = { maxOldGenerationSizeMb: 192, maxYoungGenerationSizeMb: 32, stackSizeMb: 4 };

/** The entry of the worker, a TypeScript file run by Node's type stripping. */
export const WORKER_URL = new URL('./render-worker.ts', import.meta.url);

/** Tests replace the entry and the limits. */
export interface WorkerOptions {
  readonly url?: URL;
  readonly limits?: ResourceLimits;
}

const TOO_HEAVY = 'The request is too heavy: reduce the period or the number of places';

/**
 * Writes a report in a worker thread with its own memory limits: one thread per export, ended as soon as the file is ready, the request
 * is aborted (the client left or the request timed out) or the thread fails.
 *
 * @param format The file format.
 * @param doc The report (it is sent as plain data and its formatters are rebuilt in the thread).
 * @param nowMs The clock, for the creation date of a PDF.
 * @param signal Aborts the writing: the thread is terminated.
 * @param options The entry and the limits (tests only).
 * @returns The file.
 * @throws {ExportTooLargeError} When the writer says the file would be too large.
 * @throws {HttpError} `503 STATS_TOO_HEAVY` when the thread passes its heap limit.
 * @throws {Error} Any other failure of the thread, or the reason of the signal when it aborts.
 */
export async function renderInWorker(format: ExportFormat, doc: ReportDocument, nowMs: number, signal: AbortSignal, options: WorkerOptions = {}): Promise<Buffer> {
  signal.throwIfAborted();
  return new Promise<Buffer>((resolve, reject) => {
    // The thread gets no environment: nothing it runs needs a secret.
    const worker = new Worker(options.url ?? WORKER_URL, { resourceLimits: options.limits ?? WORKER_LIMITS, env: {}, name: 'export' });
    let settled = false;
    const finish = (settle: () => void): void => {
      if (!settled) {
        settled = true;
        signal.removeEventListener('abort', onAbort);
        // The outcome is already known: whatever the thread still does is of no interest.
        void worker.terminate();
        settle();
      }
    };
    const onAbort = (): void => finish(() => reject(signal.reason));
    signal.addEventListener('abort', onAbort, { once: true });
    worker.once('message', (outcome: RenderOutcome) =>
      finish(() => (outcome.kind === 'file' ? resolve(Buffer.from(outcome.bytes)) : reject(new ExportTooLargeError()))),
    );
    worker.once('error', (error: Error & { code?: string }) =>
      finish(() => reject(error.code === 'ERR_WORKER_OUT_OF_MEMORY' ? new HttpError(503, 'STATS_TOO_HEAVY', TOO_HEAVY) : error)),
    );
    worker.once('exit', () => finish(() => reject(new Error('The export worker ended without a file'))));
    worker.postMessage({ format, report: serializeReport(doc), nowMs });
  });
}
