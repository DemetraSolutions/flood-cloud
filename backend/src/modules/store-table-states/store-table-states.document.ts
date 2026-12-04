import { ObjectId } from 'mongodb';
import type { Document } from 'mongodb';
import { BUNDLE_LISTS, CHECKOUT_KEYS, CUSTOMER_KEYS, CUSTOMER_NESTED_KEYS, LINE_LEAF_KEYS, LINE_NESTING_LEVELS, VARIANT_LISTS } from './store-table-states.allowlists.ts';
import { reduceCheckout, isPlainObject } from './store-table-states.reduce.ts';
import { TABLE_ID_PATTERN } from './store-table-states.schemas.ts';

/** The version written in `floodCloud.v` of every bill this backend saves. */
export const TABLE_STATE_VERSION = 1;

/** One bill as the recovery returns it: the table, when the point of sale saved it and the bill without the fields only the server writes. */
export interface TableStateItem {
  readonly tableId: string;
  readonly savedAt: number;
  readonly checkout: Readonly<Record<string, unknown>>;
}

/** Adds to a projection the dotted paths of the keys a line keeps, and of the lines inside it down to {@link LINE_NESTING_LEVELS} levels: the same bound as the reduction of a line, so what is read is what the reduction would keep. */
function addLineProjection(projection: Record<string, 1>, prefix: string, level: number): void {
  for (const key of LINE_LEAF_KEYS) {
    projection[`${prefix}.${key}`] = 1;
  }
  if (level < LINE_NESTING_LEVELS) {
    for (const list of VARIANT_LISTS) {
      addLineProjection(projection, `${prefix}.selectedVariants.${list}`, level + 1);
    }
    for (const list of BUNDLE_LISTS) {
      addLineProjection(projection, `${prefix}.modularBundleSelected.${list}`, level + 1);
    }
  }
}

/** Builds the projection of a read: dotted paths down to the keys the reduction keeps, so a bill of the legacy is never loaded whole (its catalog entries, its customer account and its `device` stay in the database). No path is the prefix of another one (MongoDB refuses that). */
function buildRecoveryProjection(): Readonly<Record<string, 1 | Document>> {
  const projection: Record<string, 1> = { 'floodCloud.savedAt': 1 };
  for (const key of CHECKOUT_KEYS.filter((name) => !['products', 'returnedGoods', 'customer', 'metadata'].includes(name))) {
    projection[key] = 1;
  }
  for (const root of ['products', 'returnedGoods']) {
    addLineProjection(projection, root, 1);
  }
  for (const key of CUSTOMER_KEYS) {
    const nested = CUSTOMER_NESTED_KEYS[key];
    for (const inner of nested ?? [undefined]) {
      projection[inner === undefined ? `customer.${key}` : `customer.${key}.${inner}`] = 1;
    }
  }
  // A `customer` that is `null` has no member to project and would vanish: its type is read apart, to give it back.
  // `metadata` is kept whole but for `document` (a whole sale in production), which must not leave the database: an expression, because a path cannot be excluded in an inclusion projection. `transactions[].cardPan` and `payments[].metadata.mac` are small and are dropped by the reduction.
  const metadata = { $cond: [{ $eq: [{ $type: '$metadata' }, 'object'] }, { $unsetField: { field: 'document', input: '$metadata' } }, '$metadata'] };
  return Object.freeze({ ...projection, metadata, customerIsNull: { $eq: [{ $type: '$customer' }, 'null'] } });
}

/** The fields of a stored bill a read asks the database for: the keys of the allowlist down to the keys of every line and of the customer (so neither the `device` nor the catalog of a line nor the account of a customer of a bill of the legacy ever leave the database), the instant of the write of this backend and whether the customer is `null`. */
export const RECOVERY_PROJECTION: Readonly<Record<string, 1 | Document>> = buildRecoveryProjection();

/**
 * The key of a bill: the point of sale and the table, the unique key that makes the write of a table a replacement.
 *
 * @param placeId The point of sale of the store key.
 * @param tableId The id of the table.
 */
export const tableStateKey = (placeId: ObjectId, tableId: string): string => `${placeId.toHexString()}|${tableId}`;

/** The input of {@link buildTableStateDocument}. */
export interface TableStateInput {
  /** The reduced bill, from the schema. */
  readonly checkout: Readonly<Record<string, unknown>>;
  readonly companyId: ObjectId;
  readonly placeId: ObjectId;
  readonly tableId: string;
  readonly savedAt: number;
  readonly storeKeyId: ObjectId;
}

/**
 * The document of a bill in the shape of the legacy: the reduced bill, the company and the point of sale as `ObjectId` (from the store key, never from the body) and `floodCloud`, the one container of the fields of this backend.
 *
 * @param input The bill and who wrote it.
 */
export function buildTableStateDocument(input: TableStateInput): Document {
  return {
    ...input.checkout,
    companyId: input.companyId,
    placeId: input.placeId,
    floodCloud: { v: TABLE_STATE_VERSION, key: tableStateKey(input.placeId, input.tableId), savedAt: input.savedAt, storeKeyId: input.storeKeyId },
  };
}

/** A moment as epoch milliseconds, from what a bill keeps it as (a number, a date, or the digits of one); `null` for anything else. */
function millisecondsOf(value: unknown): number | null {
  const milliseconds = value instanceof Date ? value.getTime() : typeof value === 'string' && /^\d{1,15}$/.test(value) ? Number(value) : value;
  return typeof milliseconds === 'number' && Number.isFinite(milliseconds) && milliseconds > 0 ? Math.trunc(milliseconds) : null;
}

/**
 * The bill of a stored document as the recovery returns it, or `null` for a document that cannot be returned (an `_id` that is not an `ObjectId`, a table without a valid id: the legacy wrote some). The bill is reduced like a written one, so a bill of the legacy
 * (without `floodCloud`) is as light and as acceptable to the write as a new one: `savedAt` is the one of this backend, else the `savedTimestamp` of the bill, else the instant its `_id` was made; `savedTimestamp` is always in the bill, as a number of milliseconds.
 *
 * @param stored The document, read with {@link RECOVERY_PROJECTION} (`customerIsNull` gives back a `customer` that is `null`).
 */
export function tableStateItemOf(stored: Document): TableStateItem | null {
  const table: unknown = stored['table'];
  const original = isPlainObject(table) ? table['originalTable'] : undefined;
  const tableId = isPlainObject(original) ? original['id'] : undefined;
  if (!(stored['_id'] instanceof ObjectId) || typeof tableId !== 'string' || !TABLE_ID_PATTERN.test(tableId)) {
    return null;
  }
  const cloud: unknown = stored['floodCloud'];
  const written = isPlainObject(cloud) ? millisecondsOf(cloud['savedAt']) : null;
  const savedTimestamp = millisecondsOf(stored['savedTimestamp']);
  const savedAt = written ?? savedTimestamp ?? stored['_id'].getTimestamp().getTime();
  return { tableId, savedAt, checkout: { ...reduceCheckout(stored), ...(stored['customerIsNull'] === true ? { customer: null } : {}), savedTimestamp: savedTimestamp ?? savedAt } };
}
