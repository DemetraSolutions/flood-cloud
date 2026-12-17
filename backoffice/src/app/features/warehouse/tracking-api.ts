import { HttpClient } from '@angular/common/http';
import { inject, Service } from '@angular/core';
import { firstValueFrom } from 'rxjs';
import { ApiData } from '../../core/api/api.types';
import { ExportFormat, getFile } from '../../shared/ui/export-menu/export-file';
import { Download } from '../documents/documents-api';
import { isLotTracking, isTracking, ProductLot, ProductTrackingInfo } from './tracking.types';

/** The lot and serial reports of the warehouse, by the path of their route under `warehouse`. */
export type LotReportPath = 'lots/stock' | 'lots/expiring' | 'serials' | 'traceability';

/**
 * What the forms and the reports of the warehouse need for the lots and the serial numbers (D-42): how a product is tracked
 * and its lots, and the files of the four reports. The errors are not interpreted here: the page does.
 */
@Service()
export class TrackingApi {
  private readonly http = inject(HttpClient);

  /**
   * Path of a lot report of a group.
   *
   * @param groupId The group.
   * @param path Which report.
   */
  url(groupId: string, path: LotReportPath): string {
    return `/v1/groups/${encodeURIComponent(groupId)}/warehouse/${path}`;
  }

  /**
   * How a product is tracked and, when it has lots, the lots (`GET …/products/{id}` and `GET …/products/{id}/lots`). Needs
   * `products:read`; the stock of each lot is there only for who holds `warehouse:read`.
   *
   * @param groupId The group.
   * @param productId The product.
   * @throws ApiError `403`, `404`.
   */
  async product(groupId: string, productId: string): Promise<ProductTrackingInfo> {
    const base = `/v1/groups/${encodeURIComponent(groupId)}/products/${encodeURIComponent(productId)}`;
    const detail = await firstValueFrom(this.http.get<ApiData<{ tracking?: unknown }>>(base));
    const tracking = isTracking(detail.data.tracking) ? detail.data.tracking : 'none';
    if (!isLotTracking(tracking)) {
      return { tracking, lots: [] };
    }
    const lots = await firstValueFrom(this.http.get<ApiData<readonly ProductLot[]>>(`${base}/lots`));
    return { tracking, lots: lots.data };
  }

  /**
   * A report as a file (`GET …/{path}.csv` or `…/{path}.xlsx`, the same table), with the filters of the page and never the page or the cursor.
   *
   * @param groupId The group.
   * @param path Which report.
   * @param query The filters.
   * @param format `csv` or `xlsx`.
   * @throws ApiError `413` (too many rows), `429`, `422`.
   */
  file(groupId: string, path: LotReportPath, query: Readonly<Record<string, string>>, format: ExportFormat): Promise<Download> {
    return getFile(this.http, `${this.url(groupId, path)}.${format}`, query);
  }
}
