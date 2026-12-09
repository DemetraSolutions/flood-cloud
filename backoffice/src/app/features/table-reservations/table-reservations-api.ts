import { Service } from '@angular/core';

/** Paths of the table reservations of a group (`/v1/groups/{groupId}/table-reservations`), read only. */
@Service()
export class TableReservationsApi {
  /**
   * Base path of the reservations of a group.
   *
   * @param groupId The group.
   */
  baseUrl(groupId: string): string {
    return `/v1/groups/${encodeURIComponent(groupId)}/table-reservations`;
  }
}
