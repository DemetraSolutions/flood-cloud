import { renderCsv } from './csv.ts';
import { ExportTooLargeError } from './model.ts';
import { renderPdf } from './pdf/render.ts';
import type { ExportFormat } from './report.schema.ts';
import { reviveReport } from './serialize.ts';
import type { SerializedReport } from './serialize.ts';
import { renderXlsx } from './xlsx/writer.ts';

/** What the main thread asks a worker to write. */
export interface RenderTask {
  readonly format: ExportFormat;
  readonly report: SerializedReport;
  /** Creation date of a PDF, in milliseconds since the epoch. */
  readonly nowMs: number;
}

/** What a worker answers: the file, or that it would be too large. */
export type RenderOutcome = { readonly kind: 'file'; readonly bytes: Uint8Array } | { readonly kind: 'tooLarge' };

/**
 * Writes a report in the format asked for. This is what the worker thread runs; it is a plain function so that it is tested without a thread.
 *
 * @param task The format, the serialized report and the clock.
 * @returns The file (a copy that can be transferred), or `tooLarge`.
 * @throws Any error of a writer other than {@link ExportTooLargeError}.
 */
export function runRenderTask(task: RenderTask): RenderOutcome {
  try {
    const doc = reviveReport(task.report);
    const file = task.format === 'csv' ? renderCsv(doc) : task.format === 'xlsx' ? renderXlsx(doc) : renderPdf(doc, { now: new Date(task.nowMs) });
    return { kind: 'file', bytes: new Uint8Array(file) };
  } catch (error) {
    if (error instanceof ExportTooLargeError) {
      return { kind: 'tooLarge' };
    }
    throw error;
  }
}
