import { MAX_CURSOR_LENGTH } from '../../shared/http/list.ts';
import { enumOf, integerString, isoDate, object, objectId, optional, refine, string } from '../../shared/validation/schema.ts';
import type { Infer } from '../../shared/validation/schema.ts';

/** Largest page of the rooms log. */
export const ROOMS_LOG_MAX_LIMIT = 200;

/** Longest period a read may cover, in days: the period is mandatory and never longer than this. */
export const ROOMS_LOG_MAX_PERIOD_DAYS = 31;

/** The operations the point of sale writes in `log.operation`, as the legacy names them. */
export const ROOMS_LOG_OPERATIONS = Object.freeze([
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
] as const);

/** An operation of the log. */
export type RoomsLogOperation = (typeof ROOMS_LOG_OPERATIONS)[number];

/**
 * What the `operation` filter accepts: the operations themselves and two pseudo-values that split `delete_product` by the state of the deleted line: `sent_delete_product` (the line had been sent to the kitchen) and
 * `notsent_delete_product` (it had not).
 */
export const ROOMS_LOG_OPERATION_FILTERS = Object.freeze([...ROOMS_LOG_OPERATIONS, 'sent_delete_product', 'notsent_delete_product'] as const);

/** The id of a room as the point of sale writes it: lower case letters and digits. */
const ROOM_ID = /^[a-z0-9]{1,40}$/;

/** The id of a table as the point of sale writes it: letters and digits, with an optional subtable suffix (`-1`). */
const TABLE_ID = /^[a-z0-9]{1,40}(-[0-9]{1,3})?$/;

/** Milliseconds in a day. */
const DAY_MS = 86_400_000;

/** The filters the list and its CSV share: the period is mandatory. */
const filters = {
  from: isoDate(),
  to: isoDate(),
  companyId: optional(objectId()),
  placeId: optional(objectId()),
  roomId: optional(string({ min: 1, max: 40, pattern: ROOM_ID, normalize: false })),
  tableId: optional(string({ min: 1, max: 44, pattern: TABLE_ID, normalize: false })),
  operatorId: optional(objectId()),
  operation: optional(enumOf(ROOMS_LOG_OPERATION_FILTERS)),
};

/** The period of a query. */
interface Period {
  readonly from: Date;
  readonly to: Date;
}

/** The period runs forward: `to` is after `from` (the problem is on `to`). */
const periodOrdered = (value: Period): string[] => (value.to.getTime() <= value.from.getTime() ? ['to'] : []);

/** The period is at most {@link ROOMS_LOG_MAX_PERIOD_DAYS} days long (the problem is on `to`). */
const periodShort = (value: Period): string[] => (value.to.getTime() - value.from.getTime() > ROOMS_LOG_MAX_PERIOD_DAYS * DAY_MS ? ['to'] : []);

/**
 * Query of `GET /v1/groups/{groupId}/rooms-log`: the filters and the cursor pagination. `from` and `to` are mandatory (`required`), `to` is after `from` (`incorrect`) and at most 31 days after it (`maximum`); unknown
 * parameters (`sort` and `q` included) and operators are refused.
 */
export const roomsLogQuery = refine(
  refine(
    object({
      limit: optional(integerString({ min: 1, max: ROOMS_LOG_MAX_LIMIT })),
      cursor: optional(string({ min: 1, max: MAX_CURSOR_LENGTH, normalize: false })),
      ...filters,
    }),
    periodOrdered,
    'incorrect',
  ),
  periodShort,
  'maximum',
);

/** Validated query of the list. */
export type RoomsLogQuery = Infer<typeof roomsLogQuery>;

/** Query of `GET /v1/groups/{groupId}/rooms-log/export`: the same filters and the same period rules, with no pagination. */
export const roomsLogExportQuery = refine(refine(object({ ...filters }), periodOrdered, 'incorrect'), periodShort, 'maximum');

/** Validated query of the export. */
export type RoomsLogExportQuery = Infer<typeof roomsLogExportQuery>;

/** The filters both reads share, after validation. */
export type RoomsLogFilters = RoomsLogExportQuery;
