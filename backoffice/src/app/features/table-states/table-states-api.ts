import { HttpClient } from '@angular/common/http';
import { inject, Service } from '@angular/core';
import { firstValueFrom } from 'rxjs';

/** Reads and writes of the open checks of the tables (`/v1/groups/{groupId}/table-states`). */
@Service()
export class TableStatesApi {
  private readonly http = inject(HttpClient);

  /**
   * Base path of the checks of a group.
   *
   * @param groupId The group.
   */
  baseUrl(groupId: string): string {
    return `/v1/groups/${encodeURIComponent(groupId)}/table-states`;
  }

  /**
   * Deletes every open check of a place (`DELETE …/places/{placeId}/table-states?confirm=true`).
   * The checks are also the copy from which the point of sale restores its tables.
   *
   * @param groupId The group.
   * @param placeId The place whose checks are deleted.
   * @throws ApiError `404` when the place does not exist or is out of the perimeter, `429` when
   * the hourly limit of clean-ups is over (`Retry-After`), `503` when the clean-up was
   * interrupted (some checks may already be gone).
   */
  clear(groupId: string, placeId: string): Promise<void> {
    return firstValueFrom(
      this.http.delete<void>(
        `/v1/groups/${encodeURIComponent(groupId)}/places/${encodeURIComponent(placeId)}/table-states`,
        { params: { confirm: 'true' } },
      ),
    );
  }
}
