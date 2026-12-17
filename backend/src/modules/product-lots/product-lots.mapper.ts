import { randomInt } from 'node:crypto';
import type { Document, ObjectId } from 'mongodb';
import { dateOf } from '../groups/catalogs/kit.ts';
import { isLotBarcodeRow } from '../products/products.barcodes.ts';
import { lotsOf } from '../products/products.tracking.ts';
import type { StoredLot } from '../products/products.tracking.ts';
import type { StockSlot } from './product-lots.stock.ts';

/** A lot of a product as the API shows it. */
export interface LotView {
  readonly id: string;
  readonly code: string;
  /** The expiry date, `YYYY-MM-DD`; `null` for none. */
  readonly expiry: string | null;
  /** The supplier (a contact of the group), `null` for none. */
  readonly supplierId: string | null;
  /** The barcode printed on the label of the lot, `null` for none. */
  readonly barcode: string | null;
  readonly createdAt: string | null;
  readonly updatedAt: string | null;
  /** The stock of the lot in each storage (LT2): only in the list, only for a caller with `warehouse:read`, only the storages of his perimeter that hold some. */
  readonly stock?: readonly StockSlot[];
}

/**
 * The barcode of a lot: the value of the row of `barcode[]` that carries its `lotId`.
 *
 * @param barcodes The stored `barcode`, of any type.
 * @param lotId Id of the lot.
 * @returns The value, `null` when the lot has no barcode (or the row has no text).
 */
export function lotBarcodeOf(barcodes: unknown, lotId: ObjectId): string | null {
  const row = (Array.isArray(barcodes) ? (barcodes as unknown[]) : []).find((item): item is Document => isLotBarcodeRow(item) && (item['lotId'] as ObjectId).equals(lotId));
  return typeof row?.['value'] === 'string' && row['value'] !== '' ? row['value'] : null;
}

/**
 * A stored lot as the API shows it.
 *
 * @param lot The lot, read with {@link lotsOf}.
 * @param barcodes The stored `barcode` of the product.
 */
export function lotView(lot: StoredLot, barcodes: unknown): LotView {
  return {
    id: lot.id.toHexString(),
    code: lot.code,
    expiry: lot.expiry === null ? null : lot.expiry.toISOString().slice(0, 10),
    supplierId: lot.supplierId === null ? null : lot.supplierId.toHexString(),
    barcode: lotBarcodeOf(barcodes, lot.id),
    createdAt: dateOf(lot.insertDate),
    updatedAt: dateOf(lot.updateDate),
  };
}

/**
 * The lots of a stored product as the API shows them, sorted by expiry (the soonest first, the ones without an expiry last), then by code.
 *
 * @param document The stored product.
 */
export function lotViews(document: Document): LotView[] {
  return lotsOf(document['lots'])
    .sort((a, b) => (a.expiry?.getTime() ?? Infinity) - (b.expiry?.getTime() ?? Infinity) || (a.code < b.code ? -1 : a.code > b.code ? 1 : 0))
    .map((lot) => lotView(lot, document['barcode']));
}

/** The alphabet of the generated barcodes: Crockford base32 (digits and capitals without `I`, `L`, `O` and `U`), easy to read from a label. */
const CROCKFORD = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';

/** Characters of a generated barcode after the `LT` prefix. */
const GENERATED_LENGTH = 10;

/**
 * A new internal barcode for a lot: `LT` and ten random Crockford base32 characters from the CSPRNG (a Code 128 value; not an EAN-13 `2x`, the prefix of the scale barcodes).
 *
 * @param random Source of a random integer below a limit; `node:crypto` `randomInt` by default.
 */
export function generateLotBarcode(random: (limit: number) => number = randomInt): string {
  return `LT${Array.from({ length: GENERATED_LENGTH }, () => CROCKFORD[random(CROCKFORD.length)]).join('')}`;
}
