import type { ObjectId } from 'mongodb';
import { HIDDEN_CHARACTERS, array, boolean, enumOf, integerString, nullable, number, object, objectId, optional, refine, string } from '../../shared/validation/schema.ts';
import type { Infer, Schema } from '../../shared/validation/schema.ts';
import { MAX_LOTS } from '../products/products.tracking.ts';
import { newLotOf, serialList, storageNeedsPlace } from './warehouse.schemas.ts';
import { MAX_LINE_QUANTITY, MAX_NOTE_LENGTH, QUANTITY_DECIMALS } from '../documents/documents.limits.ts';

/** The URL segment of the inventory sessions under `/groups/{groupId}`. */
export const WAREHOUSE_INVENTORIES_SEGMENT = 'warehouse/inventories';

/** Largest page of the sessions, of the lines and of the differences. */
export const INVENTORY_MAX_LIMIT = 200;

/** Default page of the sessions, of the lines and of the differences. */
export const INVENTORY_DEFAULT_LIMIT = 50;

/** The most counts one `PUT .../counts` takes (the stock takes at most this many lines in one correction). */
export const MAX_COUNTS_PER_REQUEST = 500;

/** The most categories a session may be limited to. */
export const MAX_INVENTORY_CATEGORIES = 100;

/** The most lots and serial numbers all the counts of one `PUT .../counts` name together (step LT4): a count of a tracked product names up to 100 lots or 300 serial numbers, so the request is bounded as a whole (`422 tooManyAllocations`). */
export const MAX_COUNT_ALLOCATIONS = 3000;

/** Largest body of the counts: 500 counts of a few dozen bytes, and at most {@link MAX_COUNT_ALLOCATIONS} lots and serial numbers (about 130 bytes each when a lot is new, 70 for a serial number). */
export const COUNTS_BODY_LIMIT = '512kb';

/** The states a session has: `open` (counting), `confirming` (the corrections are being written, in blocks), `confirmed` and `canceled`. */
export const INVENTORY_STATES = ['open', 'confirming', 'confirmed', 'canceled', 'failed'] as const;

/** What the confirmation does with the products that were not counted: `keep` leaves their stock as it is, `zero` sets it to zero. */
export const UNCOUNTED_CHOICES = ['keep', 'zero'] as const;

const hasAtMost = (value: number, decimals: number): boolean => new RegExp(`^\\d+(\\.\\d{1,${String(decimals)}})?$`).test(String(value));
const quantity: Schema<number, false> = refine(number({ min: 0, max: MAX_LINE_QUANTITY }), (value) => (hasAtMost(value, QUANTITY_DECIMALS) ? [] : ['']), 'format');
const lineText = (max: number): Schema<string, false> => refine(string({ min: 1, max, trim: true }), (value) => (HIDDEN_CHARACTERS.test(value) ? [''] : []), 'pattern');

/** No id twice in a list: a product is counted once in a request, a category is named once. */
const distinct = (items: readonly { readonly productId: ObjectId }[]): string[] => {
  const seen = new Set<string>();
  return items.flatMap((item, index) => {
    const key = item.productId.toHexString();
    const repeated = seen.has(key);
    seen.add(key);
    return repeated ? [`${String(index)}.productId`] : [];
  });
};

/**
 * The body of `POST .../warehouse/inventories`: the storage of a point of sale to count, a name, the categories that limit the count (none: every product kept in stock), whether the count is blind (the one who counts does not see the stock he is counting against) and a note.
 * Everything else is read by the server. Unknown keys are refused.
 */
export const createInventoryBody = object({
  placeId: objectId(),
  storageId: objectId(),
  name: lineText(120),
  categoryIds: optional(refine(array(objectId(), { min: 1, max: MAX_INVENTORY_CATEGORIES }), (ids) => (new Set(ids.map((id) => id.toHexString())).size === ids.length ? [] : ['']), 'incorrect')),
  blind: optional(boolean()),
  note: optional(lineText(MAX_NOTE_LENGTH)),
});

/** A validated body of a session. */
export type CreateInventoryBody = Infer<typeof createInventoryBody>;

/** Query of `GET .../inventories`: the newest first, filtered by state, point of sale and storage. */
export const inventoriesQuery = refine(
  object({
  limit: optional(integerString({ min: 1, max: INVENTORY_MAX_LIMIT })),
  cursor: optional(string({ min: 1, max: 100, normalize: false })),
  state: optional(enumOf(INVENTORY_STATES)),
  placeId: optional(objectId()),
  storageId: optional(objectId()),
  }),
  storageNeedsPlace,
  'incorrect',
);

/** The validated query of the sessions. */
export type InventoriesQuery = Infer<typeof inventoriesQuery>;

/** Path of a session; the group was already verified by the route. */
export const inventoryParams = object({ inventoryId: objectId() }, { allowUnknown: true });

/** Validated path of one session. */
export type InventoryParams = Infer<typeof inventoryParams>;

/** Query of `GET .../inventories/{id}/lines`: the products of the perimeter in the order of their ids, only the counted or the uncounted ones, and a text searched in the code, the barcodes and the name. */
export const linesQuery = object({
  limit: optional(integerString({ min: 1, max: INVENTORY_MAX_LIMIT })),
  cursor: optional(string({ min: 1, max: 100, normalize: false })),
  counted: optional(enumOf(['true', 'false'] as const)),
  q: optional(string({ min: 1, max: 64, trim: true })),
});

/** The validated query of the lines. */
export type LinesQuery = Infer<typeof linesQuery>;

/** Query of `GET .../inventories/{id}/differences`: the counted products whose count is not the stock, in the order of their ids. */
export const differencesQuery = object({
  limit: optional(integerString({ min: 1, max: INVENTORY_MAX_LIMIT })),
  cursor: optional(string({ min: 1, max: 100, normalize: false })),
});

/** The validated query of the differences. */
export type DifferencesQuery = Infer<typeof differencesQuery>;

/** A lot of the count of a product tracked by lot: an existing lot of the product (`lotId`) or a lot the count creates when it is confirmed (`newLot`: code and, for a product with an expiry date, the expiry), never both, with what was counted in it. */
const countLot = refine(object({ lotId: optional(objectId()), newLot: optional(newLotOf), countedQuantity: quantity }), (lot) => ((lot.lotId === undefined) === (lot.newLot === undefined) ? ['lotId'] : []), 'incorrect');

/** The lots of a count: no lot twice, no code of a new lot twice (the same code is the same lot whatever its case). */
const distinctCountLots = (lots: readonly { readonly lotId?: ObjectId | undefined; readonly newLot?: { readonly code: string } | undefined }[]): string[] => {
  const ids = new Set<string>();
  const codes = new Set<string>();
  return lots.flatMap((lot, index) => {
    const id = lot.lotId?.toHexString();
    const code = lot.newLot?.code.toLowerCase();
    const repeated = id !== undefined ? ids.has(id) : codes.has(code!);
    (id !== undefined ? ids : codes).add((id ?? code)!);
    return repeated ? [id !== undefined ? `${String(index)}.lotId` : `${String(index)}.newLot.code`] : [];
  });
};

/** The fields of a count that cannot go together: nothing counted at all, a count taken away (`null`) that also names lots, numbers or a quantity without a lot, and serial numbers with lots. */
const countRules = (count: { readonly countedQuantity?: number | null | undefined; readonly lots?: unknown; readonly unassigned?: number | undefined; readonly serials?: unknown }): string[] => [
  ...([count.countedQuantity, count.lots, count.unassigned, count.serials].every((field) => field === undefined) ? ['countedQuantity'] : []),
  ...(count.countedQuantity === null && (count.lots !== undefined || count.unassigned !== undefined || count.serials !== undefined) ? ['countedQuantity'] : []),
  ...(count.serials !== undefined && (count.lots !== undefined || count.unassigned !== undefined) ? ['serials'] : []),
];

/**
 * One count of a product (step LT4): `countedQuantity` in the unit of load (`null` takes the count away). A product tracked by lot may be counted by lot: `lots` (existing lots of the product, or `newLot` to create) and `unassigned` (what was counted with no lot, `0` when it is not sent),
 * and then `countedQuantity` is their sum (it is worked out when it is absent and a `countMismatch` when it differs); a product tracked by serial number is counted by `serials` (the numbers found in the storage, an empty list is none) and `countedQuantity` is their number (`serialQuantity` when it differs).
 */
const countItem = refine(
  object({
    productId: objectId(),
    countedQuantity: optional(nullable(quantity)),
    lots: optional(refine(array(countLot, { min: 1, max: MAX_LOTS }), distinctCountLots, 'incorrect')),
    unassigned: optional(quantity),
    serials: optional(serialList(0)),
  }),
  countRules,
  'incorrect',
);

/** The lots and serial numbers a list of counts names, added up (the service refuses the request above {@link MAX_COUNT_ALLOCATIONS} with `tooManyAllocations`). */
export const allocationsOf = (items: readonly { readonly lots?: readonly unknown[] | undefined; readonly serials?: readonly unknown[] | undefined }[]): number => items.reduce((sum, item) => sum + (item.lots?.length ?? 0) + (item.serials?.length ?? 0), 0);

/**
 * The body of `PUT .../counts`: at most {@link MAX_COUNTS_PER_REQUEST} counts, each the quantity counted of a product (`null` takes the count away) and, for a tracked product, what was counted in each lot or the serial numbers found; a product once. Unknown keys are refused.
 */
export const countsBody = object({
  counts: refine(array(countItem, { min: 1, max: MAX_COUNTS_PER_REQUEST }), distinct, 'incorrect'),
});

/** A validated body of the counts. */
export type CountsBody = Infer<typeof countsBody>;

/** The body of `POST .../confirmation`: what to do with the products that were not counted, an explicit choice. */
export const confirmBody = object({ uncounted: enumOf(UNCOUNTED_CHOICES) });

/** A validated body of the confirmation. */
export type ConfirmBody = Infer<typeof confirmBody>;
