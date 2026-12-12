import { HttpClient } from '@angular/common/http';
import { inject, Service } from '@angular/core';
import { ExportFormat, getFile } from '../../shared/ui/export-menu/export-file';
import { Download } from '../documents/documents-api';

/** The export of the diagnostic table (`GET /v1/diagnostics/devices.csv` and `.xlsx`). */
@Service()
export class DiagnosticsApi {
  private readonly http = inject(HttpClient);

  /**
   * Downloads the file of the devices with the given filters (no limit, no cursor).
   *
   * @param filters Filters of the table (`groupId`, `companyId`, `placeId`, `type`, `q`).
   * @param format `csv` or `xlsx` (`devices.csv` or `devices.xlsx`, the same table).
   * @returns The file and the name the server proposes.
   * @throws ApiError When the request fails (`413` too many rows, `429` too many requests…).
   */
  file(filters: Readonly<Record<string, string>>, format: ExportFormat): Promise<Download> {
    return getFile(this.http, `/v1/diagnostics/devices.${format}`, filters);
  }
}

/** Delay before the temporary address of a download is released: one turn of the event loop after the click. */
const REVOKE_DELAY_MS = 0;

/**
 * Offers a file to the browser as a download and releases the temporary address afterwards.
 *
 * @param blob Content of the file.
 * @param filename Name proposed to the user.
 */
export function saveFile(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  try {
    const link = document.createElement('a');
    link.href = url;
    link.download = filename;
    link.click();
  } finally {
    // Some browsers cancel the download when the address is released in the same turn as the click.
    setTimeout(() => URL.revokeObjectURL(url), REVOKE_DELAY_MS);
  }
}
