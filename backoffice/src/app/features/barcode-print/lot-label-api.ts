import { HttpClient } from '@angular/common/http';
import { inject, Service } from '@angular/core';
import { firstValueFrom } from 'rxjs';
import { ApiData } from '../../core/api/api.types';
import { PrintLot } from './lot-label';

/** The lots of a product, read for the labels (`GET /v1/groups/{groupId}/products/{productId}/lots`). */
@Service()
export class LotLabelApi {
  private readonly http = inject(HttpClient);

  /**
   * Reads the lots of a product (at most 100, by expiry).
   *
   * @param groupId The group.
   * @param productId The product.
   */
  async read(groupId: string, productId: string): Promise<ApiData<PrintLot[]>> {
    return firstValueFrom(
      this.http.get<ApiData<PrintLot[]>>(
        `/v1/groups/${encodeURIComponent(groupId)}/products/${encodeURIComponent(productId)}/lots`,
      ),
    );
  }
}
