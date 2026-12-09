import type { ObjectId } from 'mongodb';
import { HIDDEN_CHARACTERS, array, boolean, enumOf, integerString, nullable, number, object, objectId, optional, refine, string } from '../../shared/validation/schema.ts';
import type { Infer, Schema } from '../../shared/validation/schema.ts';
import { storageNeedsPlace } from './warehouse.schemas.ts';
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

/** Largest body of the counts: 500 counts of a few dozen bytes. */
export const COUNTS_BODY_LIMIT = '64kb';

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

/** The body of `PUT .../counts`: at most {@link MAX_COUNTS_PER_REQUEST} counts, each the quantity counted of a product (`null` takes the count away). A product once. Unknown keys are refused. */
export const countsBody = object({
  counts: refine(array(object({ productId: objectId(), countedQuantity: nullable(quantity) }), { min: 1, max: MAX_COUNTS_PER_REQUEST }), distinct, 'incorrect'),
});

/** A validated body of the counts. */
export type CountsBody = Infer<typeof countsBody>;

/** The body of `POST .../confirmation`: what to do with the products that were not counted, an explicit choice. */
export const confirmBody = object({ uncounted: enumOf(UNCOUNTED_CHOICES) });

/** A validated body of the confirmation. */
export type ConfirmBody = Infer<typeof confirmBody>;
