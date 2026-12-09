import { HttpClient, HttpHeaders } from '@angular/common/http';
import { inject, Service } from '@angular/core';
import { firstValueFrom } from 'rxjs';
import { ApiData } from '../../core/api/api.types';
import { BatchResult, DeferredInvoicesBody } from './deferred-invoices.types';

/** The creation of the deferred invoices (the candidates are read with `httpResource` by the page). */
@Service()
export class DeferredInvoicesApi {
  private readonly http = inject(HttpClient);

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
}
