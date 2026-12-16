import type { Document, Filter, ObjectId } from 'mongodb';
import { indexedText } from '../../db/indexed-text.ts';
import type { Databases } from '../../db/databases.ts';
import { LIST_MAX_TIME_MS } from '../../shared/http/list.ts';
import { bounded } from '../../shared/security/scope/bounded.ts';
import { groupDatabaseFor } from '../../shared/security/scope/group-access.ts';
import type { GroupAccess } from '../../shared/security/scope/group-access.ts';
import type { ScopeHolder } from '../../shared/security/scope/principal.ts';
import { POS_RECORD_OWNED_FIELDS, POS_RECORD_SPECS } from '../pos-records/pos-records.kinds.ts';
import type { PosRecordKind } from '../pos-records/pos-records.kinds.ts';

/** The writes of the closures, shifts and work shifts of one point of sale, always in the group database of the verified access and always bound to a key that carries the point of sale. */
export interface StorePosRecordsRepository {
  /**
   * The record of a key, read with a projection, `null` when the key was never written (the records of the legacy have no key, so one of theirs is never found).
   *
   * @param caller The store.
   * @param access Verified access to the group.
   * @param kind The kind of record.
   * @param key The `floodCloud.key` (`<placeId>|<key of the request>`).
   * @param projection The fields to read (the fingerprint included).
   */
  findByKey(caller: ScopeHolder, access: GroupAccess, kind: PosRecordKind, key: string, projection: Readonly<Record<string, 1>>): Promise<Document | null>;
  /**
   * Inserts a whole record.
   *
   * @param caller The store.
   * @param access Verified access to the group.
   * @param kind The kind of record.
   * @param document The record, whose every field must be one the backend owns.
   * @returns The id of the new record.
   * @throws {MongoServerError} `11000` when the key exists already (a concurrent write of the same request made the record first).
   * @throws {Error} When the document has a field this backend does not own.
   */
  insert(caller: ScopeHolder, access: GroupAccess, kind: PosRecordKind, document: Document): Promise<ObjectId>;
  /**
   * Replaces a record that is still open with a new content, keeping its `_id`.
   *
   * @param caller The store.
   * @param access Verified access to the group.
   * @param kind The kind of record.
   * @param id The record.
   * @param key The key of the record: the replacement happens only if the record at that id carries it.
   * @param open The condition that says the record is still open (a closed one is never replaced).
   * @param document The whole new record, whose every field must be one the backend owns.
   * @returns `true` when the record was replaced, `false` when it is not there as open any more.
   * @throws {Error} When the document has a field this backend does not own.
   */
  replaceOpen(caller: ScopeHolder, access: GroupAccess, kind: PosRecordKind, id: ObjectId, key: string, open: Filter<Document>, document: Document): Promise<boolean>;
}

/** Refuses a document with a field the registry does not give this backend. */
function assertOwned(kind: PosRecordKind, document: Document): void {
  const stray = Object.keys(document).filter((name) => name !== '_id' && !POS_RECORD_OWNED_FIELDS[kind].includes(name));
  if (stray.length > 0) {
    throw new Error(`The ${kind} records do not own the field ${stray[0]!}`);
  }
}

/**
 * Builds the repository. A write names only the fields this backend owns (`POS_RECORD_OWNED_FIELDS`); a read has a time limit and a fixed projection.
 *
 * @param databases Database accessor.
 */
export function createStorePosRecordsRepository(databases: Databases): StorePosRecordsRepository {
  const collection = (caller: ScopeHolder, access: GroupAccess, kind: PosRecordKind) => groupDatabaseFor(caller, access, databases).collection(POS_RECORD_SPECS[kind].collection);
  return {
    findByKey: (caller, access, kind, key, projection) => bounded(() => collection(caller, access, kind).findOne({ 'floodCloud.key': indexedText(key) }, { projection: { ...projection }, maxTimeMS: LIST_MAX_TIME_MS })),

    insert: async (caller, access, kind, document) => {
      assertOwned(kind, document);
      return (await collection(caller, access, kind).insertOne(document)).insertedId;
    },

    replaceOpen: async (caller, access, kind, id, key, open, document) => {
      assertOwned(kind, document);
      return (await collection(caller, access, kind).replaceOne({ $and: [{ _id: id, 'floodCloud.key': key }, open] }, document)).modifiedCount === 1;
    },
  };
}
