import { ObjectId } from 'mongodb';
import type { Document, Filter } from 'mongodb';
import type { Databases } from '../../db/databases.ts';
import { LIST_MAX_TIME_MS, listPipeline } from '../../shared/http/list.ts';
import type { ListParams } from '../../shared/http/list.ts';
import { bounded } from '../../shared/security/scope/bounded.ts';
import { groupDatabaseFor } from '../../shared/security/scope/group-access.ts';
import type { GroupAccess } from '../../shared/security/scope/group-access.ts';
import { readPlaceRooms } from '../../shared/security/scope/group-mirror.ts';
import type { AuthPrincipal } from '../../shared/security/scope/principal.ts';
import { clearText } from '../contacts/contacts.document.ts';
import { placeClearFilter, TABLE_STATES_LIST } from './table-states.filters.ts';
import { COVERS_EXPRESSION, DETAIL_PROJECTION, ROW_PROJECTION, TOTAL_EXPRESSION } from './table-states.projection.ts';

/** What the open bills of a query add up to. */
export interface TableStatesTotals {
  /** The sum of the covers of the bills. */
  readonly covers: number;
  /** The sum of the totals of the bills. */
  readonly total: number;
}

/** The reads of the state of the tables of a group (the legacy owns the documents) and the deletion of the bills of one place. */
export interface TableStatesRepository {
  /**
   * A page of bills in the order of the list, one more than the page when another follows (to be cut with `pageOf`).
   *
   * @param principal The authenticated caller.
   * @param access Verified access to the group.
   * @param filter The perimeter and the filters, from `tableStatesFilter`.
   * @param params The page parameters (limit, order and position).
   * @throws {AppError} `SERVICE_UNAVAILABLE` when the read exceeds its time limit.
   */
  find(principal: AuthPrincipal, access: GroupAccess, filter: Filter<Document>, params: ListParams): Promise<Document[]>;
  /**
   * What the bills of a query add up to, in one aggregation.
   *
   * @param principal The authenticated caller.
   * @param access Verified access to the group.
   * @param filter The perimeter and the filters, from `tableStatesFilter`.
   * @throws {AppError} `SERVICE_UNAVAILABLE` when the read exceeds its time limit.
   */
  totals(principal: AuthPrincipal, access: GroupAccess, filter: Filter<Document>): Promise<TableStatesTotals>;
  /**
   * One bill with the fields of the detail (never the whole document).
   *
   * @param principal The authenticated caller.
   * @param access Verified access to the group.
   * @param filter The perimeter and the id, from `tableStateFilter`.
   * @returns The bill reduced to the projection of the detail, or `null` when none matches.
   * @throws {AppError} `SERVICE_UNAVAILABLE` when the read exceeds its time limit.
   */
  findOne(principal: AuthPrincipal, access: GroupAccess, filter: Filter<Document>): Promise<Document | null>;
  /**
   * The names of the operators of a bill, read from the users of the group (a user of another group is not found).
   *
   * @param access Verified access to the group.
   * @param ids The users, at most a few; none gives no names without a read.
   * @returns The name (first name and surname in clear, else the user name) by hexadecimal id; a user that does not exist, or has no name, is absent.
   * @throws {AppError} `SERVICE_UNAVAILABLE` when the read exceeds its time limit.
   */
  operators(access: GroupAccess, ids: readonly ObjectId[]): Promise<Map<string, string>>;
  /**
   * The places of a group with the names of their rooms, from the copies (trashed places included).
   *
   * @param principal The authenticated caller.
   * @param access Verified access to the group.
   * @param ids The places, at most a page; none gives none without a read.
   * @throws {AppError} `SERVICE_UNAVAILABLE` when the read exceeds its time limit.
   */
  places(principal: AuthPrincipal, access: GroupAccess, ids: readonly ObjectId[]): Promise<Document[]>;
  /**
   * Deletes the open bills of one place, as an `ObjectId` and as text, and nothing else: the only deletion of this repository, whose filter is always built by `placeClearFilter`.
   *
   * @param principal The authenticated caller.
   * @param access Verified access to the group.
   * @param placeId The place (checked to be inside the perimeter of the caller before).
   * @returns How many bills were deleted.
   * @throws {Error} If the id is not an `ObjectId`.
   * @throws {AppError} `SERVICE_UNAVAILABLE` when the deletion exceeds its time limit.
   */
  clear(principal: AuthPrincipal, access: GroupAccess, placeId: ObjectId): Promise<number>;
}

/**
 * Builds the repository of the state of the tables. The `rooms` collection of a group database is read through the verified group access; every read has a time limit and a bound, and the projections are fixed lists of fields. The
 * lines of a bill (up to 1,300 of them, with the whole catalog entry of each product) never leave the database but through the detail, and then only the fields of its allowlist.
 *
 * @param databases Database accessor.
 */
export function createTableStatesRepository(databases: Databases): TableStatesRepository {
  const rooms = (principal: AuthPrincipal, access: GroupAccess) => groupDatabaseFor(principal, access, databases).collection('rooms');
  return {
    find: (principal, access, filter, params) => bounded(() => rooms(principal, access).aggregate(listPipeline(filter, params, TABLE_STATES_LIST, ROW_PROJECTION), { maxTimeMS: LIST_MAX_TIME_MS }).toArray()),

    totals: async (principal, access, filter) => {
      const [found] = await bounded(() =>
        rooms(principal, access)
          .aggregate([{ $match: filter }, { $project: { _id: 0, covers: COVERS_EXPRESSION, total: TOTAL_EXPRESSION } }, { $group: { _id: null, covers: { $sum: '$covers' }, total: { $sum: '$total' } } }], { maxTimeMS: LIST_MAX_TIME_MS })
          .toArray(),
      );
      return found === undefined ? { covers: 0, total: 0 } : { covers: found['covers'] as number, total: found['total'] as number };
    },

    findOne: async (principal, access, filter) => {
      const [found] = await bounded(() => rooms(principal, access).aggregate([{ $match: filter }, { $limit: 1 }, { $project: { ...DETAIL_PROJECTION } }], { maxTimeMS: LIST_MAX_TIME_MS }).toArray());
      return found ?? null;
    },

    operators: async (access, ids) => {
      if (ids.length === 0) {
        return new Map();
      }
      const found = await bounded(() => databases.common().collection('users').find({ _id: { $in: [...ids] }, groupId: access.groupId }, { projection: { name: 1, surname: 1, userName: 1 }, limit: ids.length, maxTimeMS: LIST_MAX_TIME_MS }).toArray());
      const names = found.map((user): [string, string] => [(user['_id'] as ObjectId).toHexString(), `${clearText(user['name'])} ${clearText(user['surname'])}`.trim() || clearText(user['userName'])]);
      return new Map(names.filter(([, name]) => name !== ''));
    },

    places: (principal, access, ids) => (ids.length === 0 ? Promise.resolve([]) : readPlaceRooms(principal, access, databases, ids)),

    clear: async (principal, access, placeId) => {
      const filter = placeClearFilter(placeId);
      return (await bounded(() => rooms(principal, access).deleteMany(filter, { maxTimeMS: LIST_MAX_TIME_MS }))).deletedCount;
    },
  };
}
