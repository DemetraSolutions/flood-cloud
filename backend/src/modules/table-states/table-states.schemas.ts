import { MAX_CURSOR_LENGTH } from '../../shared/http/list.ts';
import { enumOf, integerString, object, objectId, optional, string } from '../../shared/validation/schema.ts';
import type { Infer } from '../../shared/validation/schema.ts';

/** Largest page of the state of the tables. */
export const TABLE_STATES_MAX_LIMIT = 100;

/** The states a table can be in, as the point of sale writes them in `table.status`. */
export const TABLE_STATUSES = Object.freeze(['FREE', 'BUSY', 'PREBUSY', 'RESERVED', 'PREBILLING_REQUEST', 'PREBILLING', 'WAITING', 'WAITING_PAYMENT', 'ENDMEAL', 'LOCKED_PRODUCTS', 'PAID'] as const);

/** A state of a table. */
export type TableStatus = (typeof TABLE_STATUSES)[number];

/** The orders of the list: by table name (the default) or by total, each in the descending form with a leading `-`. */
export const TABLE_STATE_SORTS = Object.freeze(['name', '-name', 'total', '-total'] as const);

/** The id of a room as the point of sale writes it: lower case letters and digits (25 to 32 of them in production). */
const ROOM_ID = /^[a-z0-9]{1,40}$/;

/** The filters the list and its totals share. */
const filters = {
  companyId: optional(objectId()),
  placeId: optional(objectId()),
  roomId: optional(string({ min: 1, max: 40, pattern: ROOM_ID, normalize: false })),
  status: optional(enumOf(TABLE_STATUSES)),
};

/** Query of `GET /v1/groups/{groupId}/table-states`: the filters, the order and the cursor pagination. Unknown parameters, and any operator, are refused. */
export const tableStatesQuery = object({
  limit: optional(integerString({ min: 1, max: TABLE_STATES_MAX_LIMIT })),
  cursor: optional(string({ min: 1, max: MAX_CURSOR_LENGTH, normalize: false })),
  sort: optional(enumOf(TABLE_STATE_SORTS)),
  ...filters,
});

/** Validated query of the list. */
export type TableStatesQuery = Infer<typeof tableStatesQuery>;

/** Query of `GET /v1/groups/{groupId}/table-states/summary`: the same filters, with no order and no pagination. */
export const tableStatesSummaryQuery = object({ ...filters });

/** Validated query of the totals. */
export type TableStatesSummaryQuery = Infer<typeof tableStatesSummaryQuery>;

/** The filters both reads share, after validation. */
export type TableStatesFilters = TableStatesSummaryQuery;

/** Path of `GET /v1/groups/{groupId}/table-states/{tableStateId}`; the group was already verified by the route. */
export const tableStateParams = object({ tableStateId: objectId() }, { allowUnknown: true });

/** Validated path of one bill. */
export type TableStateParams = Infer<typeof tableStateParams>;

/** Query of the detail: none (any parameter is refused). */
export const tableStateQuery = object({});

/** Path of `DELETE /v1/groups/{groupId}/places/{placeId}/table-states`; the group was already verified by the route. */
export const clearParams = object({ placeId: objectId() }, { allowUnknown: true });

/** Validated path of the cleaning. */
export type ClearParams = Infer<typeof clearParams>;

/** Query of the cleaning: `confirm=true` is mandatory, nothing else is accepted. */
export const clearQuery = object({ confirm: enumOf(['true'] as const) });

/** Validated query of the cleaning. */
export type ClearQuery = Infer<typeof clearQuery>;
