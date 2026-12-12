import { HttpClient } from '@angular/common/http';
import { inject, Service } from '@angular/core';
import { firstValueFrom } from 'rxjs';
import { ExportFormat, getFile } from '../../shared/ui/export-menu/export-file';
import { Download } from '../documents/documents-api';
import { StatementSection } from './activations.types';

/**
 * The CSV and XLSX exports of a statement and the writes of the activations (`/v1/activations/...`, the
 * writes for platform administrators). The reads of the summary and of the statements use
 * `httpResource` in the pages.
 */
@Service()
export class ActivationsApi {
  private readonly http = inject(HttpClient);

  /**
   * Downloads the file of the lines of one dealer for an invoice month and section.
   *
   * @param dealer Dealer id, or `none` for the groups without a dealer.
   * @param month Invoice month (`YYYY-MM`).
   * @param section The section to export.
   * @param format `csv` or `xlsx` (the same table).
   * @returns The file and the name the server proposes.
   * @throws ApiError When the request fails (`409` too many lines, `429` too many requests…).
   */
  statementFile(dealer: string, month: string, section: StatementSection, format: ExportFormat): Promise<Download> {
    return getFile(this.http, `/v1/activations/statements/${encodeURIComponent(dealer)}.${format}`, { month, section });
  }

  /**
   * Downloads the file of the detail of the activations of a period.
   *
   * @param filters `from`, `to` and, when set, `dealerId` (no limit, no cursor).
   * @param format `csv` or `xlsx` (the same table).
   * @returns The file and the name the server proposes.
   * @throws ApiError When the request fails (`409` too many lines, `429` too many requests…).
   */
  linesFile(filters: Readonly<Record<string, string>>, format: ExportFormat): Promise<Download> {
    return getFile(this.http, `/v1/activations/lines.${format}`, filters);
  }

  /** Freezes the renewal base of a year. */
  async freezeBase(year: number): Promise<void> {
    await firstValueFrom(this.http.put<unknown>(this.baseUrl(year), null));
  }

  /** Unfreezes the renewal base of a year (`409` while a month of the year is closed). */
  async unfreezeBase(year: number): Promise<void> {
    await firstValueFrom(this.http.delete<unknown>(this.baseUrl(year)));
  }

  /** Closes an invoice month for every dealer. */
  async closeMonth(month: string): Promise<void> {
    await firstValueFrom(this.http.put<unknown>(this.closureUrl(month), null));
  }

  /** Reopens a closed invoice month. */
  async reopenMonth(month: string): Promise<void> {
    await firstValueFrom(this.http.delete<unknown>(this.closureUrl(month)));
  }

  private baseUrl(year: number): string {
    return `/v1/activations/renewal-bases/${year}`;
  }

  private closureUrl(month: string): string {
    return `/v1/activations/closures/${month}`;
  }
}
