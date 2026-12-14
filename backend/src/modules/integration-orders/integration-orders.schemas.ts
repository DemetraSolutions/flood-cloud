import { MAX_CURSOR_LENGTH } from '../../shared/http/list.ts';
import { enumOf, integerString, isoDate, object, objectId, optional, refine, string } from '../../shared/validation/schema.ts';
import type { Infer } from '../../shared/validation/schema.ts';
import { PUBLIC_ORDER_STATUSES } from '../public-orders/public-orders.states.ts';

/** Largest page of the orders of the integrations. */
export const INTEGRATION_ORDERS_MAX_LIMIT = 100;

/** The shape of the name of a provider and of the other short codes: lower case letters, digits, underscore and dash. */
export const PROVIDER_PATTERN = /^[a-z0-9_-]{1,40}$/;

/** The states an order can be filtered by, derived from its flags (`canceled`, then `received`, else `new`). */
export const ORDER_STATUSES = Object.freeze(['new', 'received', 'canceled'] as const);

/** A state of an order. */
export type OrderStatus = (typeof ORDER_STATUSES)[number];

/** The kinds of order: of a table (it has a `tableId`) or a delivery or take-away (it has not). */
export const ORDER_TYPES = Object.freeze(['table', 'delivery'] as const);

/** A kind of order. */
export type OrderType = (typeof ORDER_TYPES)[number];

/** The origins an order can be filtered by: only the public API (the others are told apart by their provider). */
export const ORDER_ORIGINS = Object.freeze(['public'] as const);

/** The orders of the list: the newest first (the default) or the oldest first, by the instant the order was inserted. */
export const INTEGRATION_ORDER_SORTS = Object.freeze(['-date', 'date'] as const);

/** The period runs forward: `to` is not before `from`. */
const periodOrdered = (value: { readonly from?: Date; readonly to?: Date }): string[] => (value.from !== undefined && value.to !== undefined && value.to.getTime() < value.from.getTime() ? ['to'] : []);

/** Query of `GET /v1/groups/{groupId}/integration-orders`: the filters, the order and the cursor pagination. Unknown parameters, and any operator, are refused. */
export const integrationOrdersQuery = refine(
  object({
    limit: optional(integerString({ min: 1, max: INTEGRATION_ORDERS_MAX_LIMIT })),
    cursor: optional(string({ min: 1, max: MAX_CURSOR_LENGTH, normalize: false })),
    sort: optional(enumOf(INTEGRATION_ORDER_SORTS)),
    companyId: optional(objectId()),
    placeId: optional(objectId()),
    provider: optional(string({ min: 1, max: 40, pattern: PROVIDER_PATTERN, normalize: false })),
    status: optional(enumOf(ORDER_STATUSES)),
    type: optional(enumOf(ORDER_TYPES)),
    origin: optional(enumOf(ORDER_ORIGINS)),
    publicStatus: optional(enumOf(PUBLIC_ORDER_STATUSES)),
    from: optional(isoDate()),
    to: optional(isoDate()),
  }),
  periodOrdered,
  'incorrect',
);

/** Validated query of the list. */
export type IntegrationOrdersQuery = Infer<typeof integrationOrdersQuery>;

/** The filters of the list, after validation. */
export type IntegrationOrdersFilters = Pick<IntegrationOrdersQuery, 'companyId' | 'placeId' | 'provider' | 'status' | 'type' | 'origin' | 'publicStatus' | 'from' | 'to'>;

/** Path of `GET /v1/groups/{groupId}/integration-orders/{orderId}`; the group was already verified by the route. */
export const integrationOrderParams = object({ orderId: objectId() }, { allowUnknown: true });

/** Validated path of one order. */
export type IntegrationOrderParams = Infer<typeof integrationOrderParams>;

/** Query of the detail: none (any parameter is refused). */
export const integrationOrderQuery = object({});
