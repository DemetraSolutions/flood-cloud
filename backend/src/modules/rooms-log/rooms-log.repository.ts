import { ObjectId } from 'mongodb';
import type { Document, Filter } from 'mongodb';
import type { Databases } from '../../db/databases.ts';
import { LIST_MAX_TIME_MS, listPipeline } from '../../shared/http/list.ts';
import type { ListParams } from '../../shared/http/list.ts';
import { bounded } from '../../shared/security/scope/bounded.ts';
import { assertVerifiedGroupAccess, groupDatabaseFor } from '../../shared/security/scope/group-access.ts';
import type { GroupAccess } from '../../shared/security/scope/group-access.ts';
import { groupMirror, readPlaceRooms } from '../../shared/security/scope/group-mirror.ts';
import type { AuthPrincipal } from '../../shared/security/scope/principal.ts';
import { clearText } from '../contacts/contacts.document.ts';
import { textOf } from '../sales/sales.mapper.ts';
import { ROOMS_LOG_LIST } from './rooms-log.filters.ts';
import { ROOMS_LOG_MAX_NAME_LENGTH } from './rooms-log.mapper.ts';
import { ROOMS_LOG_PROJECTION } from './rooms-log.projection.ts';

/** Time limit of the database for the one read of the CSV export, in milliseconds (the list, the count and the names keep {@link LIST_MAX_TIME_MS}). */
export const ROOMS_LOG_EXPORT_MAX_TIME_MS = 30_000;

/** The reads of the rooms log of a group (the legacy owns the documents; nothing is ever written here). */
export interface RoomsLogRepository {
  /**
   * A page of logs, newest first, one more than the page when another follows (to be cut with `pageOf`).
   *
   * @param principal The authenticated caller.
   * @param access Verified access to the group.
   * @param filter The perimeter and the filters, from `roomsLogFilter`.
   * @param params The page parameters (limit and position).
   * @throws {AppError} `SERVICE_UNAVAILABLE` when the read exceeds its time limit.
   */
  find(principal: AuthPrincipal, access: GroupAccess, filter: Filter<Document>, params: ListParams): Promise<Document[]>;
  /**
   * How many logs a query has, counted up to `cap + 1`.
   *
   * @param principal The authenticated caller.
   * @param access Verified access to the group.
   * @param filter The perimeter and the filters, from `roomsLogFilter`.
   * @param cap The largest count that matters.
   * @throws {AppError} `SERVICE_UNAVAILABLE` when the read exceeds its time limit.
   */
  count(principal: AuthPrincipal, access: GroupAccess, filter: Filter<Document>, cap: number): Promise<number>;
  /**
   * The logs of a query, oldest first, read through one database cursor and handed out in batches: the export never holds more than a batch in memory, and closes the cursor when the consumer stops.
   *
   * @param principal The authenticated caller.
   * @param access Verified access to the group.
   * @param filter The perimeter and the filters, from `roomsLogFilter`.
   * @param limit The most logs to read.
   * @param batchRows How many logs a batch holds (and the batch size of the cursor).
   * @throws {AppError} `SERVICE_UNAVAILABLE` when a read exceeds its time limit.
   */
  stream(principal: AuthPrincipal, access: GroupAccess, filter: Filter<Document>, limit: number, batchRows: number): AsyncGenerator<Document[]>;
  /**
   * The names of the operators of some logs, read from the users of the group (a user of another group is not found).
   *
   * @param principal The authenticated caller.
   * @param access Verified access to the group.
   * @param ids The users, at most a batch; none gives no names without a read.
   * @returns The name (first name and surname in clear, else the user name) by hexadecimal id; a user that does not exist, or has no name, is absent.
   * @throws {AppError} `SERVICE_UNAVAILABLE` when the read exceeds its time limit.
   */
  operators(principal: AuthPrincipal, access: GroupAccess, ids: readonly ObjectId[]): Promise<Map<string, string>>;
  /**
   * The places of a group with the names of their rooms, from the copies (trashed places included).
   *
   * @param principal The authenticated caller.
   * @param access Verified access to the group.
   * @param ids The places, at most a batch; none gives none without a read.
   * @throws {AppError} `SERVICE_UNAVAILABLE` when the read exceeds its time limit.
   */
  places(principal: AuthPrincipal, access: GroupAccess, ids: readonly ObjectId[]): Promise<Document[]>;
  /**
   * The names of some companies of the group, from the copies (trashed companies included).
   *
   * @param principal The authenticated caller.
   * @param access Verified access to the group.
   * @param ids The companies, at most a batch; none gives none without a read.
   * @returns The name (trimmed and cut to the length of the other names) by hexadecimal id; a company that does not exist, or has no name, is absent.
   * @throws {AppError} `SERVICE_UNAVAILABLE` when the read exceeds its time limit.
   */
  companies(principal: AuthPrincipal, access: GroupAccess, ids: readonly ObjectId[]): Promise<Map<string, string>>;
}

/**
 * Builds the repository of the rooms log. The `logs_rooms` collection of a group database is read through the verified group access; every read has a time limit and a bound, and the projection is a fixed allowlist applied right after
 * the match (before the blocking sort of the export, so the sort never holds a whole bill): the whole bill of the point of sale (up to some megabytes) never leaves the database. The collection is never written, and no index is created on it here.
 *
 * @param databases Database accessor.
 */
export function createRoomsLogRepository(databases: Databases): RoomsLogRepository {
  const logs = (principal: AuthPrincipal, access: GroupAccess) => groupDatabaseFor(principal, access, databases).collection('logs_rooms');
  return {
    find: (principal, access, filter, params) => bounded(() => logs(principal, access).aggregate(listPipeline(filter, params, ROOMS_LOG_LIST, ROOMS_LOG_PROJECTION), { maxTimeMS: LIST_MAX_TIME_MS }).toArray()),

    count: (principal, access, filter, cap) => bounded(() => logs(principal, access).countDocuments(filter, { limit: cap + 1, maxTimeMS: LIST_MAX_TIME_MS })),

    stream: async function* (principal, access, filter, limit, batchRows) {
      const cursor = logs(principal, access).aggregate([{ $match: filter }, { $project: { ...ROOMS_LOG_PROJECTION } }, { $sort: { date: 1, _id: 1 } }, { $limit: limit }], { batchSize: batchRows, allowDiskUse: true, maxTimeMS: ROOMS_LOG_EXPORT_MAX_TIME_MS });
      const iterator = cursor[Symbol.asyncIterator]();
      try {
        let batch: Document[] = [];
        for (;;) {
          const step = await bounded(() => iterator.next());
          if (step.done === true) {
            break;
          }
          batch.push(step.value as Document);
          if (batch.length >= batchRows) {
            yield batch;
            batch = [];
          }
        }
        if (batch.length > 0) {
          yield batch;
        }
      } finally {
        await cursor.close();
      }
    },

    operators: async (principal, access, ids) => {
      if (ids.length === 0) {
        return new Map();
      }
      assertVerifiedGroupAccess(principal, access);
      const found = await bounded(() => databases.common().collection('users').find({ _id: { $in: [...ids] }, groupId: access.groupId }, { projection: { name: 1, surname: 1, userName: 1 }, limit: ids.length, maxTimeMS: LIST_MAX_TIME_MS }).toArray());
      const names = found.map((user): [string, string] => [(user['_id'] as ObjectId).toHexString(), `${clearText(user['name'])} ${clearText(user['surname'])}`.trim() || clearText(user['userName'])]);
      return new Map(names.filter(([, name]) => name !== ''));
    },

    places: (principal, access, ids) => (ids.length === 0 ? Promise.resolve([]) : readPlaceRooms(principal, access, databases, ids)),

    companies: async (principal, access, ids) => {
      if (ids.length === 0) {
        return new Map();
      }
      const found = await bounded(() => groupMirror(principal, access, databases, 'companies').find({ _id: { $in: [...ids] } }, { projection: { name: 1 }, limit: ids.length, maxTimeMS: LIST_MAX_TIME_MS }));
      return new Map(
        found.flatMap((company): Array<[string, string]> => {
          const name = textOf(company['name'], ROOMS_LOG_MAX_NAME_LENGTH);
          return name === null ? [] : [[(company['_id'] as ObjectId).toHexString(), name]];
        }),
      );
    },
  };
}
