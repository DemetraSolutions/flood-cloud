import { BadgeTone } from '../../shared/ui/status-badge/status-badge';

/** The states of an order, derived by the server from the flags of the document. */
export const ORDER_STATUSES = ['new', 'received', 'canceled'] as const;

/** A state of an order. */
export type OrderStatus = (typeof ORDER_STATUSES)[number];

/** The kinds of an order: at a table, or delivery / takeaway. */
export const ORDER_TYPES = ['table', 'delivery'] as const;

/** A kind of order. */
export type OrderType = (typeof ORDER_TYPES)[number];

/** Tone of the badge of each state: the label always carries the meaning, the tone only helps. */
export const STATUS_TONES: Readonly<Record<OrderStatus, BadgeTone>> = {
  new: 'info',
  received: 'success',
  canceled: 'neutral',
};

/** The states of an order of the public API, as that API tells them to the integrator. */
export const PUBLIC_ORDER_STATUSES = [
  'pending',
  'accepted',
  'preparing',
  'ready',
  'outForDelivery',
  'completed',
  'rejected',
  'canceled',
] as const;

/** A state of an order of the public API. */
export type PublicOrderStatus = (typeof PUBLIC_ORDER_STATUSES)[number];

/** Tone of the badge of each public state: the label always carries the meaning. */
export const PUBLIC_STATUS_TONES: Readonly<Record<PublicOrderStatus, BadgeTone>> = {
  pending: 'info',
  accepted: 'info',
  preparing: 'info',
  ready: 'success',
  outForDelivery: 'info',
  completed: 'success',
  rejected: 'danger',
  canceled: 'neutral',
};

/** The kinds of an order of the public API. */
export const PUBLIC_ORDER_TYPES = ['delivery', 'pickup', 'table'] as const;

/** A kind of order of the public API. */
export type PublicOrderType = (typeof PUBLIC_ORDER_TYPES)[number];

/** Where an order comes from, when the server tells it: only the public API (`origin=public`). */
export const ORDER_ORIGINS = ['public'] as const;

/** An origin of an order. */
export type OrderOrigin = (typeof ORDER_ORIGINS)[number];

/** Who canceled an order or a reservation of the public API. */
export type CanceledBy = 'integrator' | 'store';

/** Orders the list accepts: by insertion date, newest first (default) or oldest first. */
export const ORDER_SORTS = ['-date', 'date'] as const;

/** An order of the list. */
export type OrderSort = (typeof ORDER_SORTS)[number];

/** Order of the list when the URL names none. */
export const DEFAULT_SORT: OrderSort = '-date';

/** Page sizes offered by the list (the API takes 1 to 100). */
export const ORDER_PAGE_SIZES = [10, 25, 50, 100] as const;

/** Page size of the list when the URL names none. */
export const DEFAULT_LIMIT = 50;

/** Shape of a provider name the API accepts as a filter. */
export const PROVIDER_PATTERN = /^[a-z0-9_-]{1,40}$/;

/** A row of the list (`GET …/integration-orders`). */
export interface IntegrationOrderRow {
  readonly id: string;
  readonly placeId: string;
  readonly placeName: string | null;
  readonly provider: string | null;
  readonly reference: string | null;
  readonly type: OrderType;
  readonly tableId: string | null;
  readonly status: OrderStatus;
  readonly insertedAt: string | null;
  readonly deliveryDate: string | null;
  readonly customerName: string | null;
  readonly prepaid: boolean;
  readonly itemsCount: number;
  /** Total declared by the order itself, `null` when the order does not allow computing one. */
  readonly total: number | null;
  /** `public` for an order of the public API, `null` for one of a provider. */
  readonly origin: OrderOrigin | null;
  readonly publicType: PublicOrderType | null;
  readonly publicStatus: PublicOrderStatus | null;
  /** Whether the point of sale confirmed the event of the order; `null` unless public. */
  readonly delivered: boolean | null;
  /** Whether the point of sale is late in taking the order over (always `false` unless public). */
  readonly overdue: boolean;
}

/** The kind of a variant of a line: `p` plus, `m` minus, `i` info. */
export type VariantType = 'p' | 'm' | 'i';

/** A variant of a line of the order. */
export interface IntegrationOrderVariant {
  readonly productId: string | null;
  readonly name: string | null;
  readonly price: number | null;
  readonly quantity: number | null;
  readonly type: VariantType | null;
}

/** A line of the order. */
export interface IntegrationOrderLine {
  readonly productId: string | null;
  readonly name: string | null;
  readonly price: number | null;
  readonly quantity: number | null;
  readonly variants: readonly IntegrationOrderVariant[];
}

/** A payment of the order. */
export interface IntegrationOrderPayment {
  readonly amount: number | null;
  readonly type: string | null;
  readonly channel: string | null;
  readonly date: string | null;
}

/** The customer of the order (personal data: only the detail carries it). */
export interface IntegrationOrderCustomer {
  readonly id: string | null;
  readonly name: string | null;
  readonly telephone: string | null;
  readonly email: string | null;
  readonly address: string | null;
  readonly fidelityCode: string | null;
}

/** How the point of sale handled the order (`PUT …/receipt`). */
export type ReceiptOutcome = 'applied' | 'discarded' | 'error';

/** The delivery address of an order of the public API (each part may be missing). */
export interface PublicOrderAddress {
  readonly street: string | null;
  readonly postcode: string | null;
  readonly city: string | null;
  readonly province: string | null;
  readonly country: string | null;
  readonly notes: string | null;
  readonly latitude: number | null;
  readonly longitude: number | null;
}

/** The detail of an order (`GET …/integration-orders/{orderId}`). */
export interface IntegrationOrderDetail extends IntegrationOrderRow {
  readonly storeOrderId: string | null;
  readonly deliveryProviderReference: string | null;
  readonly deliveryType: string | null;
  readonly deliveryProvider: string | null;
  readonly providedProvider: string | null;
  readonly priceListId: string | null;
  readonly note: string | null;
  readonly discountValue: number;
  /** Sum of the lines before the discount, `null` when it cannot be computed. */
  readonly gross: number | null;
  readonly customer: IntegrationOrderCustomer | null;
  readonly products: readonly IntegrationOrderLine[];
  readonly payments: readonly IntegrationOrderPayment[];
  /** Sum of the amounts of the payments, `null` when it cannot be represented. */
  readonly paid: number | null;
  readonly receivedAt: string | null;
  readonly outcome: string | null;
  readonly reason: string | null;
  readonly updatedAt: string | null;
  readonly canceledBy: CanceledBy | null;
  /** Estimated time of the order (ISO 8601). */
  readonly eta: string | null;
  /** Whether a price sent by the integrator differs from the price list of the point of sale. */
  readonly priceMismatch: boolean;
  readonly seats: number | null;
  /** Shipping in euros, already included in the total. */
  readonly shipping: number | null;
  readonly publicAddress: PublicOrderAddress | null;
}

/**
 * Whether a value is a state of an order.
 *
 * @param value Value of the URL.
 */
export function isOrderStatus(value: unknown): value is OrderStatus {
  return (ORDER_STATUSES as readonly unknown[]).includes(value);
}

/**
 * Whether a value is a kind of order.
 *
 * @param value Value of the URL.
 */
export function isOrderType(value: unknown): value is OrderType {
  return (ORDER_TYPES as readonly unknown[]).includes(value);
}

/**
 * Whether a value is an order of the list.
 *
 * @param value Value of the URL.
 */
export function isOrderSort(value: unknown): value is OrderSort {
  return (ORDER_SORTS as readonly unknown[]).includes(value);
}

/**
 * Whether a value is a state of an order of the public API.
 *
 * @param value Value of the URL.
 */
export function isPublicOrderStatus(value: unknown): value is PublicOrderStatus {
  return (PUBLIC_ORDER_STATUSES as readonly unknown[]).includes(value);
}

/**
 * Whether a value is an origin of an order.
 *
 * @param value Value of the URL.
 */
export function isOrderOrigin(value: unknown): value is OrderOrigin {
  return (ORDER_ORIGINS as readonly unknown[]).includes(value);
}

/**
 * Dictionary key of the label of a public state.
 *
 * @param status The state.
 */
export function publicStatusKey(status: PublicOrderStatus): string {
  return `INTEGRATION_ORDERS.PUBLIC_STATUS.${status}`;
}

/**
 * Dictionary key of the label of a public kind of order.
 *
 * @param type The kind.
 */
export function publicTypeKey(type: PublicOrderType): string {
  return `INTEGRATION_ORDERS.PUBLIC_TYPE.${type}`;
}

/**
 * Dictionary key of the label of who canceled an order or a reservation.
 *
 * @param by Who canceled it.
 */
export function canceledByKey(by: CanceledBy): string {
  return `INTEGRATION_ORDERS.CANCELED_BY.${by}`;
}

/**
 * Dictionary key of the label of a state.
 *
 * @param status The state.
 */
export function statusKey(status: OrderStatus): string {
  return `INTEGRATION_ORDERS.STATUS.${status}`;
}

/**
 * Dictionary key of the label of a kind of order.
 *
 * @param type The kind.
 */
export function typeKey(type: OrderType): string {
  return `INTEGRATION_ORDERS.TYPE.${type}`;
}

/**
 * Dictionary key of the label of a handling outcome.
 *
 * @param outcome The outcome as the API sends it.
 * @returns The key of a known outcome (`applied`, `discarded`, `error`), `null` for any other.
 */
export function outcomeKey(outcome: string | null): string | null {
  return outcome === 'applied' || outcome === 'discarded' || outcome === 'error'
    ? `INTEGRATION_ORDERS.OUTCOME.${outcome}`
    : null;
}
