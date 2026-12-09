import { createHash } from 'node:crypto';
import type { Document, ObjectId } from 'mongodb';
import { CASH_DENOMINATIONS } from '../pos-records/pos-records.kinds.ts';
import type { ClosureBody, ShiftBody, WorkshiftBody } from './store-pos-records.schemas.ts';

/**
 * The documents of the closures, shifts and work shifts the store key writes, in the shape the legacy cloud inserts (`ms/pos/<type>/insertOne`): the same fields with the same types, the group, company and point of sale as `ObjectId` taken from the key, and `floodCloud`, the one container of what this
 * backend adds: the version, the key of the request (`<placeId>|<key>`, unique), the fingerprint of the body (what tells a repetition from a different request) and who wrote it.
 *
 * @module
 */

/** The version written in `floodCloud.v` of every record this backend writes. */
export const POS_RECORD_VERSION = 1;

/** Who a record belongs to: always read from the store key, never from the body. */
export interface RecordIdentity {
  readonly groupId: ObjectId;
  readonly companyId: ObjectId;
  readonly placeId: ObjectId;
  /** The store key that wrote the record. */
  readonly storeKeyId: ObjectId;
}

/**
 * The unique key of a record of a point of sale: the point of sale and the key of the request.
 *
 * @param placeId The point of sale of the store key.
 * @param key The `timestampId` of a closure, the id of a shift or of a work shift.
 */
export const posRecordKey = (placeId: ObjectId, key: string): string => `${placeId.toHexString()}|${key}`;

/**
 * The fingerprint of a validated body: a SHA-256 of its JSON. The same body gives the same fingerprint (the validated object has its keys in the order of the schema), so a repetition is recognized and another request with the same key is not. The `id` of a body (it is the path's) never counts.
 *
 * @param body The validated body.
 */
export function fingerprintOf(body: object): string {
  const { id: _id, ...rest } = body as { readonly id?: unknown };
  return createHash('sha256').update(JSON.stringify(rest)).digest('hex');
}

/** `floodCloud` of a new record. */
function floodCloudOf(identity: RecordIdentity, key: string, fingerprint: string, now: Date): Document {
  return { v: POS_RECORD_VERSION, key: posRecordKey(identity.placeId, key), fingerprint, storeKeyId: identity.storeKeyId, createdAt: now };
}

/** A figure the till may leave empty: `null` is `0`. */
const figure = (value: number | null | undefined): number => value ?? 0;

/** The cash desk of a record, reduced to the keys that identify it and that the till sent (a key sent as `null` is left out). */
function settingsOf(settings: { readonly [key: string]: string | null | undefined } | undefined): Document {
  return Object.fromEntries(Object.entries(settings ?? {}).flatMap(([name, value]) => (typeof value === 'string' ? [[name, value]] : [])));
}

/** A list of tax details in the shape of the legacy (`value`, `natura`, `tax`, `taxable`, every one always there). */
function taxDetailsOf(details: ClosureBody['taxDetails']): Document[] {
  return (details ?? []).map((detail) => ({ value: figure(detail.value), natura: detail.natura ?? '', tax: figure(detail.tax), taxable: figure(detail.taxable) }));
}

/**
 * The document of a closure as the legacy cloud inserts it.
 *
 * @param body The validated body.
 * @param identity The group, company, point of sale and key.
 * @param operator The operator the service verified among the users of the store (`null` when the declared one is not), never the raw `userId` of the body.
 * @param now The instant of the write.
 */
export function buildClosureDocument(body: ClosureBody, identity: RecordIdentity, operator: ObjectId | null, now: Date): Document {
  return {
    date: body.date,
    userId: operator,
    groupId: identity.groupId,
    companyId: identity.companyId,
    placeId: identity.placeId,
    settings: settingsOf(body.settings),
    amount: body.amount,
    refoundedReceiptsTotal: figure(body.refoundedReceiptsTotal),
    canceledReceiptsNumber: figure(body.canceledReceiptsNumber),
    canceledReceiptsTotal: figure(body.canceledReceiptsTotal),
    receiptsNumber: figure(body.receiptsNumber),
    receiptsTotal: figure(body.receiptsTotal),
    taxDetails: taxDetailsOf(body.taxDetails),
    refoundedTaxDetails: taxDetailsOf(body.refoundedTaxDetails),
    canceledTaxDetails: taxDetailsOf(body.canceledTaxDetails),
    floodCloud: floodCloudOf(identity, body.timestampId, fingerprintOf(body), now),
  };
}

/**
 * The document of a cash shift as the legacy cloud inserts it: the fifteen denominations always there (`0` for what was not counted), the movements with every field. `closed` is what the till said, or whether the shift has an end.
 *
 * @param key The id of the shift (the path's).
 * @param body The validated body.
 * @param identity The group, company, point of sale and key.
 * @param operator The operator the service verified among the users of the store (`null` when the declared one is not), never the raw `userId` of the body.
 * @param now The instant of the write.
 */
export function buildShiftDocument(key: string, body: ShiftBody, identity: RecordIdentity, operator: ObjectId | null, now: Date): Document {
  const end = body.end ?? null;
  return {
    start: body.start,
    end,
    closed: body.closed ?? end !== null,
    userId: operator,
    groupId: identity.groupId,
    companyId: identity.companyId,
    placeId: identity.placeId,
    settings: settingsOf(body.settings),
    startCashFound: figure(body.startCashFound),
    cashFound: figure(body.cashFound),
    endCashFound: figure(body.endCashFound),
    cashDetails: Object.fromEntries(CASH_DENOMINATIONS.map((denomination) => [denomination, figure(body.cashDetails?.[denomination])])),
    details: (body.details ?? []).map((detail) => ({ date: detail.date ?? null, description: detail.description ?? '', type: detail.type, value: figure(detail.value), print: detail.print ?? false })),
    floodCloud: floodCloudOf(identity, key, fingerprintOf(body), now),
  };
}

/**
 * The document of a work shift as the legacy cloud inserts it.
 *
 * @param key The id of the work shift (the path's).
 * @param body The validated body.
 * @param identity The group, company, point of sale and key.
 * @param now The instant of the write.
 */
export function buildWorkshiftDocument(key: string, body: WorkshiftBody, identity: RecordIdentity, now: Date): Document {
  return { start: body.start, end: body.end ?? null, companyId: identity.companyId, placeId: identity.placeId, name: body.name ?? null, floodCloud: floodCloudOf(identity, key, fingerprintOf(body), now) };
}
