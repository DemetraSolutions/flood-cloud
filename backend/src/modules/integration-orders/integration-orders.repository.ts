import type { Document, Filter, ObjectId } from 'mongodb';
import type { Databases } from '../../db/databases.ts';
import { LIST_MAX_TIME_MS, listPipeline } from '../../shared/http/list.ts';
import type { ListParams } from '../../shared/http/list.ts';
import { bounded } from '../../shared/security/scope/bounded.ts';
import { groupDatabaseFor } from '../../shared/security/scope/group-access.ts';
import type { GroupAccess } from '../../shared/security/scope/group-access.ts';
import { groupMirror } from '../../shared/security/scope/group-mirror.ts';
import type { AuthPrincipal } from '../../shared/security/scope/principal.ts';
import { INTEGRATION_ORDERS_LIST } from './integration-orders.filters.ts';
import { DETAIL_PROJECTION, ROW_PROJECTION } from './integration-orders.projection.ts';

/** Most places of one company a filter by company resolves (a company with more has the rest left out of that filter). */
export const COMPANY_PLACES_MAX = 1000;

/** The reads of the orders of the integrations of a group (the legacy owns the documents). */
export interface IntegrationOrdersRepository {
  /**
   * A page of orders in the order of the list, one more than the page when another follows (to be cut with `pageOf`).
   *
   * @param principal The authenticated caller.
   * @param access Verified access to the group.
   * @param filter The perimeter and the filters, from `integrationOrdersFilter`.
   * @param params The page parameters.
   * @throws {AppError} `SERVICE_UNAVAILABLE` when the read exceeds its time limit.
   */
  find(principal: AuthPrincipal, access: GroupAccess, filter: Filter<Document>, params: ListParams): Promise<Document[]>;
  /**
   * One order with the fields of the detail (never `requestRaw`).
   *
   * @param principal The authenticated caller.
   * @param access Verified access to the group.
   * @param filter The perimeter and the id, from `integrationOrderFilter`.
   * @returns The order, or `null` when none matches.
   * @throws {AppError} `SERVICE_UNAVAILABLE` when the read exceeds its time limit.
   */
  findOne(principal: AuthPrincipal, access: GroupAccess, filter: Filter<Document>): Promise<Document | null>;
  /**
   * The names of the places of a group, from the copies (trashed places included).
   *
   * @param principal The authenticated caller.
   * @param access Verified access to the group.
   * @param ids The places, at most a page; none gives none without a read.
   * @returns The name by hexadecimal id of the place; a place with no text name is absent.
   */
  placeNames(principal: AuthPrincipal, access: GroupAccess, ids: readonly ObjectId[]): Promise<Map<string, string>>;
  /**
   * The places of one company of the group, from the copies (a company of another group has none).
   *
   * @param principal The authenticated caller.
   * @param access Verified access to the group.
   * @param companyId The company.
   * @returns At most {@link COMPANY_PLACES_MAX} ids.
   */
  companyPlaceIds(principal: AuthPrincipal, access: GroupAccess, companyId: ObjectId): Promise<ObjectId[]>;
  /**
   * The `name` of the products of the catalog of the group, in one query.
   *
   * @param principal The authenticated caller.
   * @param access Verified access to the group.
   * @param ids The products; none gives none without a read.
   * @returns The `name` as stored (by language) by hexadecimal id.
   */
  productNames(principal: AuthPrincipal, access: GroupAccess, ids: readonly ObjectId[]): Promise<Map<string, unknown>>;
}

/**
 * Builds the repository of the orders of the integrations. Every read has a time limit and a bound, and the projections are fixed lists of fields.
 *
 * @param databases Database accessor.
 */
export function createIntegrationOrdersRepository(databases: Databases): IntegrationOrdersRepository {
  const orders = (principal: AuthPrincipal, access: GroupAccess) => groupDatabaseFor(principal, access, databases).collection('integration_orders');
  return {
    find: (principal, access, filter, params) => bounded(() => orders(principal, access).aggregate(listPipeline(filter, params, INTEGRATION_ORDERS_LIST, ROW_PROJECTION), { maxTimeMS: LIST_MAX_TIME_MS }).toArray()),

    findOne: async (principal, access, filter) => {
      const [found] = await bounded(() => orders(principal, access).aggregate([{ $match: filter }, { $limit: 1 }, { $project: { ...DETAIL_PROJECTION } }], { maxTimeMS: LIST_MAX_TIME_MS }).toArray());
      return found ?? null;
    },

    placeNames: async (principal, access, ids) => {
      if (ids.length === 0) {
        return new Map();
      }
      const found = await groupMirror(principal, access, databases, 'places').find({ _id: { $in: [...ids] } }, { projection: { _id: 1, name: 1 }, limit: ids.length });
      return new Map(found.flatMap((place): Array<[string, string]> => (typeof place['name'] === 'string' ? [[(place['_id'] as ObjectId).toHexString(), place['name']]] : [])));
    },

    companyPlaceIds: async (principal, access, companyId) => {
      const found = await groupMirror(principal, access, databases, 'places').find({ companyId }, { projection: { _id: 1 }, limit: COMPANY_PLACES_MAX });
      return found.map((place) => place['_id'] as ObjectId);
    },

    productNames: async (principal, access, ids) => {
      if (ids.length === 0) {
        return new Map();
      }
      const found = await bounded(() => groupDatabaseFor(principal, access, databases).collection('products').find({ _id: { $in: [...ids] } }, { projection: { name: 1 }, limit: ids.length, maxTimeMS: LIST_MAX_TIME_MS }).toArray());
      return new Map(found.map((product): [string, unknown] => [(product['_id'] as ObjectId).toHexString(), product['name']]));
    },
  };
}
