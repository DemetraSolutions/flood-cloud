import { HttpClient } from '@angular/common/http';
import { inject, Service } from '@angular/core';
import { firstValueFrom } from 'rxjs';
import { Download, fileNameOf } from '../documents/documents-api';

/** The CSV export of the closures (`GET …/closures.csv`). */
@Service()
export class PosRecordsApi {
  private readonly http = inject(HttpClient);

  /**
   * The CSV of the closures with the filters of the list, whole and not by page.
   *
   * @param groupId The group.
   * @param filters The filters and the period of the list, without the page.
   * @throws ApiError `413` over 20 000 closures, `429` while another export runs or over the quota.
   */
  async closuresCsv(groupId: string, filters: Readonly<Record<string, string>>): Promise<Download> {
    const response = await firstValueFrom(
      this.http.get(`/v1/groups/${encodeURIComponent(groupId)}/closures.csv`, { params: filters, responseType: 'blob', observe: 'response' }),
    );
    return { blob: response.body as Blob, fileName: fileNameOf(response.headers.get('Content-Disposition')) };
  }
}
