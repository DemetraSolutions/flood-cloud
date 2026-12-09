import type { ObjectId } from 'mongodb';
import { actorOf } from '../../shared/activity-log/actor.ts';
import type { ActivityLog } from '../../shared/activity-log/activity-log.ts';
import type { ClientContext } from '../../shared/http/client-context.ts';
import type { PageInfo } from '../../shared/http/envelope.ts';
import { AppError } from '../../shared/http/errors.ts';
import { listParamsOf, pageOf } from '../../shared/http/list.ts';
import type { GroupAccess } from '../../shared/security/scope/group-access.ts';
import type { AuthPrincipal } from '../../shared/security/scope/principal.ts';
import { placeInScope } from '../../shared/security/scope/scope-filters.ts';
import { tableStateFilter, tableStatesFilter, TABLE_STATES_LIST } from './table-states.filters.ts';
import { operatorIdsOf, placeIdsOf, placesIndex, rounded, tableStateDetail, tableStateRow } from './table-states.mapper.ts';
import type { TableStateDetail, TableStateRow } from './table-states.mapper.ts';
import type { TableStatesRepository } from './table-states.repository.ts';
import type { TableStatesQuery, TableStatesSummaryQuery } from './table-states.schemas.ts';
import { idOf } from '../sales/sales.mapper.ts';

/** One page of open bills. */
export interface TableStatesPage {
  readonly items: TableStateRow[];
  readonly page: PageInfo;
}

/** What a set of open bills adds up to, rounded to two decimals. */
export interface TableStatesSummary {
  /** The covers of the bills (the seats taken). */
  readonly covers: number;
  /** What the bills add up to. */
  readonly total: number;
}

/** Business rules of the state of the tables: a read only view of the open bills the point of sale keeps, and the cleaning of the bills of one place. */
export interface TableStatesService {
  /**
   * A page of the open bills the caller may read, in the order asked (by table name, the default, or by total). The perimeter of the role is always applied by the server; a company or a place of the filters outside it gives an empty page.
   *
   * @param principal The authenticated caller (the route already requires `tableStates:read`).
   * @param access Verified access to the group.
   * @param query Validated query.
   * @throws {AppError} `VALIDATION_ERROR` on `cursor`/`format` for a cursor this server did not issue for this order; `SERVICE_UNAVAILABLE` on a read that exceeds its time limit.
   */
  list(principal: AuthPrincipal, access: GroupAccess, query: TableStatesQuery): Promise<TableStatesPage>;
  /**
   * The covers and the amount of all the bills of the same filters, inside the perimeter of the caller.
   *
   * @param principal The authenticated caller.
   * @param access Verified access to the group.
   * @param query Validated filters.
   * @throws {AppError} `SERVICE_UNAVAILABLE` on a read that exceeds its time limit.
   */
  summary(principal: AuthPrincipal, access: GroupAccess, query: TableStatesSummaryQuery): Promise<TableStatesSummary>;
  /**
   * One open bill with its lines, the operator and the name of the customer.
   *
   * @param principal The authenticated caller.
   * @param access Verified access to the group.
   * @param id Id of the bill (the `_id` of the document, which the legacy `sync-status` creates again at every synchronization).
   * @throws {AppError} `NOT_FOUND` when the bill does not exist, is of another group or is outside the perimeter of the caller; `SERVICE_UNAVAILABLE` on a read that exceeds its time limit.
   */
  get(principal: AuthPrincipal, access: GroupAccess, id: ObjectId): Promise<TableStateDetail>;
  /**
   * Deletes the open bills of one place and records it in the activity log.
   *
   * @param principal The authenticated caller (the route already requires `tableStates:clear` and the confirmation).
   * @param access Verified access to the group.
   * @param placeId The place; it must exist in the group and be inside the perimeter of the caller (a place in the trash may be cleaned).
   * @param client Client context, for the activity log.
   * @throws {AppError} `NOT_FOUND` when the place does not exist, is of another group or is outside the perimeter of the caller; `SERVICE_UNAVAILABLE` on a read or a deletion that exceeds its time limit (a deletion cut short is recorded in the activity log with the outcome `failure` first).
   */
  clear(principal: AuthPrincipal, access: GroupAccess, placeId: ObjectId, client: ClientContext): Promise<void>;
}

/** Dependencies of {@link createTableStatesService}. */
export interface TableStatesDeps {
  readonly repository: TableStatesRepository;
  readonly activityLog: ActivityLog;
}

/**
 * Builds the service of the state of the tables.
 *
 * @param deps Repository and activity log.
 */
export function createTableStatesService(deps: TableStatesDeps): TableStatesService {
  const { repository, activityLog } = deps;
  return {
    list: async (principal, access, query) => {
      const params = listParamsOf(query, TABLE_STATES_LIST);
      const documents = await repository.find(principal, access, tableStatesFilter(principal.scope, query), params);
      const { items, page } = pageOf(documents, params);
      const places = placesIndex(await repository.places(principal, access, placeIdsOf(items)));
      return { items: items.map((document) => tableStateRow(document, places)), page };
    },

    summary: async (principal, access, query) => {
      const { covers, total } = await repository.totals(principal, access, tableStatesFilter(principal.scope, query));
      return { covers: rounded(covers), total: rounded(total) };
    },

    get: async (principal, access, id) => {
      const document = await repository.findOne(principal, access, tableStateFilter(principal.scope, id));
      if (document === null) {
        throw new AppError('NOT_FOUND');
      }
      const [places, operators] = await Promise.all([repository.places(principal, access, placeIdsOf([document])), repository.operators(access, operatorIdsOf([document]))]);
      return tableStateDetail(document, placesIndex(places), operators);
    },

    clear: async (principal, access, placeId, client) => {
      const [place] = await repository.places(principal, access, [placeId]);
      // A place that does not exist, belongs to another group or is outside the perimeter of the caller gives the same answer.
      if (place === undefined || !placeInScope(principal.scope, placeId, place['companyId'])) {
        throw new AppError('NOT_FOUND');
      }
      let deleted: number;
      try {
        deleted = await repository.clear(principal, access, placeId);
      } catch (error) {
        // A cleaning cut short by the time limit may have deleted part of the bills: it is recorded, without a count, and the error goes on.
        if (error instanceof AppError && error.code === 'SERVICE_UNAVAILABLE') {
          await activityLog.record({
            category: 'data',
            action: 'tableStates.cleared',
            outcome: 'failure',
            actor: actorOf(principal),
            groupId: access.groupId,
            resource: { type: 'place', id: placeId.toHexString() },
            requestId: client.requestId,
            ...(client.ip === null ? {} : { ip: client.ip }),
            metadata: { placeId: placeId.toHexString(), companyId: idOf(place['companyId']) },
          });
        }
        throw error;
      }
      await activityLog.record({
        category: 'data',
        action: 'tableStates.cleared',
        outcome: 'success',
        actor: actorOf(principal),
        groupId: access.groupId,
        resource: { type: 'place', id: placeId.toHexString() },
        requestId: client.requestId,
        ...(client.ip === null ? {} : { ip: client.ip }),
        metadata: { placeId: placeId.toHexString(), companyId: idOf(place['companyId']), deleted },
      });
    },
  };
}
