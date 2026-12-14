import { MAX_CURSOR_LENGTH } from '../../shared/http/list.ts';
import { enumOf, integerString, isoDate, object, objectId, optional, refine, string } from '../../shared/validation/schema.ts';
import type { Infer } from '../../shared/validation/schema.ts';

/** Largest page of the table reservations. */
export const TABLE_RESERVATIONS_MAX_LIMIT = 100;

/** The states of a reservation the API knows (`refused`, which some providers write, is read as `rejected`). */
export const TABLE_RESERVATION_STATUSES = Object.freeze(['confirmed', 'unconfirmed', 'rejected', 'arrived', 'notArrived', 'deleted', 'ended', 'waitingCard', 'tableReady', 'onQueue', 'waitingList'] as const);

/** The orders of the list: by date (the default is the newest first) or by seats, each in the descending form with a leading `-`. */
export const TABLE_RESERVATION_SORTS = Object.freeze(['date', '-date', 'seats', '-seats'] as const);

/** The origins a reservation can be filtered by: only the public API (the others are told apart by their provider). */
export const TABLE_RESERVATION_ORIGINS = Object.freeze(['public'] as const);

/** The filters the list and its totals share. */
const filters = {
  companyId: optional(objectId()),
  placeId: optional(objectId()),
  status: optional(enumOf(TABLE_RESERVATION_STATUSES)),
  origin: optional(enumOf(TABLE_RESERVATION_ORIGINS)),
  from: optional(isoDate()),
  to: optional(isoDate()),
};

/** The period runs forward (shared with the reads of the store key): `from` is not after `to` (both ends are included, so the same instant is a valid period). */
export const periodOrdered = (value: { readonly from?: Date; readonly to?: Date }): string[] => (value.from !== undefined && value.to !== undefined && value.from.getTime() > value.to.getTime() ? ['to'] : []);

/** Query of `GET /v1/groups/{groupId}/table-reservations`: the filters, the order and the cursor pagination. Unknown parameters, and any operator, are refused. */
export const tableReservationsQuery = refine(
  object({
    limit: optional(integerString({ min: 1, max: TABLE_RESERVATIONS_MAX_LIMIT })),
    cursor: optional(string({ min: 1, max: MAX_CURSOR_LENGTH, normalize: false })),
    sort: optional(enumOf(TABLE_RESERVATION_SORTS)),
    ...filters,
  }),
  periodOrdered,
  'incorrect',
);

/** Validated query of the list. */
export type TableReservationsQuery = Infer<typeof tableReservationsQuery>;

/** Query of `GET /v1/groups/{groupId}/table-reservations/summary`: the same filters, with no order and no pagination. */
export const tableReservationsSummaryQuery = refine(object({ ...filters }), periodOrdered, 'incorrect');

/** Validated query of the totals. */
export type TableReservationsSummaryQuery = Infer<typeof tableReservationsSummaryQuery>;

/** The filters both reads share, after validation. */
export type TableReservationsFilters = TableReservationsSummaryQuery;

/** Path of `GET /v1/groups/{groupId}/table-reservations/{reservationId}`; the group was already verified by the route. */
export const tableReservationParams = object({ reservationId: objectId() }, { allowUnknown: true });

/** Validated path of one reservation. */
export type TableReservationParams = Infer<typeof tableReservationParams>;

/** Query of the detail: none (any parameter is refused). */
export const tableReservationQuery = object({});
