import { ObjectId } from 'mongodb';
import type { Collection, Document } from 'mongodb';
import { isRecord } from '../groups/catalogs/kit.ts';

/**
 * Whether an element of the stored `barcode[]` is the barcode of a lot of the product (D-42): a normal row with a `lotId` in addition. The API shows these rows with the lot, never in the list of the barcodes of the product.
 *
 * @param item An element of the stored list, of any type.
 */
export function isLotBarcodeRow(item: unknown): item is Document {
  return isRecord(item) && item['lotId'] instanceof ObjectId;
}

/**
 * The elements of a stored `barcode[]` that are not the barcode of a lot, as stored (blank rows and elements of another shape included): what the barcodes of the product are for every writer of the list.
 *
 * @param raw The stored `barcode`, of any type.
 */
export function plainBarcodeRows(raw: unknown): unknown[] {
  return (Array.isArray(raw) ? (raw as unknown[]) : []).filter((item) => !isLotBarcodeRow(item));
}

/**
 * The barcodes of the lots of a stored `barcode[]`, in their stored order: the rows every writer of the list keeps untouched.
 *
 * @param raw The stored `barcode`, of any type.
 */
export function lotBarcodeRows(raw: unknown): Document[] {
  return (Array.isArray(raw) ? (raw as unknown[]) : []).filter(isLotBarcodeRow);
}

/**
 * A new `barcode[]` for the plain rows a writer built: the plain rows first, then the barcodes of the lots the stored list had, untouched. A writer that rewrites the list must go through this so no lot row is ever dropped.
 *
 * @param plain The plain rows the writer wants.
 * @param stored The stored `barcode`, of any type.
 */
export function withLotBarcodes(plain: readonly unknown[], stored: unknown): unknown[] {
  return [...plain, ...lotBarcodeRows(stored)];
}

/** Most documents {@link clashingLotBarcodes} reads: a lot barcode is on one product, so more documents than values means the data are inconsistent and the read stops there. */
const MAX_CLASH_DOCUMENTS = 1000;

/**
 * Which of some barcode values are the barcode of a lot of any product of the group that is not in the trash (D-42, a plain barcode may not repeat one): one bounded query on the group's `products`.
 *
 * @param products The `products` collection of the group (already opened from the verified access).
 * @param values The barcode values to look for.
 * @param maxTimeMS Server-side time limit of the query.
 * @returns The values that are lot barcodes.
 */
export async function clashingLotBarcodes(products: Collection<Document>, values: readonly string[], maxTimeMS: number): Promise<Set<string>> {
  if (values.length === 0) {
    return new Set();
  }
  const wanted = new Set(values);
  const found = await products
    .find({ trash: { $ne: true }, barcode: { $elemMatch: { value: { $in: [...wanted] }, lotId: { $exists: true } } } }, { projection: { barcode: 1 }, limit: MAX_CLASH_DOCUMENTS, maxTimeMS })
    .toArray();
  return new Set(found.flatMap((product) => lotBarcodeRows(product['barcode'])).flatMap((row) => (typeof row['value'] === 'string' && wanted.has(row['value']) ? [row['value']] : [])));
}
