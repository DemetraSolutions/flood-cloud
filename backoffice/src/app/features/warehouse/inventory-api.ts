import { HttpClient, HttpHeaders, HttpParams } from '@angular/common/http';
import { inject, Service } from '@angular/core';
import { firstValueFrom } from 'rxjs';
import { ApiData, ApiPage } from '../../core/api/api.types';
import {
  ConfirmationOutcome,
  CountEntry,
  InventoryDifference,
  InventoryLine,
  InventorySession,
  SavedCounts,
  UncountedChoice,
  VersionedSession,
} from './inventory.types';

/** The query of a list of the inventory (`limit`, `cursor` and the filters), values that are not empty. */
export type InventoryQuery = Readonly<Record<string, string | number>>;

/**
 * The reads and the writes of the inventory sessions (`/v1/groups/{groupId}/warehouse/inventories`). A write that
 * creates or confirms carries an `Idempotency-Key`; the confirmation carries the version of the session in `If-Match`. The
 * errors are not interpreted here: the page does.
 */
@Service()
export class InventoryApi {
  private readonly http = inject(HttpClient);

  /**
   * Base path of the sessions of a group.
   *
   * @param groupId The group.
   */
  baseUrl(groupId: string): string {
    return `/v1/groups/${encodeURIComponent(groupId)}/warehouse/inventories`;
  }

  private urlOf(groupId: string, inventoryId: string, tail = ''): string {
    return `${this.baseUrl(groupId)}/${encodeURIComponent(inventoryId)}${tail}`;
  }

  /**
   * The currency of the group (the first of `lookup/currencies`), `EUR` when it has none.
   *
   * @param groupId The group.
   */
  async currency(groupId: string): Promise<string> {
    const response = await firstValueFrom(this.http.get<ApiData<{ code: string }[]>>(`/v1/groups/${encodeURIComponent(groupId)}/lookup/currencies`));
    return response.data[0]?.code ?? 'EUR';
  }

  /**
   * One page of the sessions, newest first.
   *
   * @param query The filters, `limit` and `cursor`.
   */
  list(groupId: string, query: InventoryQuery): Promise<ApiPage<InventorySession>> {
    return firstValueFrom(this.http.get<ApiPage<InventorySession>>(this.baseUrl(groupId), { params: new HttpParams({ fromObject: { ...query } }) }));
  }

  /**
   * A session with the version to send back in `If-Match`.
   *
   * @throws ApiError `404` when it does not exist or is out of the perimeter.
   */
  async detail(groupId: string, inventoryId: string): Promise<VersionedSession> {
    const response = await firstValueFrom(this.http.get<ApiData<InventorySession>>(this.urlOf(groupId, inventoryId), { observe: 'response' }));
    return { session: response.body!.data, etag: response.headers.get('ETag') };
  }

  /**
   * Opens a session (`POST …/inventories`).
   *
   * @param body The body of the request.
   * @param key The `Idempotency-Key` of the submission.
   * @throws ApiError `409` (`inventoryOpen`, `resetInProgress`), `422` (`details` per field).
   */
  async create(groupId: string, body: object, key: string): Promise<InventorySession> {
    const response = await firstValueFrom(this.http.post<ApiData<InventorySession>>(this.baseUrl(groupId), body, { headers: new HttpHeaders({ 'Idempotency-Key': key }) }));
    return response.data;
  }

  /**
   * One page of the lines of the count.
   *
   * @param query `limit`, `cursor`, `counted` and `q`.
   */
  lines(groupId: string, inventoryId: string, query: InventoryQuery): Promise<ApiPage<InventoryLine>> {
    return firstValueFrom(this.http.get<ApiPage<InventoryLine>>(this.urlOf(groupId, inventoryId, '/lines'), { params: new HttpParams({ fromObject: { ...query } }) }));
  }

  /**
   * One page of the differences (counted products whose count is not the stock).
   *
   * @param query `limit` and `cursor`.
   */
  differences(groupId: string, inventoryId: string, query: InventoryQuery): Promise<ApiPage<InventoryDifference>> {
    return firstValueFrom(this.http.get<ApiPage<InventoryDifference>>(this.urlOf(groupId, inventoryId, '/differences'), { params: new HttpParams({ fromObject: { ...query } }) }));
  }

  /**
   * Saves a block of counts (at most 500).
   *
   * @throws ApiError `409` (`state/notOpen`), `422` (`counts.N.productId`).
   */
  async saveCounts(groupId: string, inventoryId: string, counts: readonly CountEntry[]): Promise<SavedCounts> {
    const response = await firstValueFrom(this.http.put<ApiData<SavedCounts>>(this.urlOf(groupId, inventoryId, '/counts'), { counts }));
    return response.data;
  }

  /**
   * Confirms the session: `200` when the corrections are all written, `202` when they go on in the background.
   *
   * @param uncounted What to do with the products not counted.
   * @param etag The version read (`ETag` of the detail).
   * @param key The `Idempotency-Key`.
   * @throws ApiError `412` (the session changed), `409`, `422` (`uncounted/differs`).
   */
  async confirm(groupId: string, inventoryId: string, uncounted: UncountedChoice, etag: string | null, key: string): Promise<ConfirmationOutcome> {
    let headers = new HttpHeaders({ 'Idempotency-Key': key });
    if (etag !== null) {
      headers = headers.set('If-Match', etag);
    }
    const response = await firstValueFrom(this.http.post<ApiData<InventorySession>>(this.urlOf(groupId, inventoryId, '/confirmation'), { uncounted }, { headers, observe: 'response' }));
    return { session: response.body!.data, etag: response.headers.get('ETag'), finished: response.status === 200 };
  }

  /**
   * Cancels a session that is open or failed.
   *
   * @throws ApiError `409` (`state/notOpen`).
   */
  async cancel(groupId: string, inventoryId: string): Promise<VersionedSession> {
    const response = await firstValueFrom(this.http.post<ApiData<InventorySession>>(this.urlOf(groupId, inventoryId, '/cancellation'), null, { observe: 'response' }));
    return { session: response.body!.data, etag: response.headers.get('ETag') };
  }
}
