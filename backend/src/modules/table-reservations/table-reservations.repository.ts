import type { ObjectId } from 'mongodb';
import type { Document, Filter } from 'mongodb';
import type { Databases } from '../../db/databases.ts';
import { LIST_MAX_TIME_MS, listPipeline } from '../../shared/http/list.ts';
import type { ListParams } from '../../shared/http/list.ts';
import { bounded } from '../../shared/security/scope/bounded.ts';
import { groupDatabaseFor } from '../../shared/security/scope/group-access.ts';
import type { GroupAccess } from '../../shared/security/scope/group-access.ts';
import { groupMirror, readPlaceRoomTables } from '../../shared/security/scope/group-mirror.ts';
import type { AuthPrincipal } from '../../shared/security/scope/principal.ts';
import { TABLE_RESERVATIONS_LIST } from './table-reservations.filters.ts';
import { DETAIL_PROJECTION, ROW_PROJECTION, SEATS_EXPRESSION } from './table-reservations.projection.ts';

/** Most places of one company the filter `companyId` resolves (a company with more has the rest left out of that filter). */
export const TABLE_RESERVATIONS_MAX_COMPANY_PLACES = 1000;

/** What the reservations of a query add up to. */
export interface TableReservationsTotals {
  /** How many reservations. */
  readonly count: number;
  /** The sum of their seats (a value that is not a finite number counts as `0`). */
  readonly seats: number;
}

/** The reads of the table reservations of a group (the legacy and the providers own the documents; nothing is ever written). */
export interface TableReservationsRepository {
  /**
   * A page of reservations in the order of the list, one more than the page when another follows (to be cut with `pageOf`).
   *
   * @param principal The authenticated caller.
   * @param access Verified access to the group.
   * @param filter The perimeter and the filters, from `tableReservationsFilter`.
   * @param params The page parameters (limit, order and position).
   * @throws {AppError} `SERVICE_UNAVAILABLE` when the read exceeds its time limit.
   */
  find(principal: AuthPrincipal, access: GroupAccess, filter: Filter<Document>, params: ListParams): Promise<Document[]>;
  /**
   * How many reservations a query finds and what their seats add up to, in one aggregation.
   *
   * @param principal The authenticated caller.
   * @param access Verified access to the group.
   * @param filter The perimeter and the filters, from `tableReservationsFilter`.
   * @throws {AppError} `SERVICE_UNAVAILABLE` when the read exceeds its time limit.
   */
  totals(principal: AuthPrincipal, access: GroupAccess, filter: Filter<Document>): Promise<TableReservationsTotals>;
  /**
   * One reservation with the fields of the detail (never the whole document).
   *
   * @param principal The authenticated caller.
   * @param access Verified access to the group.
   * @param filter The perimeter and the id, from `tableReservationFilter`.
   * @returns The reservation reduced to the projection of the detail, or `null` when none matches.
   * @throws {AppError} `SERVICE_UNAVAILABLE` when the read exceeds its time limit.
   */
  findOne(principal: AuthPrincipal, access: GroupAccess, filter: Filter<Document>): Promise<Document | null>;
  /**
   * The places of a group with the names of their rooms and tables, from the copies (trashed places included).
   *
   * @param principal The authenticated caller.
   * @param access Verified access to the group.
   * @param ids The places, at most a page; none gives none without a read.
   * @throws {AppError} `SERVICE_UNAVAILABLE` when the read exceeds its time limit.
   */
  places(principal: AuthPrincipal, access: GroupAccess, ids: readonly ObjectId[]): Promise<Document[]>;
  /**
   * The ids of the places of a company in the group, from the copies (trashed places included), at most {@link TABLE_RESERVATIONS_MAX_COMPANY_PLACES}; a company that does not exist in the group, or has no place, gives none.
   *
   * @param principal The authenticated caller.
   * @param access Verified access to the group.
   * @param companyId The company.
   * @throws {AppError} `SERVICE_UNAVAILABLE` when the read exceeds its time limit.
   */
  companyPlaceIds(principal: AuthPrincipal, access: GroupAccess, companyId: ObjectId): Promise<ObjectId[]>;
}

/**
 * Builds the repository of the table reservations. The `table_reservation` collection of a group database is read through the verified group access; every read has a time limit and a bound, and the projections are fixed lists of fields, so the whole document
 * (the free form contact, the preferences) never leaves the database.
 *
 * @param databases Database accessor.
 */
export function createTableReservationsRepository(databases: Databases): TableReservationsRepository {
  const reservations = (principal: AuthPrincipal, access: GroupAccess) => groupDatabaseFor(principal, access, databases).collection('table_reservation');
  return {
    find: (principal, access, filter, params) => bounded(() => reservations(principal, access).aggregate(listPipeline(filter, params, TABLE_RESERVATIONS_LIST, ROW_PROJECTION), { maxTimeMS: LIST_MAX_TIME_MS }).toArray()),

    totals: async (principal, access, filter) => {
      const [found] = await bounded(() =>
        reservations(principal, access)
          .aggregate([{ $match: filter }, { $group: { _id: null, count: { $sum: 1 }, seats: { $sum: SEATS_EXPRESSION } } }], { maxTimeMS: LIST_MAX_TIME_MS })
          .toArray(),
      );
      return found === undefined ? { count: 0, seats: 0 } : { count: found['count'] as number, seats: found['seats'] as number };
    },

    findOne: async (principal, access, filter) => {
      const [found] = await bounded(() => reservations(principal, access).aggregate([{ $match: filter }, { $limit: 1 }, { $project: { ...DETAIL_PROJECTION } }], { maxTimeMS: LIST_MAX_TIME_MS }).toArray());
      return found ?? null;
    },

    places: (principal, access, ids) => (ids.length === 0 ? Promise.resolve([]) : readPlaceRoomTables(principal, access, databases, ids)),

    companyPlaceIds: async (principal, access, companyId) => {
      const found = await bounded(() =>
        groupMirror(principal, access, databases, 'places').find({ companyId }, { projection: { _id: 1 }, sort: { _id: 1 }, limit: TABLE_RESERVATIONS_MAX_COMPANY_PLACES, maxTimeMS: LIST_MAX_TIME_MS }),
      );
      return found.map((place) => place['_id'] as ObjectId);
    },
  };
}
