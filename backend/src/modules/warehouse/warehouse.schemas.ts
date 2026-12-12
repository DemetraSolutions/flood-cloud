import type { ObjectId } from 'mongodb';
import { HIDDEN_CHARACTERS, array, enumOf, integerString, isoDate, number, object, objectId, optional, refine, string } from '../../shared/validation/schema.ts';
import type { Infer, Schema } from '../../shared/validation/schema.ts';
import { orderedQueryShape } from '../../shared/http/ordered-list.ts';
import { MOVEMENTS_LIST } from './warehouse.list.ts';
import { LINE_DISCOUNT_DECIMALS, MAX_DOCUMENT_LINES, MAX_DOCUMENT_YEAR, MAX_LINE_QUANTITY, MAX_NOTE_LENGTH, MAX_UNIT_PRICE, MIN_DOCUMENT_YEAR, PRICE_DECIMALS, QUANTITY_DECIMALS } from '../documents/documents.limits.ts';

/** The URL segment of the movements of the warehouse under `/groups/{groupId}`. */
export const WAREHOUSE_MOVEMENTS_SEGMENT = 'warehouse/movements';

/** The URL segment of the corrections of the stock under `/groups/{groupId}`. */
export const WAREHOUSE_ADJUSTMENTS_SEGMENT = 'warehouse/adjustments';

/** The URL segment of the transfers between storages under `/groups/{groupId}`. */
export const WAREHOUSE_TRANSFERS_SEGMENT = 'warehouse/transfers';

/** The URL segment of the productions under `/groups/{groupId}`. */
export const WAREHOUSE_PRODUCTIONS_SEGMENT = 'warehouse/productions';

/** Largest page of the movements. */
export const WAREHOUSE_MAX_LIMIT = 200;

/** Default page of the movements. */
export const WAREHOUSE_DEFAULT_LIMIT = 50;

/** Largest body of a manual movement: 500 lines of a few hundred bytes. */
export const MANUAL_MOVEMENT_BODY_LIMIT = '256kb';

/** The types of movement the warehouse has (the legacy ones): load, unload, correction, transfer, production. Only `L` and `D` are written by hand. */
export const MOVEMENT_TYPES = ['L', 'D', 'LC', 'DC', 'LT', 'DT', 'LP', 'DP'] as const;

/** The types of movement a request may write by hand: a load and an unload. */
export const MANUAL_MOVEMENT_TYPES = ['L', 'D'] as const;

/**
 * What asked for a movement, as a filter: a `sale`, a `document` or a `manual` movement of this backend (the `origin` of the movement), or a movement written by the `legacy` (it has no origin, whatever it was made for).
 */
export const MOVEMENT_ORIGINS = ['sale', 'document', 'manual', 'legacy'] as const;

/** The most decimal digits a number written in its shortest form may have; `false` for a number that JavaScript writes with an exponent (too small to be a price or a quantity). */
const hasAtMost = (value: number, decimals: number): boolean => new RegExp(`^\\d+(\\.\\d{1,${String(decimals)}})?$`).test(String(value));

/** The smallest quantity of a line: one millionth, the finest the stock keeps. */
export const MIN_LINE_QUANTITY = 0.000001;

/** A finite number within bounds with at most `decimals` decimal digits (`format` otherwise). */
export const decimalNumber = (min: number, max: number, decimals: number): Schema<number, false> => refine(number({ min, max }), (value) => (hasAtMost(value, decimals) ? [] : ['']), 'format');

/** A text of one line: no control or invisible character, trimmed, of `1` to `max` characters. */
export const lineText = (max: number): Schema<string, false> => refine(string({ min: 1, max, trim: true }), (value) => (HIDDEN_CHARACTERS.test(value) ? [''] : []), 'pattern');

/** The id of a warehouse rule of the group, or of a supplier list: letters, digits, `_` and `-`. */
export const identifier = (): Schema<string, false> => string({ min: 1, max: 64, pattern: /^[A-Za-z0-9_-]+$/, normalize: false });

/** The filters of the movements and the cursor pagination. Unknown parameters are refused. */
const listShape = {
  limit: optional(integerString({ min: 1, max: WAREHOUSE_MAX_LIMIT })),
  ...orderedQueryShape(MOVEMENTS_LIST),
  dateFrom: optional(isoDate()),
  dateTo: optional(isoDate()),
  type: optional(enumOf(MOVEMENT_TYPES)),
  ruleId: optional(identifier()),
  companyId: optional(objectId()),
  placeId: optional(objectId()),
  storageId: optional(objectId()),
  supplierId: optional(objectId()),
  productId: optional(objectId()),
  origin: optional(enumOf(MOVEMENT_ORIGINS)),
  inventoryId: optional(objectId()),
};

/** A storage is the pair `(placeId, storageId)` (a duplicated point of sale has storages with the same ids): a filter on the storage needs the point of sale too, so it never mixes the storages of two points of sale. */
export const storageNeedsPlace = (value: { readonly placeId?: ObjectId | undefined; readonly storageId?: ObjectId | undefined }): string[] => (value.storageId !== undefined && value.placeId === undefined ? ['placeId'] : []);

/** The period runs forward: `dateTo` is after `dateFrom`. */
const periodOrdered = (value: { readonly dateFrom?: Date | undefined; readonly dateTo?: Date | undefined }): string[] => (value.dateFrom !== undefined && value.dateTo !== undefined && value.dateTo.getTime() <= value.dateFrom.getTime() ? ['dateTo'] : []);

/** Query of `GET /v1/groups/{groupId}/warehouse/movements`: `dateFrom` is included, `dateTo` is excluded. */
export const movementsQuery = refine(object(listShape), (value) => [...periodOrdered(value), ...storageNeedsPlace(value)], 'incorrect');

/** Validated query of the movements. */
export type MovementsQuery = Infer<typeof movementsQuery>;

/** The filters of the movements, after validation. */
export type MovementFilters = Omit<MovementsQuery, 'limit' | 'cursor' | 'sort'>;

/** Path of a movement; the group was already verified by the route. */
export const movementParams = object({ movementId: objectId() }, { allowUnknown: true });

/** Validated path of one movement. */
export type MovementParams = Infer<typeof movementParams>;

/** A line of a manual movement: the product, the quantity in the unit of load and, as the legacy form had them, the barcode that was read, the price, the tax rate and the three discounts. */
const manualLine = object({
  productId: objectId(),
  quantity: decimalNumber(MIN_LINE_QUANTITY, MAX_LINE_QUANTITY, QUANTITY_DECIMALS),
  barcode: optional(lineText(64)),
  price: optional(decimalNumber(0, MAX_UNIT_PRICE, PRICE_DECIMALS)),
  tax: optional(decimalNumber(0, 100, 2)),
  discount1: optional(decimalNumber(0, 100, LINE_DISCOUNT_DECIMALS)),
  discount2: optional(decimalNumber(0, 100, LINE_DISCOUNT_DECIMALS)),
  discount3: optional(decimalNumber(0, 100, LINE_DISCOUNT_DECIMALS)),
  supplierListId: optional(identifier()),
  supplierCode: optional(lineText(64)),
  supplierName: optional(lineText(200)),
});

/** A line of a manual movement, after validation. */
export type ManualMovementLine = Infer<typeof manualLine>;

/** No product twice in the lines (the record of a movement is one for each product). */
export const lineRules = (lines: readonly { readonly productId: ObjectId }[]): string[] => {
  const seen = new Set<string>();
  return lines.flatMap((line, index) => {
    const key = line.productId.toHexString();
    const repeated = seen.has(key);
    seen.add(key);
    return repeated ? [`${String(index)}.productId`] : [];
  });
};

/** Whether a date is in the years the warehouse works in (a date outside them is a mistake). */
const inRange = (date: Date): boolean => date.getUTCFullYear() >= MIN_DOCUMENT_YEAR && date.getUTCFullYear() <= MAX_DOCUMENT_YEAR;

/** The dates of the movement and of its document are in the years the warehouse works in. */
export const datesInRange = (value: { readonly date: Date; readonly documentDate?: Date | undefined }): string[] => [...(inRange(value.date) ? [] : ['date']), ...(value.documentDate === undefined || inRange(value.documentDate) ? [] : ['documentDate'])];

/**
 * The body of `POST /v1/groups/{groupId}/warehouse/movements`: a manual load (`L`) or unload (`D`). Everything else is read by the server: the rule from the group, the company from the point of sale, the products and the barcodes from the catalog. The counterpart
 * (`supplierId`, `customerId`) is checked against the `counterpart` of the rule by the service. Unknown keys are refused.
 */
export const manualMovementBody = refine(
  object({
    type: enumOf(MANUAL_MOVEMENT_TYPES),
    date: isoDate(),
    placeId: objectId(),
    storageId: objectId(),
    ruleId: identifier(),
    supplierId: optional(objectId()),
    customerId: optional(objectId()),
    documentType: optional(lineText(40)),
    documentNumber: optional(lineText(40)),
    documentDate: optional(isoDate()),
    note: optional(lineText(MAX_NOTE_LENGTH)),
    lines: refine(array(manualLine, { min: 1, max: MAX_DOCUMENT_LINES }), lineRules, 'incorrect'),
  }),
  datesInRange,
  'incorrect',
);

/** A validated body of a manual movement. */
export type ManualMovementBody = Infer<typeof manualMovementBody>;

/** A storage of a point of sale: both ids are judged against the perimeter of the caller and the storages of the point of sale by the service. */
const storageRef = object({ placeId: objectId(), storageId: objectId() });

/** A storage of a point of sale, after validation. */
export type StorageRef = Infer<typeof storageRef>;

/**
 * The body of `POST /v1/groups/{groupId}/warehouse/adjustments`: the quantity counted of each product in a storage. The server reads the stock inside the transaction and writes the difference (positive in a `LC` movement, negative in a `DC` one); a product whose
 * stock is the counted one is ignored. Unknown keys are refused.
 */
export const adjustmentBody = refine(
  object({
    date: isoDate(),
    placeId: objectId(),
    storageId: objectId(),
    note: optional(lineText(MAX_NOTE_LENGTH)),
    lines: refine(array(object({ productId: objectId(), countedQuantity: decimalNumber(0, MAX_LINE_QUANTITY, QUANTITY_DECIMALS) }), { min: 1, max: MAX_DOCUMENT_LINES }), lineRules, 'incorrect'),
  }),
  datesInRange,
  'incorrect',
);

/** A validated body of a correction. */
export type AdjustmentBody = Infer<typeof adjustmentBody>;

/** Where a transfer goes from and to: the two storages are not the same one. */
const storagesDiffer = (value: { readonly from: StorageRef; readonly to: StorageRef }): string[] => (value.from.placeId.equals(value.to.placeId) && value.from.storageId.equals(value.to.storageId) ? ['to.storageId'] : []);

/**
 * The body of `POST /v1/groups/{groupId}/warehouse/transfers`: quantities moved from a storage to another one (of the same or of another point of sale of the same company): a `DT` movement on the storage of origin and a `LT` one on the destination, the same quantities,
 * in one transaction. Origin and destination are not the same storage. Unknown keys are refused.
 */
export const transferBody = refine(
  refine(
    object({
      date: isoDate(),
      from: storageRef,
      to: storageRef,
      note: optional(lineText(MAX_NOTE_LENGTH)),
      lines: refine(array(object({ productId: objectId(), quantity: decimalNumber(MIN_LINE_QUANTITY, MAX_LINE_QUANTITY, QUANTITY_DECIMALS) }), { min: 1, max: MAX_DOCUMENT_LINES }), lineRules, 'incorrect'),
    }),
    datesInRange,
    'incorrect',
  ),
  storagesDiffer,
  'incorrect',
);

/** A validated body of a transfer. */
export type TransferBody = Infer<typeof transferBody>;

/**
 * The body of `POST /v1/groups/{groupId}/warehouse/productions`: `quantity` units of a product made of components, loaded (`LP`) in the storage `to` while the components, with the quantity of the bill and the waste, are unloaded (`DP`) from the storage `from`
 * (the same storage, or one of the same company), in one transaction. Unknown keys are refused.
 */
export const productionBody = refine(
  object({
    date: isoDate(),
    productId: objectId(),
    quantity: decimalNumber(MIN_LINE_QUANTITY, MAX_LINE_QUANTITY, QUANTITY_DECIMALS),
    from: storageRef,
    to: storageRef,
    note: optional(lineText(MAX_NOTE_LENGTH)),
  }),
  datesInRange,
  'incorrect',
);

/** A validated body of a production. */
export type ProductionBody = Infer<typeof productionBody>;

/** Most movements one bulk cancellation names: a movement of an operation cancels the whole operation, each reversal in the same transaction. */
export const MAX_CANCEL_MANY = 20;

/** Body of `POST /v1/groups/{groupId}/warehouse/movements/cancellation`: 1 to {@link MAX_CANCEL_MANY} ids, nothing else; repeated ids are processed once. */
export const cancelManyBody = object({ ids: array(objectId(), { min: 1, max: MAX_CANCEL_MANY }) });

/** Validated body of the bulk cancellation. */
export type CancelManyBody = Infer<typeof cancelManyBody>;

/** Largest body of the bulk cancellation: 20 ids of 24 characters. */
export const CANCEL_MANY_BODY_LIMIT = '2kb';
