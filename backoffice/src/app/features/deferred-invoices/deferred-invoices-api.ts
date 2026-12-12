import { HttpClient, HttpHeaders } from '@angular/common/http';
import { inject, Service } from '@angular/core';
import { firstValueFrom } from 'rxjs';
import { ApiData } from '../../core/api/api.types';
import { ExportFormat, getFile } from '../../shared/ui/export-menu/export-file';
import { Download } from '../documents/documents-api';
import { BatchResult, DeferredInvoicesBody, FromSalesBody, FromSalesResult } from './deferred-invoices.types';

/** The creation of the deferred invoices and the files of the candidates (the candidates are read with `httpResource` by the page). */
@Service()
export class DeferredInvoicesApi {
  private readonly http = inject(HttpClient);

  /**
   * The candidates as a file (`GET …/deferred-invoices/candidates.csv` or `.xlsx`, the same table), whole and not by page.
   *
   * @param groupId The group.
   * @param query The query of the list without `limit` and `cursor`: `source`, the period and the filters.
   * @param format `csv` or `xlsx`.
   * @throws ApiError `413` over 20 000 customers, `422` for a wrong period, `429` while another export runs or over the quota.
   */
  file(groupId: string, query: Readonly<Record<string, string>>, format: ExportFormat): Promise<Download> {
    return getFile(this.http, `/v1/groups/${encodeURIComponent(groupId)}/deferred-invoices/candidates.${format}`, query);
  }

  /**
   * Creates one `TD24` invoice for each group. The answer is `200` also when some groups failed:
   * the outcome of each one is in the result.
   *
   * @param groupId The group.
   * @param body The kind of source and the groups.
   * @param key The `Idempotency-Key` (the same one on every retry of the same body).
   * @throws ApiError For a request refused as a whole (`403`, `409` key reused, `422`, `429`, `503`).
   */
  async create(groupId: string, body: DeferredInvoicesBody, key: string): Promise<BatchResult> {
    const response = await firstValueFrom(
      this.http.post<ApiData<BatchResult>>(`/v1/groups/${encodeURIComponent(groupId)}/deferred-invoices`, body, { headers: new HttpHeaders({ 'Idempotency-Key': key }) }),
    );
    return response.data;
  }

  /**
   * Makes the summary invoices (`TD24`) of the receipts and charges picked in their list: the server groups the sales by
   * company, customer and kind and makes one invoice for each group. The answer is `200` also when some sales were
   * skipped or a group failed.
   *
   * @param groupId The group.
   * @param body The sales and the optional point of sale, sectional and day of all the invoices.
   * @param key The `Idempotency-Key` (the same one on every retry of the same body).
   * @throws ApiError For a request refused as a whole (`403`, `409` key reused, `422` such as over 20 invoices, `429`, `503`).
   */
  async fromSales(groupId: string, body: FromSalesBody, key: string): Promise<FromSalesResult> {
    const response = await firstValueFrom(
      this.http.post<ApiData<FromSalesResult>>(`/v1/groups/${encodeURIComponent(groupId)}/deferred-invoices/from-sales`, body, { headers: new HttpHeaders({ 'Idempotency-Key': key }) }),
    );
    return response.data;
  }
}
