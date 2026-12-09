import { HttpClient, HttpHeaders, HttpParams } from '@angular/common/http';
import { inject, Service } from '@angular/core';
import { firstValueFrom } from 'rxjs';
import { ApiData, ApiPage } from '../../core/api/api.types';
import { CreatedOrder, ReorderRow } from './reorder.types';

/** The query of the proposals: the point of sale and the storage, the filters, `limit` and `cursor`. */
export type ReorderQuery = Readonly<Record<string, string | number>>;

/**
 * The reorder proposals of the warehouse (`/v1/groups/{groupId}/warehouse/reorder-proposals`): the products below their
 * minimum stock, and the supplier order made of the lines the user chose. The order carries an `Idempotency-Key`; prices
 * and discounts are never sent (the server takes them from the price list of the supplier). The errors are not interpreted
 * here: the page does.
 */
@Service()
export class ReorderApi {
  private readonly http = inject(HttpClient);

  private baseUrl(groupId: string): string {
    return `/v1/groups/${encodeURIComponent(groupId)}/warehouse/reorder-proposals`;
  }

  /**
   * One page of the proposals, by supplier.
   *
   * @param query `placeId` and `storageId` (required), `supplierId`, `categoryId`, `limit`, `cursor`.
   * @throws ApiError `422` (`placeId`, `storageId` `incorrect`; `places/tooMany` never here).
   */
  proposals(groupId: string, query: ReorderQuery): Promise<ApiPage<ReorderRow>> {
    return firstValueFrom(this.http.get<ApiPage<ReorderRow>>(this.baseUrl(groupId), { params: new HttpParams({ fromObject: { ...query } }) }));
  }

  /**
   * Makes a supplier order of the lines chosen (`POST …/orders`): `201` with the document created (`Location` and `ETag`
   * are not needed: the page links it by its id), `200` with the same document when the same request is sent again.
   *
   * @param body `placeId`, `supplierId` and `lines` of `{ productId, quantity }`.
   * @param key The `Idempotency-Key` of the submission.
   * @throws ApiError `403` (without `documents:write`), `409` (key reused), `422` (`details` per field: `lines.N.productId`
   * `incorrect` or `notAllowed`, `lines.N.price` `taxMissing` or `priceMissing`), `429` (`Retry-After`).
   */
  async createOrder(groupId: string, body: object, key: string): Promise<CreatedOrder> {
    const response = await firstValueFrom(this.http.post<ApiData<CreatedOrder>>(`${this.baseUrl(groupId)}/orders`, body, { headers: new HttpHeaders({ 'Idempotency-Key': key }) }));
    return response.data;
  }
}
