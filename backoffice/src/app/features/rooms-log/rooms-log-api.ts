import { HttpClient } from '@angular/common/http';
import { inject, Service } from '@angular/core';
import { firstValueFrom } from 'rxjs';

/** The rooms log of a group (`/v1/groups/{groupId}/rooms-log`), read only. */
@Service()
export class RoomsLogApi {
  private readonly http = inject(HttpClient);

  /**
   * Base path of the log of a group.
   *
   * @param groupId The group.
   */
  baseUrl(groupId: string): string {
    return `/v1/groups/${encodeURIComponent(groupId)}/rooms-log`;
  }

  /**
   * Downloads the CSV of the log with the given filters (`GET …/rooms-log/export`; no limit, no cursor).
   *
   * @param groupId The group.
   * @param filters The filters of the list: the period and, when chosen, company, place, room,
   * table, operator and event.
   * @returns The CSV file.
   * @throws ApiError `403`, `404`, `422` for a period the server refuses, `429` when the export
   * limit is over (`Retry-After`), `503` when the server could not finish in time.
   */
  export(groupId: string, filters: Readonly<Record<string, string>>): Promise<Blob> {
    return firstValueFrom(
      this.http.get(`${this.baseUrl(groupId)}/export`, { params: filters, responseType: 'blob' }),
    );
  }
}
