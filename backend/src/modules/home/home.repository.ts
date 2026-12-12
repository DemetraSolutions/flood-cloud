import type { Document, Filter, ObjectId } from 'mongodb';
import type { Databases } from '../../db/databases.ts';
import { LIST_MAX_TIME_MS } from '../../shared/http/list.ts';
import { bounded } from '../../shared/security/scope/bounded.ts';
import { groupDatabaseFor } from '../../shared/security/scope/group-access.ts';
import type { GroupAccess } from '../../shared/security/scope/group-access.ts';
import { MAX_LIST_GROUPS, countMirrorList, groupMirror } from '../../shared/security/scope/group-mirror.ts';
import type { MirrorCollection, MirrorListGroups } from '../../shared/security/scope/group-mirror.ts';
import type { AuthPrincipal } from '../../shared/security/scope/principal.ts';

/**
 * Reads only counts, for the counters of the home page. Every method takes a filter that the service built from the authentication of the caller with the scope functions of the lists (never from a client value), runs a
 * `countDocuments` bounded by the time limit of the lists and answers `503` when it is exceeded: a count that cannot be known is never a `0`.
 */
export interface HomeRepository {
  /** How many groups of `common.groups` match. */
  countGroups(filter: Filter<Document>): Promise<number>;
  /** The ids of the groups in the trash, at most {@link MAX_LIST_GROUPS} (more is a data problem and an error). */
  trashedGroupIds(): Promise<ObjectId[]>;
  /** How many copies of several groups match (see `countMirrorList`). */
  countCopies(name: MirrorCollection, groups: MirrorListGroups, excluding: readonly ObjectId[], filter: Filter<Document>): Promise<number>;
  /** How many copies of one verified group match. */
  countGroupCopies(principal: AuthPrincipal, access: GroupAccess, name: MirrorCollection, filter: Filter<Document>): Promise<number>;
  /** How many users of `common.users` match. */
  countUsers(filter: Filter<Document>): Promise<number>;
  /** How many dealers of the registry there are. */
  countDealers(): Promise<number>;
  /** How many fLite accounts match. */
  countFlite(filter: Filter<Document>): Promise<number>;
  /** How many documents of a collection of the database of a verified group match, counted up to `cap + 1`. */
  countGroupDocuments(principal: AuthPrincipal, access: GroupAccess, collection: 'products' | 'contacts', filter: Filter<Document>, cap: number): Promise<number>;
}

/**
 * Builds the repository of the counters.
 *
 * @param databases Database accessor.
 */
export function createHomeRepository(databases: Databases): HomeRepository {
  return {
    countGroups: (filter) => bounded(() => databases.common().collection('groups').countDocuments(filter, { maxTimeMS: LIST_MAX_TIME_MS })),

    trashedGroupIds: async () => {
      const found = await bounded(() => databases.common().collection('groups').find({ trash: true }, { projection: { _id: 1 }, limit: MAX_LIST_GROUPS + 1, maxTimeMS: LIST_MAX_TIME_MS }).toArray());
      if (found.length > MAX_LIST_GROUPS) {
        throw new Error(`More than ${String(MAX_LIST_GROUPS)} groups are in the trash`);
      }
      return found.map((group) => group['_id'] as ObjectId);
    },

    countCopies: (name, groups, excluding, filter) => countMirrorList(databases, name, groups, excluding, filter),

    countGroupCopies: (principal, access, name, filter) => bounded(() => groupMirror(principal, access, databases, name).countDocuments(filter)),

    countUsers: (filter) => bounded(() => databases.common().collection('users').countDocuments(filter, { maxTimeMS: LIST_MAX_TIME_MS })),

    countDealers: () => bounded(() => databases.common().collection('dealers').countDocuments({}, { maxTimeMS: LIST_MAX_TIME_MS })),

    countFlite: (filter) => bounded(() => databases.flite().collection('accounts').countDocuments(filter, { maxTimeMS: LIST_MAX_TIME_MS })),

    countGroupDocuments: (principal, access, collection, filter, cap) => {
      const db = groupDatabaseFor(principal, access, databases);
      // Literal names: the collection registry check requires every collection name to be a string literal.
      const documents = collection === 'products' ? db.collection('products') : db.collection('contacts');
      return bounded(() => documents.countDocuments(filter, { limit: cap + 1, maxTimeMS: LIST_MAX_TIME_MS }));
    },
  };
}
