import type { ObjectId } from 'mongodb';
import type { Databases } from '../../db/databases.ts';
import { PLACE_STATE, blockedCompanies, placeUsable } from '../store-keys/store-state.ts';
import { groupMirror, trustedGroupMirror } from '../../shared/security/scope/group-mirror.ts';
import type { GroupAccess } from '../../shared/security/scope/group-access.ts';
import type { AuthPrincipal } from '../../shared/security/scope/principal.ts';

/** What the grants need to know about the places of a group. */
export interface GrantPlaces {
  /**
   * Tells which of the places named by a grant are not places of the group, or are in the trash.
   *
   * @param principal The authenticated caller.
   * @param access Verified access to the group.
   * @param ids The ids named by the request (at most a hundred).
   * @returns The positions, in the list, of the ids that are missing.
   */
  missing(principal: AuthPrincipal, access: GroupAccess, ids: readonly ObjectId[]): Promise<Set<number>>;
  /**
   * The places of a stored grant that are still **operational** places of the group, with their names (the read of every request of an integrator: nothing is cached). Operational is what a store key needs: outside the trash, active, license not over, company not in the trash
   * (`placeUsable` and `blockedCompanies` of the state of the store keys): a place that is disabled is unreachable to an integrator exactly like one in the trash.
   *
   * @param groupId Id of the group of the stored grant.
   * @param ids The places of the grant (at most a hundred).
   * @returns The id and the name of each place that is there, in no particular order.
   */
  live(groupId: ObjectId, ids: readonly ObjectId[]): Promise<ReadonlyArray<{ readonly id: ObjectId; readonly name: string }>>;
}

/**
 * Builds the reader of the places of a group for the grants, over the copies of the places in the common database (the only way the application reads them: the group condition is always there and the fields are an allowlist).
 *
 * @param databases Database accessor.
 * @param now Clock in epoch milliseconds, to compare with the end of the license of a place; defaults to `Date.now`.
 */
export function createGrantPlaces(databases: Databases, now: () => number = Date.now): GrantPlaces {
  return {
    missing: async (principal, access, ids) => {
      const found = await groupMirror(principal, access, databases, 'places').find({ _id: { $in: [...ids] }, trash: { $ne: true } }, { projection: { _id: 1 }, limit: ids.length });
      const present = new Set(found.map((document) => (document['_id'] as ObjectId).toHexString()));
      return new Set(ids.flatMap((id, index) => (present.has(id.toHexString()) ? [] : [index])));
    },

    live: async (groupId, ids) => {
      const found = await trustedGroupMirror(groupId, databases, 'places').find({ _id: { $in: [...ids] }, trash: { $ne: true } }, { projection: { ...PLACE_STATE, name: 1 }, limit: ids.length });
      const usable = found.filter((document) => placeUsable(document, new Date(now())));
      const blocked = await blockedCompanies(databases, groupId, [...new Map(usable.map((document) => [(document['companyId'] as ObjectId).toHexString(), document['companyId'] as ObjectId])).values()]);
      return usable.filter((document) => !blocked.has((document['companyId'] as ObjectId).toHexString())).map((document) => ({ id: document['_id'] as ObjectId, name: typeof document['name'] === 'string' ? document['name'] : '' }));
    },
  };
}
