import { ObjectId } from 'mongodb';
import type { Document, Filter } from 'mongodb';
import { indexedText } from '../../db/indexed-text.ts';
import { ROOMS_OWNED_FIELDS } from '../../db/collections.ts';
import type { Databases } from '../../db/databases.ts';
import { LIST_MAX_TIME_MS } from '../../shared/http/list.ts';
import { bounded } from '../../shared/security/scope/bounded.ts';
import { groupDatabaseFor } from '../../shared/security/scope/group-access.ts';
import type { GroupAccess } from '../../shared/security/scope/group-access.ts';
import type { ScopeHolder } from '../../shared/security/scope/principal.ts';
import { either } from '../sales/sales.filters.ts';
import { RECOVERY_PROJECTION, tableStateKey } from './store-table-states.document.ts';

/** The reads and writes of the state of the tables of one point of sale, always in the group database of the verified access and always bound to the point of sale. Built over a database accessor: the real one, or the one bound to a transaction. */
export interface StoreTableStatesRepository {
  /** The instant of the write of the bill of a point of sale with a key (`floodCloud.savedAt`), `null` when this backend never wrote it there (a bill with the key but of another point of sale does not count). */
  findSavedAt(caller: ScopeHolder, access: GroupAccess, placeId: ObjectId, key: string): Promise<number | null>;
  /** Deletes the bills of the legacy of a table of a point of sale (the ones without a text `floodCloud.key`, the point of sale as an `ObjectId` or as text); returns how many. */
  deleteLegacy(caller: ScopeHolder, access: GroupAccess, placeId: ObjectId, tableId: string): Promise<number>;
  /** How many bills a point of sale has, counted up to `limit`. */
  count(caller: ScopeHolder, access: GroupAccess, placeId: ObjectId, limit: number): Promise<number>;
  /** Writes the bill of a point of sale with a key, replacing the one there is (the `_id` is kept) or creating it, and moves `floodCloud.rev` one up in the same atomic write (a new bill starts at 1); a bill with the key but of another point of sale is never replaced (the unique index refuses the creation). @throws {Error} When the document has a field this backend does not own. */
  replace(caller: ScopeHolder, access: GroupAccess, placeId: ObjectId, key: string, document: Document): Promise<void>;
  /** A page of the bills of a point of sale in the order of their `_id`, after `after`, read with the projection of the recovery: at most `limit` documents. */
  list(caller: ScopeHolder, access: GroupAccess, placeId: ObjectId, after: ObjectId | null, limit: number): Promise<Document[]>;
  /** Deletes every bill of a table of a point of sale, new and of the legacy, and the bill that carries the key of the table of this point of sale whatever its `placeId` says; returns how many. */
  remove(caller: ScopeHolder, access: GroupAccess, placeId: ObjectId, tableId: string): Promise<number>;
}

/** The bills of a table of a point of sale: the point of sale as an `ObjectId` or as text (the legacy has both) and the id of the table. The only filter of a deletion, so it can never lack the point of sale. */
const tableFilter = (placeId: ObjectId, tableId: string): Filter<Document> => ({ placeId: either(placeId), 'table.originalTable.id': tableId });

/**
 * Builds the repository of the state of the tables. Every read has a time limit and a bound, a read returns the allowlist of the fields and nothing else, and a write names only the fields this backend owns (`ROOMS_OWNED_FIELDS`).
 *
 * @param databases Database accessor: the real one, or the one bound to the session of a transaction (`sessionDatabases`).
 */
export function createStoreTableStatesRepository(databases: Databases): StoreTableStatesRepository {
  const rooms = (caller: ScopeHolder, access: GroupAccess) => groupDatabaseFor(caller, access, databases).collection('rooms');
  return {
    findSavedAt: async (caller, access, placeId, key) => {
      const found = await bounded(() => rooms(caller, access).findOne({ placeId: either(placeId), 'floodCloud.key': indexedText(key) }, { projection: { 'floodCloud.savedAt': 1 }, maxTimeMS: LIST_MAX_TIME_MS }));
      const savedAt = (found?.['floodCloud'] as { readonly savedAt?: unknown } | undefined)?.savedAt;
      return typeof savedAt === 'number' ? savedAt : null;
    },

    deleteLegacy: async (caller, access, placeId, tableId) => (await bounded(() => rooms(caller, access).deleteMany({ ...tableFilter(placeId, tableId), 'floodCloud.key': { $not: { $type: 'string' } } }, { maxTimeMS: LIST_MAX_TIME_MS }))).deletedCount,

    count: (caller, access, placeId, limit) => bounded(() => rooms(caller, access).countDocuments({ placeId: either(placeId) }, { limit, maxTimeMS: LIST_MAX_TIME_MS })),

    replace: async (caller, access, placeId, key, document) => {
      const stray = Object.keys(document).filter((name) => !ROOMS_OWNED_FIELDS.includes(name));
      if (stray.length > 0) {
        throw new Error(`The state of the tables does not own the field ${stray[0]!}`);
      }
      // One pipeline update, so the revision moves in the same atomic write that replaces the bill: the `_id` it already has, the new fields and `floodCloud` with `rev` one more than the stored one (1 for a bill that is created or has none). Every value is a `$literal`, so nothing of the bill is read as an expression; a value that is `undefined` is left out (the driver would write it as `null`, and the replacement it stands for has no such field).
      const { floodCloud, ...rest } = document;
      const literals = (record: Document): Document => Object.fromEntries(Object.entries(record).filter(([, value]) => value !== undefined).map(([name, value]) => [name, { $literal: value }]));
      const rev = { $cond: [{ $isNumber: '$floodCloud.rev' }, { $add: ['$floodCloud.rev', 1] }, 1] };
      await rooms(caller, access).updateOne({ placeId: either(placeId), 'floodCloud.key': indexedText(key) }, [{ $replaceWith: { _id: '$_id', ...literals(rest), floodCloud: { ...literals(floodCloud as Document), rev } } }], { upsert: true });
    },

    list: (caller, access, placeId, after, limit) =>
      bounded(() =>
        rooms(caller, access)
          .find({ $and: [{ placeId: either(placeId) }, { _id: after === null ? { $type: 'objectId' } : { $gt: after } }] }, { projection: { ...RECOVERY_PROJECTION }, sort: { _id: 1 }, limit, allowDiskUse: true, maxTimeMS: LIST_MAX_TIME_MS })
          .toArray(),
      ),

    remove: async (caller, access, placeId, tableId) => (await bounded(() => rooms(caller, access).deleteMany({ $or: [tableFilter(placeId, tableId), { 'floodCloud.key': indexedText(tableStateKey(placeId, tableId)) }] }, { maxTimeMS: LIST_MAX_TIME_MS }))).deletedCount,
  };
}
