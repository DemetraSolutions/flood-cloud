import { HttpClient } from '@angular/common/http';
import { inject, Service } from '@angular/core';
import { firstValueFrom } from 'rxjs';
import { Download, fileNameOf } from '../documents/documents-api';

/** The XLSX export of the report of the receipts and invoices. */
@Service()
export class ReceiptsInvoicesApi {
  private readonly http = inject(HttpClient);

  /**
   * The workbook of the month with the filters of the page (one worksheet per place).
   *
   * @param groupId The group.
   * @param query The month and the filters.
   * @throws ApiError `413` over the limits of the report, `429` while another export runs or over the quota, `503` when the read takes too long.
   */
  async workbook(groupId: string, query: Readonly<Record<string, string>>): Promise<Download> {
    const response = await firstValueFrom(
      this.http.get(`/v1/groups/${encodeURIComponent(groupId)}/receipts-invoices.xlsx`, { params: query, responseType: 'blob', observe: 'response' }),
    );
    return { blob: response.body as Blob, fileName: fileNameOf(response.headers.get('Content-Disposition')) };
  }
}
