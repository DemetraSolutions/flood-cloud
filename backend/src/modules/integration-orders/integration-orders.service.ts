import type { Document, ObjectId } from 'mongodb';
import type { PageInfo } from '../../shared/http/envelope.ts';
import { AppError } from '../../shared/http/errors.ts';
import { listParamsOf, pageOf } from '../../shared/http/list.ts';
import type { GroupAccess } from '../../shared/security/scope/group-access.ts';
import type { AuthPrincipal } from '../../shared/security/scope/principal.ts';
import { isPublicOrder } from '../public-orders/public-orders.origin.ts';
import type { StoreEventsRepository } from '../store-events/store-events.repository.ts';
import type { UsersRepository } from '../users/users.repository.ts';
import { INTEGRATION_ORDERS_LIST, integrationOrderFilter, integrationOrdersFilter } from './integration-orders.filters.ts';
import { integrationOrderDetail, integrationOrderRow, placeIdsOf, productIdsOf } from './integration-orders.mapper.ts';
import type { IntegrationOrderDetail, IntegrationOrderRow, PublicReadContext } from './integration-orders.mapper.ts';
import type { IntegrationOrdersRepository } from './integration-orders.repository.ts';
import type { IntegrationOrdersQuery } from './integration-orders.schemas.ts';

/** One page of orders. */
export interface IntegrationOrdersPage {
  readonly items: IntegrationOrderRow[];
  readonly page: PageInfo;
}

/** Business rules of the orders of the integrations for the backoffice: a read only view of what the providers hand to the points of sale. */
export interface IntegrationOrdersService {
  /**
   * A page of the orders the caller may read, the newest first by default. The perimeter of the role is applied by the server; a place or company of the filters outside it gives an empty page.
   *
   * @param principal The authenticated caller (the route already requires `integrationOrders:read`).
   * @param access Verified access to the group.
   * @param query Validated query.
   * @throws {AppError} `VALIDATION_ERROR` on `cursor`/`format`; `SERVICE_UNAVAILABLE` on a read that exceeds its time limit.
   */
  list(principal: AuthPrincipal, access: GroupAccess, query: IntegrationOrdersQuery): Promise<IntegrationOrdersPage>;
  /**
   * One order with its customer, lines (names from the catalog), payments and what the store did with it.
   *
   * @param principal The authenticated caller.
   * @param access Verified access to the group.
   * @param id Id of the order.
   * @throws {AppError} `NOT_FOUND` when the order does not exist, is of another group or is outside the perimeter of the caller; `SERVICE_UNAVAILABLE` on a read that exceeds its time limit.
   */
  get(principal: AuthPrincipal, access: GroupAccess, id: ObjectId): Promise<IntegrationOrderDetail>;
}

/** Dependencies of {@link createIntegrationOrdersService}. */
export interface IntegrationOrdersDeps {
  readonly repository: IntegrationOrdersRepository;
  /** The user, for his language (the names of the products are shown in it). */
  readonly users: Pick<UsersRepository, 'findById'>;
  /** The presence of the servers of the points of sale: what an order of the public API needs to say whether the store has it. */
  readonly events: Pick<StoreEventsRepository, 'presences'>;
  /** Clock in epoch milliseconds. */
  readonly now: () => number;
}

/**
 * Builds the service of the orders of the integrations.
 *
 * @param deps Repository, users, presences of the servers and clock.
 */
export function createIntegrationOrdersService(deps: IntegrationOrdersDeps): IntegrationOrdersService {
  const { repository, users, events } = deps;
  /** What the orders of the public API among some documents need: one read of the presences, for the places of those orders only (never for a page without one). */
  const contextOf = async (documents: readonly Document[]): Promise<PublicReadContext> => {
    const placeIds = placeIdsOf(documents.filter(isPublicOrder));
    const presences = placeIds.length === 0 ? [] : await events.presences(placeIds);
    return { nowMs: deps.now(), ackedSeqs: new Map(presences.map((presence) => [presence.placeId.toHexString(), presence.ackedSeq])) };
  };
  return {
    list: async (principal, access, query) => {
      const params = listParamsOf(query, INTEGRATION_ORDERS_LIST);
      const companyPlaces = query.companyId === undefined ? null : await repository.companyPlaceIds(principal, access, query.companyId);
      const documents = await repository.find(principal, access, integrationOrdersFilter(principal.scope, query, companyPlaces), params);
      const { items, page } = pageOf(documents, params);
      const [places, context] = await Promise.all([repository.placeNames(principal, access, placeIdsOf(items)), contextOf(items)]);
      return { items: items.map((document) => integrationOrderRow(document, places, context)), page };
    },

    get: async (principal, access, id) => {
      const document = await repository.findOne(principal, access, integrationOrderFilter(principal.scope, id));
      if (document === null) {
        throw new AppError('NOT_FOUND');
      }
      const [places, names, user, context] = await Promise.all([
        repository.placeNames(principal, access, placeIdsOf([document])),
        repository.productNames(principal, access, productIdsOf(document)),
        users.findById(principal.userId),
        contextOf([document]),
      ]);
      return integrationOrderDetail(document, places, names, user?.user.language ?? null, context);
    },
  };
}
