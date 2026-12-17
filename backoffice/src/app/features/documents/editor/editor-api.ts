import { HttpClient, HttpHeaders } from '@angular/common/http';
import { inject, Service } from '@angular/core';
import { firstValueFrom } from 'rxjs';
import { ApiData, ApiPage } from '../../../core/api/api.types';
import { DocumentsApi } from '../documents-api';
import { DocumentDetail } from '../documents.types';
import { isLotTracked, isTracking, LotRef, ProductTracking } from '../lot-serials';
import { ProductHit } from './editor.types';

/** Most products the search of the lines shows. */
export const PRODUCT_SEARCH_LIMIT = 15;

/**
 * The writes of the editor of the documents and the search of the products of its lines. The
 * preview is read with `httpResource` by the page (it follows the form and cancels the stale
 * request); the answers and the errors are not interpreted here.
 */
@Service()
export class DocumentEditorApi {
  private readonly http = inject(HttpClient);
  private readonly documents = inject(DocumentsApi);

  /** URL of the preview of a document of a group. */
  previewUrl(groupId: string): string {
    return `${this.documents.baseUrl(groupId)}/preview`;
  }

  /**
   * Issues a document (`POST …/documents`). A retry of the same submission carries the same `key`.
   *
   * @param key The `Idempotency-Key` of the submission.
   * @returns The document, as the detail shows it.
   * @throws ApiError `409` (`Idempotency-Key` reused, a source already invoiced), `422` (`details` per field), `429`.
   */
  async create(groupId: string, body: object, key: string): Promise<DocumentDetail> {
    const response = await firstValueFrom(this.http.post<ApiData<DocumentDetail>>(this.documents.baseUrl(groupId), body, { headers: new HttpHeaders({ 'Idempotency-Key': key }) }));
    return response.data;
  }

  /**
   * Replaces a document (`PUT …/documents/{id}`) read with the version `etag`.
   *
   * @throws ApiError `412` (changed since it was read), `409` (`number` taken, a state that forbids the change), `422`.
   */
  async update(groupId: string, documentId: string, body: object, etag: string | null): Promise<DocumentDetail> {
    const headers = etag === null ? new HttpHeaders() : new HttpHeaders({ 'If-Match': etag });
    const response = await firstValueFrom(this.http.put<ApiData<DocumentDetail>>(`${this.documents.baseUrl(groupId)}/${encodeURIComponent(documentId)}`, body, { headers }));
    return response.data;
  }

  /**
   * The products whose name contains the text, or whose code or barcode is the text (`GET …/products?q=`).
   *
   * @param text What the user typed (an empty text gives the first products).
   */
  async products(groupId: string, text: string): Promise<ProductHit[]> {
    const params: Record<string, string> = { limit: String(PRODUCT_SEARCH_LIMIT), sort: 'name' };
    if (text !== '') {
      params['q'] = text;
    }
    const page = await firstValueFrom(this.http.get<ApiPage<ProductHit>>(`/v1/groups/${encodeURIComponent(groupId)}/products`, { params }));
    return page.data;
  }

  /**
   * The ratio of conversion of a product (how many sale units make one load unit), read from its detail (`GET …/products/{id}`).
   *
   * @returns The ratio, `null` when the product has none (or the group has no warehouse).
   */
  async conversionRatio(groupId: string, productId: string): Promise<number | null> {
    const response = await firstValueFrom(this.http.get<ApiData<{ conversionRatio?: number | null }>>(`/v1/groups/${encodeURIComponent(groupId)}/products/${encodeURIComponent(productId)}`));
    const ratio = response.data.conversionRatio;
    return typeof ratio === 'number' && ratio > 0 ? ratio : null;
  }

  /**
   * How a product is tracked (`tracking` of its detail, `GET …/products/{id}`) and, for a product with lots,
   * its lots (`GET …/products/{id}/lots`, `products:read`, group with stock tracking).
   *
   * @returns `none` and no lots for a product without tracking (or a detail that does not say).
   */
  async tracking(groupId: string, productId: string): Promise<ProductTracking> {
    const base = `/v1/groups/${encodeURIComponent(groupId)}/products/${encodeURIComponent(productId)}`;
    const detail = await firstValueFrom(this.http.get<ApiData<{ tracking?: unknown }>>(base));
    const tracking = isTracking(detail.data.tracking) ? detail.data.tracking : 'none';
    if (!isLotTracked(tracking)) {
      return { tracking, lots: [] };
    }
    const lots = await firstValueFrom(this.http.get<ApiData<readonly LotRef[]>>(`${base}/lots`));
    return { tracking, lots: lots.data.map((lot) => ({ id: lot.id, code: lot.code, expiry: lot.expiry })) };
  }
}
