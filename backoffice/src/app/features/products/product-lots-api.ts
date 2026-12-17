import { HttpClient, HttpHeaders, HttpResponse } from '@angular/common/http';
import { inject, Service } from '@angular/core';
import { firstValueFrom } from 'rxjs';
import { ApiData } from '../../core/api/api.types';
import { LotBody, LotList, LotWrite, Lot, LOTS_SEGMENT, LotStock } from './product-lots.types';
import { PRODUCTS_SEGMENT } from './product.types';

/**
 * Reads and writes of the lots of a product (`/v1/groups/{groupId}/products/{productId}/lots`).
 * Every answer carries the new version of the product in its `ETag`: a write presents the version
 * of the last answer in `If-Match` (`412` when the product changed in the meantime) and a creation
 * presents an `Idempotency-Key`.
 */
@Service()
export class ProductLotsApi {
  private readonly http = inject(HttpClient);

  /** URL of the lots of a product. */
  baseUrl(groupId: string, productId: string): string {
    return `/v1/groups/${encodeURIComponent(groupId)}/${PRODUCTS_SEGMENT}/${encodeURIComponent(productId)}/${LOTS_SEGMENT}`;
  }

  /** The lots of a product, with their stock when the caller reads the warehouse. */
  async list(groupId: string, productId: string): Promise<LotList> {
    const response = await firstValueFrom(
      this.http.get<{ data: Lot[]; unassigned?: LotStock[] }>(this.baseUrl(groupId, productId), {
        observe: 'response',
      }),
    );
    const body = response.body as { data: Lot[]; unassigned?: LotStock[] };
    return { lots: body.data, unassigned: body.unassigned ?? null, etag: response.headers.get('ETag') };
  }

  /**
   * Creates a lot (`201`).
   *
   * @param etag Version of the product.
   * @param key The `Idempotency-Key` of this submission (the same one on every retry of it).
   */
  async create(
    groupId: string,
    productId: string,
    body: LotBody,
    etag: string | null,
    key: string,
  ): Promise<LotWrite> {
    return written(
      await firstValueFrom(
        this.http.post<ApiData<Lot>>(this.baseUrl(groupId, productId), body, {
          headers: headers(etag, key),
          observe: 'response',
        }),
      ),
    );
  }

  /** Changes the given fields of a lot. */
  async update(
    groupId: string,
    productId: string,
    lotId: string,
    body: LotBody,
    etag: string | null,
  ): Promise<LotWrite> {
    return written(
      await firstValueFrom(
        this.http.patch<ApiData<Lot>>(
          `${this.baseUrl(groupId, productId)}/${encodeURIComponent(lotId)}`,
          body,
          { headers: headers(etag), observe: 'response' },
        ),
      ),
    );
  }

  /** Deletes a lot without stock (`204`); resolves with the new version of the product. */
  async remove(
    groupId: string,
    productId: string,
    lotId: string,
    etag: string | null,
  ): Promise<LotWrite> {
    const response = await firstValueFrom(
      this.http.delete<void>(`${this.baseUrl(groupId, productId)}/${encodeURIComponent(lotId)}`, {
        headers: headers(etag),
        observe: 'response',
      }),
    );
    return { lot: null, etag: response.headers.get('ETag') };
  }
}

function headers(etag: string | null, key?: string): HttpHeaders {
  let result = new HttpHeaders();
  if (etag !== null) {
    result = result.set('If-Match', etag);
  }
  return key === undefined ? result : result.set('Idempotency-Key', key);
}

function written(response: HttpResponse<ApiData<Lot>>): LotWrite {
  return { lot: (response.body as ApiData<Lot>).data, etag: response.headers.get('ETag') };
}
