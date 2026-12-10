import { inject, resource, ResourceRef } from '@angular/core';
import { ApiData } from '../api/api.types';
import { GroupLookupKind, ReferenceStore } from './reference-store';

/**
 * A short list of the group record (`GET …/lookup/{kind}`, not paginated), read through the
 * {@link ReferenceStore}: the pages of a session share one read per group, revalidated with its
 * `ETag` when the user enters the group and after a write on the list (the catalog pages and the
 * group record report theirs).
 *
 * Nothing is read while there is no group. A failed read (also the `403` of a user who has none
 * of the permissions of the list) leaves the resource in error and the page uses its fallback.
 * Call it in an injection context (a field initializer).
 *
 * @param kind Which list.
 * @param groupId The group; `null` or `undefined` to read nothing.
 * @returns The resource of the list, with the envelope of the backend (`{ data: [...] }`).
 *
 * @example
 * private readonly currencies = groupLookup<{ code: string }>('currencies', () => this.groupId());
 */
export function groupLookup<T extends object>(
  kind: GroupLookupKind,
  groupId: () => string | null | undefined,
): ResourceRef<ApiData<T[]> | undefined> {
  const store = inject(ReferenceStore);
  return resource({
    params: () => groupId() ?? undefined,
    loader: ({ params }): Promise<ApiData<T[]>> => store.page<T>(params, kind),
  });
}
