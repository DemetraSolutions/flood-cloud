import { HttpClient } from '@angular/common/http';
import { DOCUMENT } from '@angular/common';
import { inject, InjectionToken, Service } from '@angular/core';
import { EMPTY, Observable, of } from 'rxjs';
import { concatMap } from 'rxjs/operators';
import { StatsProgress, statsStream } from './stats-stream';
import { StatsExportFormat } from './stats.types';

/**
 * The export routes of the group: the generic one, the advanced report's and the comparison's
 * (under `stats/`) and the ones of the CRM (under `crm/`).
 */
export type ExportRoute =
  | 'export'
  | 'advanced-report/export'
  | 'compare/export'
  | 'crm/customers/export'
  | 'crm/overview/export'
  | 'crm/birthdays/export';

/** What a page hands to an export: the body its route reads the data with and, for the routes that take one, the layout of the file. */
export interface ExportSource {
  readonly query: object;
  readonly report?: object;
}

/** The body of an export route: the format and what the page described. */
export interface ExportBody extends ExportSource {
  readonly format: StatsExportFormat;
}

/** Prints the page in view; a token so that tests (and the browser's own dialog) stay apart. */
export const PRINT_PAGE = new InjectionToken<() => void>('PRINT_PAGE', {
  factory: () => () => window.print(),
});

/** Delay before the object URL of a saved file is released (the browser may read it after the click). */
export const REVOKE_DELAY_MS = 60_000;

/** Only these characters are allowed in the name of a downloaded file. */
const SAFE_FILE_NAME = /^[A-Za-z0-9][A-Za-z0-9._-]*$/;
const DISPOSITION_FILE_NAME = /filename\s*=\s*"?([^";]*)"?/i;

/** Extension of each format, for the name used when the server gives none (or one that is not safe). */
const EXTENSIONS: Readonly<Record<StatsExportFormat, string>> = {
  csv: 'csv',
  xlsx: 'xlsx',
  pdf: 'pdf',
};

/** Content types the server may answer with for each format (the file line of the stream is checked). */
export const EXPORT_CONTENT_TYPES: Readonly<Record<StatsExportFormat, readonly string[]>> = {
  csv: ['text/csv'],
  xlsx: ['application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'],
  pdf: ['application/pdf'],
};

/**
 * Name of the file to save: the `filename` of the `Content-Disposition` header when it only has
 * letters, digits, dots, hyphens and underscores (and does not start with a dot), `stats.<ext>`
 * otherwise. The server's name is never used as a path or with other characters.
 *
 * @param disposition Value of the `Content-Disposition` header, `null` when absent.
 * @param format The format asked for.
 */
export function exportFileName(disposition: string | null, format: StatsExportFormat): string {
  const name = disposition === null ? undefined : DISPOSITION_FILE_NAME.exec(disposition)?.[1];
  return name !== undefined && SAFE_FILE_NAME.test(name) ? name : `stats.${EXTENSIONS[format]}`;
}

/**
 * The export of the statistics (`POST /v1/groups/{groupId}/stats/export/stream`, or the export of the advanced report or of the comparison): sends the query
 * of the page and the description of the report, follows the progress of the server and saves
 * the file the stream ends with. The server recomputes the numbers; the browser only describes
 * the layout.
 */
@Service()
export class StatsExportApi {
  private readonly http = inject(HttpClient);
  private readonly document = inject(DOCUMENT);

  /**
   * Asks for the file, and saves it when it arrives. Nothing is sent until it is subscribed;
   * unsubscribing cancels the request.
   *
   * @param groupId Group the statistics are about.
   * @param request Format, query and report.
   * @param route The export route (the generic one by default).
   * @param name The name to save the file with (see `fileNameOf`), instead of the one of the server.
   * @returns The progress of the server; it completes once the file is saved.
   * @throws ApiError (through the observable) When the server refuses before or inside the stream
   *   (so `UM_REQUIRED` and the codes of the statistics arrive as usual), or the file cannot be read.
   */
  download(
    groupId: string,
    request: ExportBody,
    route: ExportRoute = 'export',
    name?: string,
  ): Observable<StatsProgress> {
    return statsStream(
      this.http,
      `/v1/groups/${encodeURIComponent(groupId)}/${route.startsWith('crm/') ? '' : 'stats/'}${route}/stream`,
      request,
      'file',
      EXPORT_CONTENT_TYPES[request.format],
    ).pipe(
      concatMap((step) => {
        if (step.type === 'progress') {
          return of({ done: step.done, total: step.total });
        }
        this.save(step.blob, name ?? exportFileName(step.disposition, request.format));
        return EMPTY;
      }),
    );
  }

  /**
   * Saves a file made on the page (a CSV of a block the server cannot export).
   *
   * @param text The content.
   * @param type Its media type.
   * @param name The name of the file.
   */
  saveText(text: string, type: string, name: string): void {
    this.save(new Blob([text], { type }), name);
  }

  /** Saves a blob through a temporary link, then releases the object URL. */
  private save(blob: Blob, name: string): void {
    const url = URL.createObjectURL(blob);
    const anchor = this.document.createElement('a');
    anchor.href = url;
    anchor.download = name;
    anchor.hidden = true;
    this.document.body.append(anchor);
    try {
      anchor.click();
    } finally {
      anchor.remove();
      // Firefox and Safari start reading the object URL after the click: release it later.
      setTimeout(() => URL.revokeObjectURL(url), REVOKE_DELAY_MS);
    }
  }
}
