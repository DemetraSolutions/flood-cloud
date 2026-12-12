import { HttpClient } from '@angular/common/http';
import { inject, Service } from '@angular/core';
import { ExportFormat, getFile } from '../../shared/ui/export-menu/export-file';
import { Download } from '../documents/documents-api';

/** The export of the error documents (`GET /v1/error-documents.csv` and `.xlsx`). */
@Service()
export class ErrorDocumentsApi {
  private readonly http = inject(HttpClient);

  /**
   * Downloads the file of the documents in error with the given filters (no limit, no cursor).
   *
   * @param filters Filters of the table (`groupId`, `dealerId`, `documentType`, `errorCode`).
   * @param format `csv` or `xlsx` (`error-documents.csv` or `error-documents.xlsx`, the same table).
   * @returns The file and the name the server proposes.
   * @throws ApiError When the request fails (`413` too many rows, `429` too many requests…).
   */
  file(filters: Readonly<Record<string, string>>, format: ExportFormat): Promise<Download> {
    return getFile(this.http, `/v1/error-documents.${format}`, filters);
  }
}
