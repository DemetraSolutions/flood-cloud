import { HttpClient, HttpHeaders } from '@angular/common/http';
import { inject, Service } from '@angular/core';
import { firstValueFrom } from 'rxjs';
import { ApiData, ApiPage } from '../../core/api/api.types';
import { SearchOption } from '../../shared/ui/search-combobox/search-combobox';
import { Costs, StockByPlace } from '../products/product.types';
import { LoadPreview } from './load-preview';
import { MovementDetail, OperationResult, WarehouseSetup } from './warehouse.types';

/** Most products the search of the lines shows. */
export const PRODUCT_SEARCH_LIMIT = 15;

/** The operations that write more than one movement at a time, by their path. */
export type OperationPath = 'adjustments' | 'transfers' | 'productions';

/** A component of the bill of materials of a product. */
export interface BillComponent {
  readonly productId: string;
  readonly quantity: number;
  /** Waste, as a percentage of the quantity. */
  readonly waste: number;
}

/** A row of the list of products, as far as the warehouse needs it. */
interface ProductHit {
  readonly id: string;
  readonly code: string | null;
  readonly name: string | null;
  /** `null` for a product that does not move the stock; `composite` for one with a bill of materials. */
  readonly stock: { readonly composite: boolean } | null;
  /** The price of the default price list, with tax and discount. */
  readonly price?: number | null;
}

/** What the warehouse shows of a product while a line is written: its stock by storage, its costs and its sale price. */
export interface ProductInfo {
  /** The stock by store and storage (what the caller reaches). */
  readonly stock: StockByPlace;
  /** The last, average and weighted average costs, `null` when the product has none. */
  readonly costs: Costs | null;
  /** The sale price of the default price list, `null` when it is not known (the product was not found by the search). */
  readonly price: number | null;
}

/**
 * The reads that are not a list or a detail, and the writes of the warehouse (`/v1/groups/{groupId}/warehouse`).
 * The list and the detail of the movements are `httpResource` of the pages. A write that creates something carries an
 * `Idempotency-Key`; the cancellation carries the version of the movement in `If-Match`. The errors are not
 * interpreted here: the page does.
 */
@Service()
export class WarehouseApi {
  private readonly http = inject(HttpClient);
  /** The sale price the search saw for each product (the detail of a product does not say which price list is the default). */
  private readonly prices = new Map<string, number | null>();

  /**
   * Base path of the warehouse of a group.
   *
   * @param groupId The group.
   */
  baseUrl(groupId: string): string {
    return `/v1/groups/${encodeURIComponent(groupId)}/warehouse`;
  }

  /**
   * Path of the movements of a group.
   *
   * @param groupId The group.
   */
  movementsUrl(groupId: string): string {
    return `${this.baseUrl(groupId)}/movements`;
  }

  /**
   * What the pages of the warehouse need to be filled: the rules of the group and the points of sale of the user with their
   * storages (`GET …/warehouse/setup`, only `warehouse:read`). Read once for each group; a failed read is not kept.
   *
   * @param groupId The group.
   * @throws ApiError `403` (permission or `FEATURE_DISABLED`).
   */
  async setup(groupId: string): Promise<WarehouseSetup> {
    const response = await firstValueFrom(this.http.get<ApiData<WarehouseSetup>>(`${this.baseUrl(groupId)}/setup`));
    return response.data;
  }

  /**
   * Reads a supplier invoice (`.xml` or signed `.xml.p7m`) and proposes the load it would register: the supplier, the document
   * and the lines matched to products (`POST …/warehouse/load-previews`, `multipart/form-data`). Nothing is written.
   *
   * @param file The invoice file.
   * @throws ApiError `413` (too large), `415` (not an invoice file), `422` (`file`, the company not of the user), `429`.
   */
  async previewLoad(groupId: string, file: File): Promise<LoadPreview> {
    const body = new FormData();
    body.append('file', file, file.name);
    const response = await firstValueFrom(this.http.post<ApiData<LoadPreview>>(`${this.baseUrl(groupId)}/load-previews`, body));
    return response.data;
  }

  /**
   * Cancels a manual movement, or the whole operation it belongs to (`POST …/{id}/cancellation`).
   *
   * @param etag The version of the movement read (`ETag` of the detail).
   * @returns The movement canceled, with the reversal in `cancellation`.
   * @throws ApiError `412` (changed since it was read), `409` (not manual, already canceled, no reversal possible), `422` (`If-Match`).
   */
  async cancel(groupId: string, movementId: string, etag: string | null): Promise<MovementDetail> {
    const headers = etag === null ? new HttpHeaders() : new HttpHeaders({ 'If-Match': etag });
    const response = await firstValueFrom(this.http.post<ApiData<MovementDetail>>(`${this.movementsUrl(groupId)}/${encodeURIComponent(movementId)}/cancellation`, null, { headers }));
    return response.data;
  }

  /**
   * Writes a manual load or unload (`POST …/movements`). A retry of the same submission carries the same `key`.
   *
   * @param body The body of the request.
   * @param key The `Idempotency-Key` of the submission.
   * @throws ApiError `409` (`Idempotency-Key` reused, storage being reset), `422` (`details` per field), `429`.
   */
  async createMovement(groupId: string, body: object, key: string): Promise<MovementDetail> {
    const response = await firstValueFrom(this.http.post<ApiData<MovementDetail>>(this.movementsUrl(groupId), body, { headers: new HttpHeaders({ 'Idempotency-Key': key }) }));
    return response.data;
  }

  /**
   * Writes a correction, a transfer or a production, one operation in one transaction.
   *
   * @param path Which operation.
   * @param body The body of the request.
   * @param key The `Idempotency-Key` of the submission.
   * @throws ApiError as {@link createMovement}.
   */
  async createOperation(groupId: string, path: OperationPath, body: object, key: string): Promise<OperationResult> {
    const response = await firstValueFrom(this.http.post<ApiData<OperationResult>>(`${this.baseUrl(groupId)}/${path}`, body, { headers: new HttpHeaders({ 'Idempotency-Key': key }) }));
    return response.data;
  }

  /**
   * The products of the group that move the warehouse whose name contains the text, or whose code or barcode is the text.
   *
   * @param text What the user typed.
   * @param composite Only the products with a bill of materials (the ones a production makes).
   */
  async products(groupId: string, text: string, composite: boolean): Promise<SearchOption[]> {
    const params: Record<string, string> = { limit: String(PRODUCT_SEARCH_LIMIT), sort: 'name' };
    if (text !== '') {
      params['q'] = text;
    }
    const page = await firstValueFrom(this.http.get<ApiPage<ProductHit>>(`/v1/groups/${encodeURIComponent(groupId)}/products`, { params }));
    for (const hit of page.data) {
      this.prices.set(hit.id, hit.price ?? null);
    }
    return page.data
      .filter((hit) => hit.stock !== null && (!composite || hit.stock.composite))
      .map((hit) => ({ value: hit.id, label: hit.code === null || hit.code === '' ? (hit.name ?? hit.id) : `${hit.name ?? hit.id} (${hit.code})` }));
  }

  /**
   * The bill of materials of a product (`GET …/products/{id}`), for the preview of a production.
   *
   * @param productId The product.
   */
  async components(groupId: string, productId: string): Promise<readonly BillComponent[]> {
    const response = await firstValueFrom(this.http.get<ApiData<{ components?: readonly BillComponent[] }>>(`/v1/groups/${encodeURIComponent(groupId)}/products/${encodeURIComponent(productId)}`));
    return response.data.components ?? [];
  }

  /**
   * What a line shows of its product: the stock by storage, the costs and the sale price (`GET …/products/{id}`).
   * The sale price is the one the search of the products listed; a product that was not searched has none.
   *
   * @param productId The product.
   * @throws ApiError `403`, `404`.
   */
  async productInfo(groupId: string, productId: string): Promise<ProductInfo> {
    const response = await firstValueFrom(this.http.get<ApiData<{ stock?: StockByPlace; costs?: Costs }>>(`/v1/groups/${encodeURIComponent(groupId)}/products/${encodeURIComponent(productId)}`));
    return { stock: response.data.stock ?? {}, costs: response.data.costs ?? null, price: this.prices.get(productId) ?? null };
  }
}
