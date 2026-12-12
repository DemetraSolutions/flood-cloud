import { HttpClient } from '@angular/common/http';
import { inject, Service } from '@angular/core';
import { firstValueFrom } from 'rxjs';
import { ApiPage } from '../../core/api/api.types';
import { ExportFormat, getFile } from '../../shared/ui/export-menu/export-file';
import { Download } from '../documents/documents-api';
import { MovementDetail } from './warehouse.types';

/** The reports that can be exported to CSV or XLSX, by the path of their route under `warehouse`. */
export type ReportPath = 'stock' | 'stock-at-date' | 'movements/lines';

/**
 * The reports of the warehouse that are not an `httpResource` of a page: the CSV exports and the movements with their lines
 * (read page by page, the pages piling up on the printout). The errors are not interpreted here: the page does.
 */
@Service()
export class StockApi {
  private readonly http = inject(HttpClient);

  /**
   * Path of a report of a group.
   *
   * @param groupId The group.
   * @param path Which report.
   */
  url(groupId: string, path: ReportPath | 'stock/summary'): string {
    return `/v1/groups/${encodeURIComponent(groupId)}/warehouse/${path}`;
  }

  /**
   * One page of the movements with their lines (`GET …/warehouse/movements/lines`).
   *
   * @param groupId The group.
   * @param query The filters, the period and the paging.
   * @throws ApiError `422` (`details` per field), `403`, `429`.
   */
  lines(groupId: string, query: Readonly<Record<string, string>>): Promise<ApiPage<MovementDetail>> {
    return firstValueFrom(this.http.get<ApiPage<MovementDetail>>(this.url(groupId, 'movements/lines'), { params: query }));
  }

  /**
   * A report as a file (`GET …/{path}.csv` or `…/{path}.xlsx`, the same table), with the filters of the page and never the page or the cursor.
   *
   * @param groupId The group.
   * @param path Which report.
   * @param query The filters.
   * @param format `csv` or `xlsx`.
   * @throws ApiError `413` (too many rows), `429` (one export at a time), `422`.
   */
  file(groupId: string, path: ReportPath, query: Readonly<Record<string, string>>, format: ExportFormat): Promise<Download> {
    return getFile(this.http, `${this.url(groupId, path)}.${format}`, query);
  }
}
