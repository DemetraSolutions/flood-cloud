import { HttpClient, HttpHeaders } from '@angular/common/http';
import { inject, Service } from '@angular/core';
import { firstValueFrom } from 'rxjs';
import { ApiData } from '../../core/api/api.types';
import { ResetJob } from './reset.types';

/** The body of the request of a reset: the storage and its name typed again as the strong confirmation. */
export interface ResetBody {
  readonly placeId: string;
  readonly storageId: string;
  readonly storageName: string;
}

/**
 * The resets of a storage (`/v1/groups/{groupId}/warehouse/storage-resets`). The history is an `httpResource` of the page;
 * this service asks for a reset (with an `Idempotency-Key`) and reads one job. The errors are not interpreted here.
 */
@Service()
export class ResetApi {
  private readonly http = inject(HttpClient);

  /**
   * Path of the resets of a group.
   *
   * @param groupId The group.
   */
  url(groupId: string): string {
    return `/v1/groups/${encodeURIComponent(groupId)}/warehouse/storage-resets`;
  }

  /**
   * Asks for the reset of a storage (`202`: the job starts in the background).
   *
   * @param body The storage and its name.
   * @param key The `Idempotency-Key` of the submission.
   * @throws ApiError `409` (`resetInProgress`, `inventoryOpen`), `422` (`storageName` `incorrect`), `429` (5 per hour per user).
   */
  async create(groupId: string, body: ResetBody, key: string): Promise<ResetJob> {
    const response = await firstValueFrom(this.http.post<ApiData<ResetJob>>(this.url(groupId), body, { headers: new HttpHeaders({ 'Idempotency-Key': key }) }));
    return response.data;
  }

  /**
   * Reads one job.
   *
   * @param resetId The job.
   * @throws ApiError `404` when it does not exist.
   */
  async get(groupId: string, resetId: string): Promise<ResetJob> {
    const response = await firstValueFrom(this.http.get<ApiData<ResetJob>>(`${this.url(groupId)}/${encodeURIComponent(resetId)}`));
    return response.data;
  }
}
