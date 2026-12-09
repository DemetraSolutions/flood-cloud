import type { ObjectId } from 'mongodb';
import { array, enumOf, integerString, isoDate, object, objectId, optional, refine, string } from '../../shared/validation/schema.ts';
import type { Infer } from '../../shared/validation/schema.ts';
import { MAX_DOCUMENT_LINES, MAX_LINE_QUANTITY, MAX_NOTE_LENGTH, QUANTITY_DECIMALS } from '../documents/documents.limits.ts';
import { MANUAL_MOVEMENT_TYPES, MIN_LINE_QUANTITY, MOVEMENT_ORIGINS, MOVEMENT_TYPES, WAREHOUSE_MAX_LIMIT, datesInRange, decimalNumber, identifier, lineRules, lineText } from '../warehouse/warehouse.schemas.ts';

/**
 * The warehouse of the server of a point of sale (`doc/Store-API.md`, step MG8): the schemas of the queries and of the bodies. A store never sends the point of sale, the company or the counterpart (they come from the store key), and never a price, a tax rate or a discount (the
 * load of a store does not touch the costs). Unknown keys are refused.
 *
 * @module
 */

/** The segment under `/store-context` of the warehouse routes. */
export const STORE_WAREHOUSE_SEGMENT = 'warehouse';

/** Default page of the stock of a store: a till reads the whole of it, page after page. */
export const STORE_STOCK_DEFAULT_LIMIT = 100;

/** Default page of the movements of a store. */
export const STORE_MOVEMENTS_DEFAULT_LIMIT = 50;

/** Largest body of a write of the warehouse of a store: 500 lines of a few dozen bytes. */
export const STORE_WAREHOUSE_BODY_LIMIT = '128kb';

/** Query of `GET /v1/store-context/warehouse/stock`: the page, the storage (one of the point of sale of the key) and the product. Nothing else. */
export const storeStockQuery = object({
  limit: optional(integerString({ min: 1, max: WAREHOUSE_MAX_LIMIT })),
  cursor: optional(string({ min: 1, max: 100, normalize: false })),
  storageId: optional(objectId()),
  productId: optional(objectId()),
});

/** Validated query of the stock of a store. */
export type StoreStockQuery = Infer<typeof storeStockQuery>;

/** The period runs forward: `dateTo` is after `dateFrom`. */
const periodOrdered = (value: { readonly dateFrom?: Date | undefined; readonly dateTo?: Date | undefined }): string[] => (value.dateFrom !== undefined && value.dateTo !== undefined && value.dateTo.getTime() <= value.dateFrom.getTime() ? ['dateTo'] : []);

/** Query of `GET /v1/store-context/warehouse/movements`: the page and the filters that can only narrow the movements of the point of sale of the key (`dateFrom` is included, `dateTo` is excluded). */
export const storeMovementsQuery = refine(
  object({
    limit: optional(integerString({ min: 1, max: WAREHOUSE_MAX_LIMIT })),
    cursor: optional(string({ min: 1, max: 100, normalize: false })),
    dateFrom: optional(isoDate()),
    dateTo: optional(isoDate()),
    type: optional(enumOf(MOVEMENT_TYPES)),
    storageId: optional(objectId()),
    productId: optional(objectId()),
    origin: optional(enumOf(MOVEMENT_ORIGINS)),
  }),
  periodOrdered,
  'incorrect',
);

/** Validated query of the movements of a store. */
export type StoreMovementsQuery = Infer<typeof storeMovementsQuery>;

/** Path of a movement. */
export const storeMovementParams = object({ movementId: objectId() });

/** Validated path of one movement. */
export type StoreMovementParams = Infer<typeof storeMovementParams>;

/** The quantity of a line: the finest the stock keeps, within the largest of a line, with the decimals the stock has. */
const lineQuantity = () => decimalNumber(MIN_LINE_QUANTITY, MAX_LINE_QUANTITY, QUANTITY_DECIMALS);

/**
 * The body of `POST /v1/store-context/warehouse/movements`: a manual load (`L`) or unload (`D`) in a storage of the point of sale of the key, with a rule of the group (`warehouseRules`) that has no counterpart (the store names no supplier or customer). The date is the one of the
 * server when absent. A line is the product, the quantity in the unit of load and, optionally, the barcode that was read.
 */
export const storeMovementBody = refine(
  object({
    type: enumOf(MANUAL_MOVEMENT_TYPES),
    date: optional(isoDate()),
    storageId: objectId(),
    ruleId: identifier(),
    note: optional(lineText(MAX_NOTE_LENGTH)),
    lines: refine(array(object({ productId: objectId(), quantity: lineQuantity(), barcode: optional(lineText(64)) }), { min: 1, max: MAX_DOCUMENT_LINES }), lineRules, 'incorrect'),
  }),
  (value) => (value.date === undefined ? [] : datesInRange({ date: value.date })),
  'incorrect',
);

/** A validated body of a manual movement of a store. */
export type StoreMovementBody = Infer<typeof storeMovementBody>;

/** The body of `POST /v1/store-context/warehouse/adjustments`: the quantity counted of each product in a storage of the point of sale of the key; the server writes the difference. */
export const storeAdjustmentBody = refine(
  object({
    date: optional(isoDate()),
    storageId: objectId(),
    note: optional(lineText(MAX_NOTE_LENGTH)),
    lines: refine(array(object({ productId: objectId(), countedQuantity: decimalNumber(0, MAX_LINE_QUANTITY, QUANTITY_DECIMALS) }), { min: 1, max: MAX_DOCUMENT_LINES }), lineRules, 'incorrect'),
  }),
  (value) => (value.date === undefined ? [] : datesInRange({ date: value.date })),
  'incorrect',
);

/** A validated body of a correction of a store. */
export type StoreAdjustmentBody = Infer<typeof storeAdjustmentBody>;

/** A storage of the point of sale of the key. */
const storageOnly = object({ storageId: objectId() });

/** The two storages of a transfer are not the same one. */
const storagesDiffer = (value: { readonly from: { readonly storageId: ObjectId }; readonly to: { readonly storageId: ObjectId } }): string[] => (value.from.storageId.equals(value.to.storageId) ? ['to.storageId'] : []);

/** The body of `POST /v1/store-context/warehouse/transfers`: quantities moved from a storage of the point of sale of the key to another one of the same point of sale, in one transaction. */
export const storeTransferBody = refine(
  refine(
    object({
      date: optional(isoDate()),
      from: storageOnly,
      to: storageOnly,
      note: optional(lineText(MAX_NOTE_LENGTH)),
      lines: refine(array(object({ productId: objectId(), quantity: lineQuantity() }), { min: 1, max: MAX_DOCUMENT_LINES }), lineRules, 'incorrect'),
    }),
    (value) => (value.date === undefined ? [] : datesInRange({ date: value.date })),
    'incorrect',
  ),
  storagesDiffer,
  'incorrect',
);

/** A validated body of a transfer of a store. */
export type StoreTransferBody = Infer<typeof storeTransferBody>;
