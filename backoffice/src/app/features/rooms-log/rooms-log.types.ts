import { BadgeTone } from '../../shared/ui/status-badge/status-badge';
import { isTableStatus, TableStatus } from '../table-states/table-state.types';

/** The events of the rooms log (`operation` of a row), as the API sends them. */
export const ROOMS_LOG_OPERATIONS = [
  'move_products',
  'delete_table',
  'auto_delete_table',
  'delete_product',
  'quantity_change',
  'price_change',
  'request_prebilling',
  'print_prebilling',
  'discount_on_total',
  'unlock_table',
  'closing_table',
  'rework_sale',
  'rework_sale_table',
  'delete_saved_checkout',
  'delivery_takeaway_delete',
  'delivery_takeaway_delete_product',
  'table_reservation_delete',
] as const;

/** An event of the rooms log. */
export type RoomsLogOperation = (typeof ROOMS_LOG_OPERATIONS)[number];

/**
 * The two filters that only exist as filters: the rows they select have the `delete_product`
 * event, with `product.sent` telling whether the line had been sent to the production.
 */
export const ROOMS_LOG_PSEUDO_OPERATIONS = [
  'sent_delete_product',
  'notsent_delete_product',
] as const;

/** An event the list can be filtered by: a real event or one of the two pseudo-filters. */
export type RoomsLogFilterOperation =
  RoomsLogOperation | (typeof ROOMS_LOG_PSEUDO_OPERATIONS)[number];

/** Every value of the event filter, in the order the select offers them. */
export const ROOMS_LOG_FILTER_OPERATIONS: readonly RoomsLogFilterOperation[] = [
  ...ROOMS_LOG_OPERATIONS,
  ...ROOMS_LOG_PSEUDO_OPERATIONS,
];

/** Tone of the badge of each event: the label always carries the meaning, the tone only helps. */
export const OPERATION_TONES: Readonly<Record<RoomsLogOperation, BadgeTone>> = {
  move_products: 'info',
  delete_table: 'danger',
  auto_delete_table: 'danger',
  delete_product: 'danger',
  quantity_change: 'warning',
  price_change: 'warning',
  request_prebilling: 'neutral',
  print_prebilling: 'neutral',
  discount_on_total: 'warning',
  unlock_table: 'info',
  closing_table: 'success',
  rework_sale: 'warning',
  rework_sale_table: 'warning',
  delete_saved_checkout: 'danger',
  delivery_takeaway_delete: 'danger',
  delivery_takeaway_delete_product: 'danger',
  table_reservation_delete: 'danger',
};

/** Page sizes offered by the list (the API takes 1 to 200). */
export const ROOMS_LOG_PAGE_SIZES = [10, 25, 50, 100] as const;

/** Page size of the list when the URL names none. */
export const DEFAULT_LIMIT = 50;

/** Longest period the API reads in one search, in days. */
export const MAX_PERIOD_DAYS = 31;

/** A table as a movement names it (`move.from` and `move.to`). */
export interface RoomsLogTableRef {
  readonly id: string | null;
  readonly name: string | null;
  readonly roomId: string | null;
  readonly roomName: string | null;
}

/** A row of the rooms log (`GET …/rooms-log`): any field can be missing. */
export interface RoomsLogRow {
  readonly id: string;
  readonly date: string | null;
  /** The event as stored: a value of {@link ROOMS_LOG_OPERATIONS} or one the backoffice does not know. */
  readonly operation: string | null;
  readonly companyId: string | null;
  readonly placeId: string | null;
  readonly placeName: string | null;
  readonly operator: { readonly id: string | null; readonly name: string | null } | null;
  readonly table: {
    readonly id: string | null;
    readonly name: string | null;
    readonly roomId: string | null;
    readonly roomName: string | null;
    readonly status: string | null;
  } | null;
  readonly total: number | null;
  readonly totalWithoutDiscount: number | null;
  readonly discountPercentage: number | null;
  readonly discountValue: number | null;
  readonly customerName: string | null;
  readonly product: {
    readonly name: string | null;
    readonly quantity: number | null;
    readonly price: number | null;
    readonly sent: boolean | null;
  } | null;
  readonly modification: string | number | null;
  readonly message: string | null;
  readonly move: {
    readonly from: RoomsLogTableRef | null;
    readonly to: RoomsLogTableRef | null;
    readonly products: readonly {
      readonly name: string | null;
      readonly quantity: number | null;
    }[];
    readonly productsCount: number | null;
  } | null;
  readonly reservation: {
    readonly dateFrom: string | null;
    readonly seats: number | null;
  } | null;
  readonly delivery: {
    readonly date: string | null;
    readonly orderNumber: string | number | null;
  } | null;
}

/** The parts of a place the page reads: its rooms with their tables. */
export interface PlaceRoomsLookup {
  readonly rooms?: {
    readonly items?: readonly {
      readonly id?: unknown;
      readonly name?: unknown;
      readonly tables?: unknown;
    }[];
  } | null;
}

/**
 * Whether a value is an event of the log.
 *
 * @param value Value of the API.
 */
export function isRoomsLogOperation(value: unknown): value is RoomsLogOperation {
  return (ROOMS_LOG_OPERATIONS as readonly unknown[]).includes(value);
}

/**
 * Whether a value is a value of the event filter.
 *
 * @param value Value of the URL.
 */
export function isRoomsLogFilterOperation(value: unknown): value is RoomsLogFilterOperation {
  return (ROOMS_LOG_FILTER_OPERATIONS as readonly unknown[]).includes(value);
}

/**
 * Tone of the badge of an event.
 *
 * @param operation The event as stored, `null` when the row has none.
 */
export function operationTone(operation: string | null): BadgeTone {
  return isRoomsLogOperation(operation) ? OPERATION_TONES[operation] : 'neutral';
}

/**
 * The state of a table when it is one the backoffice knows (the rest is shown as unknown).
 *
 * @param status The state as stored.
 */
export function asTableStatus(status: string | null | undefined): TableStatus | null {
  return isTableStatus(status) ? status : null;
}
