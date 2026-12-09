import type { Document, Filter, ObjectId } from 'mongodb';
import { groupMirror } from '../../shared/security/scope/group-mirror.ts';
import { CLOSURES_CSV_PROJECTION } from './pos-records.csv.ts';
import type { Databases } from '../../db/databases.ts';
import { LIST_MAX_TIME_MS } from '../../shared/http/list.ts';
import { bounded } from '../../shared/security/scope/bounded.ts';
import { groupDatabaseFor } from '../../shared/security/scope/group-access.ts';
import type { GroupAccess } from '../../shared/security/scope/group-access.ts';
import type { AuthPrincipal } from '../../shared/security/scope/principal.ts';
import { readOperatorNames } from './pos-records.operators.ts';
import type { PosRecordSpec } from './pos-records.kinds.ts';

/** The reads of the closures, shifts and work shifts of a group (the legacy owns them: the backoffice never writes one) and the names of the users who made them. */
export interface PosRecordsRepository {
  /**
   * A page of records, the newest first (by the date of the kind, then by id).
   *
   * @param principal The authenticated caller.
   * @param access Verified access to the group.
   * @param spec The kind of record.
   * @param filter The perimeter, the filters and the position of the page, from `recordsFilter`.
   * @param projection The fields to read.
   * @param limit How many records to read.
   * @throws {AppError} `SERVICE_UNAVAILABLE` when the read exceeds its time limit.
   */
  find(principal: AuthPrincipal, access: GroupAccess, spec: PosRecordSpec, filter: Filter<Document>, projection: Readonly<Record<string, 1>>, limit: number): Promise<Document[]>;
  /**
   * One record.
   *
   * @param principal The authenticated caller.
   * @param access Verified access to the group.
   * @param spec The kind of record.
   * @param filter The perimeter and the id.
   * @param projection The fields to read.
   * @returns The stored record, or `null` when none matches.
   * @throws {AppError} `SERVICE_UNAVAILABLE` when the read exceeds its time limit.
   */
  findOne(principal: AuthPrincipal, access: GroupAccess, spec: PosRecordSpec, filter: Filter<Document>, projection: Readonly<Record<string, 1>>): Promise<Document | null>;
  /**
   * The names of the users of a page of records, read from the users of the group (a user of another group is not found).
   *
   * @param access Verified access to the group.
   * @param ids The users, at most a page; none gives no names without a read.
   * @returns The name (first name and surname in clear, else the user name) by hexadecimal id; a user that does not exist, or has no name, is absent.
   * @throws {AppError} `SERVICE_UNAVAILABLE` when the read exceeds its time limit.
   */
  operators(access: GroupAccess, ids: readonly ObjectId[]): Promise<Map<string, string>>;
  /**
   * A batch of closures for the CSV export, the newest first (by date, then by id), with the fields of the file only.
   *
   * @param principal The authenticated caller.
   * @param access Verified access to the group.
   * @param filter The perimeter, the filters and the position of the batch, from `recordsFilter`.
   * @param limit How many closures to read.
   * @throws {AppError} `SERVICE_UNAVAILABLE` when the read exceeds its time limit.
   */
  exportClosures(principal: AuthPrincipal, access: GroupAccess, filter: Filter<Document>, limit: number): Promise<Document[]>;
  /**
   * How many closures a filter matches, counting no more than `cap + 1`.
   *
   * @param principal The authenticated caller.
   * @param access Verified access to the group.
   * @param filter The perimeter and the filters.
   * @param cap The largest number the caller accepts.
   * @throws {AppError} `SERVICE_UNAVAILABLE` when the read exceeds its time limit.
   */
  countClosures(principal: AuthPrincipal, access: GroupAccess, filter: Filter<Document>, cap: number): Promise<number>;
  /**
   * The names of the companies and places of a batch (the copies of the common database).
   *
   * @param principal The authenticated caller.
   * @param access Verified access to the group.
   * @param ids The ids of a batch; none gives no names without a read.
   * @throws {AppError} `SERVICE_UNAVAILABLE` when the read exceeds its time limit.
   */
  names(principal: AuthPrincipal, access: GroupAccess, ids: { readonly companies: readonly ObjectId[]; readonly places: readonly ObjectId[] }): Promise<{ readonly companies: Map<string, string>; readonly places: Map<string, string> }>;
}

/**
 * Builds the repository. Every read has a time limit and a bound and uses a fixed projection; nothing is written here.
 *
 * @param databases Database accessor.
 */
export function createPosRecordsRepository(databases: Databases): PosRecordsRepository {
  return {
    find: (principal, access, spec, filter, projection, limit) =>
      bounded(() => groupDatabaseFor(principal, access, databases).collection(spec.collection).find(filter, { projection: { ...projection }, sort: { [spec.dateField]: -1, _id: -1 }, limit, maxTimeMS: LIST_MAX_TIME_MS }).toArray()),

    findOne: (principal, access, spec, filter, projection) =>
      bounded(() => groupDatabaseFor(principal, access, databases).collection(spec.collection).findOne(filter, { projection: { ...projection }, maxTimeMS: LIST_MAX_TIME_MS })),

    operators: (access, ids) => readOperatorNames(databases, access, ids),

    exportClosures: (principal, access, filter, limit) =>
      bounded(() => groupDatabaseFor(principal, access, databases).collection('pos_clousures').find(filter, { projection: { ...CLOSURES_CSV_PROJECTION }, sort: { date: -1, _id: -1 }, limit, maxTimeMS: LIST_MAX_TIME_MS }).toArray()),

    countClosures: (principal, access, filter, cap) => bounded(() => groupDatabaseFor(principal, access, databases).collection('pos_clousures').countDocuments(filter, { limit: cap + 1, maxTimeMS: LIST_MAX_TIME_MS })),

    names: async (principal, access, ids) => {
      const mirrored = async (collection: 'companies' | 'places', wanted: readonly ObjectId[]): Promise<Map<string, string>> => {
        if (wanted.length === 0) {
          return new Map();
        }
        const found = await bounded(() => groupMirror(principal, access, databases, collection).find({ _id: { $in: [...wanted] } }, { projection: { name: 1 }, limit: wanted.length, maxTimeMS: LIST_MAX_TIME_MS }));
        return new Map(found.flatMap((entry) => (typeof entry['name'] === 'string' && entry['name'] !== '' ? [[(entry['_id'] as ObjectId).toHexString(), entry['name']] as [string, string]] : [])));
      };
      const [companies, places] = await Promise.all([mirrored('companies', ids.companies), mirrored('places', ids.places)]);
      return { companies, places };
    },
  };
}
