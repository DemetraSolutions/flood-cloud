import type { ObjectId } from 'mongodb';
import type { Databases } from '../../db/databases.ts';
import { LIST_MAX_TIME_MS } from '../../shared/http/list.ts';

/** What the partner API reads about the groups, from `common.groups`. */
export interface PartnerGroups {
  /**
   * The groups among the given ones that are usable: active and not in the trash. A group that does not exist, is suspended or is trashed is not in the answer.
   *
   * @param ids The ids of the groups of stored grants (at most a page of grants).
   * @returns The name of each usable group, by hexadecimal id.
   */
  usable(ids: readonly ObjectId[]): Promise<Map<string, string>>;
}

/**
 * Builds the reader of the groups of the partner API. Every call reads the database: nothing is cached, so a group that is suspended or trashed stops being reachable by an integrator at the next request.
 *
 * @param databases Database accessor.
 */
export function createPartnerGroups(databases: Databases): PartnerGroups {
  return {
    usable: async (ids) => {
      const found = await databases
        .common()
        .collection('groups')
        .find({ _id: { $in: [...ids] }, status: true, trash: { $ne: true } }, { projection: { name: 1 }, limit: ids.length, maxTimeMS: LIST_MAX_TIME_MS })
        .toArray();
      return new Map(found.map((group) => [(group['_id'] as ObjectId).toHexString(), typeof group['name'] === 'string' ? group['name'] : '']));
    },
  };
}
