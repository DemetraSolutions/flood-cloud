import { HttpClient } from '@angular/common/http';
import { inject, Service } from '@angular/core';
import { ExportFormat, getFile } from '../../shared/ui/export-menu/export-file';
import { Download } from '../documents/documents-api';

/** The rooms log of a group (`/v1/groups/{groupId}/rooms-log`), read only. */
@Service()
export class RoomsLogApi {
  private readonly http = inject(HttpClient);

  /**
   * Base path of the log of a group.
   *
   * @param groupId The group.
   */
  baseUrl(groupId: string): string {
    return `/v1/groups/${encodeURIComponent(groupId)}/rooms-log`;
  }

  /**
   * Downloads the file of the log with the given filters (`GET …/rooms-log/export` for the CSV,
   * `…/rooms-log/export.xlsx` for the same table as a workbook; no limit, no cursor).
   *
   * @param groupId The group.
   * @param filters The filters of the list: the period and, when chosen, company, place, room,
   * table, operator and event.
   * @param format `csv` or `xlsx`.
   * @returns The file and the name the server proposes.
   * @throws ApiError `403`, `404`, `422` for a period the server refuses, `429` when the export
   * limit is over (`Retry-After`), `503` when the server could not finish in time.
   */
  file(groupId: string, filters: Readonly<Record<string, string>>, format: ExportFormat): Promise<Download> {
    return getFile(this.http, `${this.baseUrl(groupId)}/export${format === 'xlsx' ? '.xlsx' : ''}`, filters);
  }
}
