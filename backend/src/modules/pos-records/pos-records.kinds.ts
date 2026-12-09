/**
 * The three records the point of sale writes at the end of a work period (step DOC10a): the fiscal closure (`pos_clousures`, the name of the legacy collection keeps its typo), the cash shift of a user (`pos_shift`) and the work shift of a place (`pos_workshift`). The legacy
 * backoffice reads them and the legacy cloud inserts them whole; this backend reads them and, with the store key, writes them in the same shape.
 *
 * @module
 */

/** The kinds of record. */
export const POS_RECORD_KINDS = Object.freeze(['closure', 'shift', 'workshift'] as const);

/** A kind of record. */
export type PosRecordKind = (typeof POS_RECORD_KINDS)[number];

/** What distinguishes a kind of record: the legacy collection it lives in and the field its period is read from. */
export interface PosRecordSpec {
  /** The collection of the group database. */
  readonly collection: string;
  /** The instant the period of a list is applied to and the order is made by: the date of a closure, the start of a shift. */
  readonly dateField: 'date' | 'start';
}

/** The specification of each kind of record. */
export const POS_RECORD_SPECS: Readonly<Record<PosRecordKind, PosRecordSpec>> = Object.freeze({
  closure: Object.freeze({ collection: 'pos_clousures', dateField: 'date' }),
  shift: Object.freeze({ collection: 'pos_shift', dateField: 'start' }),
  workshift: Object.freeze({ collection: 'pos_workshift', dateField: 'start' }),
});

/** Fields of a closure this backend writes (insert and `$set`): the ones the legacy insert writes plus `floodCloud` (the key of the request, its fingerprint and who wrote it) and `updateDate`. */
export const POS_CLOSURES_OWNED_FIELDS: readonly string[] = Object.freeze([
  'date',
  'userId',
  'groupId',
  'companyId',
  'placeId',
  'settings',
  'amount',
  'refoundedReceiptsTotal',
  'canceledReceiptsNumber',
  'canceledReceiptsTotal',
  'receiptsNumber',
  'receiptsTotal',
  'taxDetails',
  'refoundedTaxDetails',
  'canceledTaxDetails',
  'floodCloud',
  'updateDate',
]);

/** Fields of a cash shift this backend writes (insert and `$set`). */
export const POS_SHIFT_OWNED_FIELDS: readonly string[] = Object.freeze([
  'start',
  'end',
  'closed',
  'userId',
  'groupId',
  'companyId',
  'placeId',
  'settings',
  'startCashFound',
  'cashFound',
  'endCashFound',
  'cashDetails',
  'details',
  'floodCloud',
  'updateDate',
]);

/** Fields of a work shift this backend writes (insert and `$set`). */
export const POS_WORKSHIFT_OWNED_FIELDS: readonly string[] = Object.freeze(['start', 'end', 'companyId', 'placeId', 'name', 'floodCloud', 'updateDate']);

/** The fields each kind of record owns. */
export const POS_RECORD_OWNED_FIELDS: Readonly<Record<PosRecordKind, readonly string[]>> = Object.freeze({
  closure: POS_CLOSURES_OWNED_FIELDS,
  shift: POS_SHIFT_OWNED_FIELDS,
  workshift: POS_WORKSHIFT_OWNED_FIELDS,
});

/** The denominations of the cash a shift counts, from the largest: the keys of `cashDetails` as the till writes them. */
export const CASH_DENOMINATIONS = Object.freeze(['500', '200', '100', '50', '20', '10', '5', '2', '1', '0.5', '0.2', '0.1', '0.05', '0.02', '0.01'] as const);
